/**
 * Checks a connection with the join code or the invite link's secret: both devices put it into
 * CPace (cpace.js), and only the same one leads to the same key.
 */

import { sanitizePassphrase, deriveTransferKey, decryptMeta, encryptMeta } from '../crypto.js';
import { peerSupportsFeature, FEATURE_CODE, FEATURE_LINK_KEY } from '../capabilities.js';
import { CpaceRun, POINT_BYTES } from '../cpace.js';
import { joinCodeRun } from '../join-code.js';
import { page } from '../app/state.js';
import { E2E_STATE } from '../app/test-state.js';
import { passphraseInput } from '../app/elements.js';
import { _dec, _enc } from '../app/format.js';
import { addActivity } from '../app/activity.js';
import { getLocalPassphrase, onPassphraseChanged } from '../app/passphrase.js';
import { showNotice } from '../app/guide.js';
import { updateSendButton, renderPeerState } from '../app/dashboard.js';
import { deviceLabel, endLink, renderDevices } from '../app/devices.js';
import { renderJoinCode } from '../app/join-codes.js';
import {
  META_FLAG_ENCRYPTED, META_FLAG_CODE, encodeMetaFrame, makeHandshakeTransferId,
} from './frames.js';
import { leads, sendLeaving } from './ready.js';
import { heldJoinCode, heldSecret } from './keys.js';
import { ensurePassphraseHandshakeLoop, maybeSendPassphraseHandshake } from './passphrase-proof.js';

// Each device starts once the connection is up and both greetings are in, or as soon as
// the other one's share arrives. On the device that made the room, a share from a device
// that came without a code is that device showing it holds the room's invite link.
export function startCodeExchange(link, peerStarted = false) {
  if (link.codeExchange || !link.transport || !link.transportOpen || !link.localLinkNonce || !link.peerLinkNonce) return;
  if (peerStarted && !link.side && page.isInitiator && !heldJoinCode(link) && page.hostLinkKey) link.linkKeyStarted = true;
  const held = heldSecret(link);
  const byCode = !!held && held.kind === 'code';
  if (!held || !(peerStarted || peerSupportsFeature(link.peerCapabilities, byCode ? FEATURE_CODE : FEATURE_LINK_KEY))) return;
  const certificates = link.transport.certificates();
  if (!certificates) return;

  const exchange = {
    kind: held.kind,
    host: byCode ? !page.typedJoinCode : leads(link),
    run: CpaceRun.start(joinCodeRun({
      code: held.secret,
      localNonce: link.localLinkNonce,
      peerNonce: link.peerLinkNonce,
      localCert: certificates.local,
      peerCert: certificates.remote,
      kind: held.kind,
    })),
    key: null,
    sealed: null,
    opened: false,
  };
  link.codeExchange = exchange;
  exchange.run.then((run) => {
    if (link.codeExchange !== exchange) return;
    const frame = encodeMetaFrame(makeHandshakeTransferId(), META_FLAG_CODE, run.share);
    if (frame) link.transport.send(frame).catch(() => {});
  }, () => {
    if (link.codeExchange === exchange) joinCodeFailed(link);
  });
}

export async function handleInboundCodeFrame(link, payload, transferId, flags) {
  if ((flags & META_FLAG_ENCRYPTED) === 0) {
    // The other device's share; the first one on a connection is the one used.
    if (payload.byteLength !== POINT_BYTES) return;
    startCodeExchange(link, true);
    const exchange = link.codeExchange;
    if (!exchange || exchange.key) return;
    const share = payload.slice();
    exchange.key = exchange.run
      .then((run) => run.finish(share))
      .then((isk) => crypto.subtle.importKey('raw', isk, 'HKDF', false, ['deriveKey']));
    exchange.sealed = exchange.key.then(() => sendCodeSeal(link, exchange), () => {
      if (link.codeExchange === exchange) joinCodeFailed(link);
    });
    return;
  }

  // The other device's seal, which opens only with the key a matching code gives.
  const exchange = link.codeExchange;
  if (!exchange || !exchange.key || exchange.opened) return;
  exchange.opened = true;
  let body = null;
  try {
    const key = await deriveTransferKey(await exchange.key, link.peerLinkNonce, link.localLinkNonce, transferId);
    body = JSON.parse(_dec.decode(await decryptMeta(key, transferId, flags, payload)));
  } catch {
    // This device's own seal goes out first, so the other one finds the mismatch itself
    // rather than only seeing this one leave.
    await exchange.sealed;
    if (link.codeExchange === exchange) joinCodeFailed(link);
    return;
  }
  if (link.codeExchange === exchange) joinCodeMatched(link, exchange, body);
}

async function sendCodeSeal(link, exchange) {
  if (link.codeExchange !== exchange || !link.transport || !link.transportOpen) return;
  // The host hands its passphrase over with a code; the guest's seal only shows it holds
  // the key. An invite link carries the passphrase itself, when its maker put it in.
  const body = exchange.host && exchange.kind === 'code' ? { v: 1, passphrase: getLocalPassphrase() || '' } : { v: 1 };
  const transferId = makeHandshakeTransferId();
  const flags = META_FLAG_CODE | META_FLAG_ENCRYPTED;
  try {
    const key = await deriveTransferKey(await exchange.key, link.localLinkNonce, link.peerLinkNonce, transferId);
    const sealed = await encryptMeta(key, transferId, flags, _enc.encode(JSON.stringify(body)));
    const frame = encodeMetaFrame(transferId, flags, sealed);
    if (frame && link.codeExchange === exchange) await link.transport.send(frame);
  } catch {
    // The connection is going; the next one checks the code again.
  }
}

function joinCodeMatched(link, exchange, body) {
  // The secret of two guests comes from the device that opened the room: nobody else can be in
  // between, and whether that one is, only their security codes say.
  if (!link.side) link.checkedBy = exchange.kind;
  if (exchange.kind !== 'code') {
    link.linkKeyChecked = true;
    addActivity('conn', link.side ? 'The introduction matched on both devices' : 'The invite link matched on both devices');
    if (E2E_STATE && !link.side) E2E_STATE.linkKeyMatched = (E2E_STATE.linkKeyMatched || 0) + 1;
    // Proofs of the passphrase waited for this.
    maybeSendPassphraseHandshake(link, 'invite link matched', { force: true }).catch(() => {});
    ensurePassphraseHandshakeLoop(link);
    renderDevices();
    renderPeerState();
    updateSendButton();
    return;
  }
  link.joinCode = null;
  page.typedJoinCode = null;
  addActivity('conn', 'The join code matched on both devices');
  if (E2E_STATE) E2E_STATE.joinCodeMatched = (E2E_STATE.joinCodeMatched || 0) + 1;
  const passphrase = exchange.host ? null : sanitizePassphrase(body && body.passphrase);
  if (exchange.host) {
    // The guest opens this device's seal with the same key, and so has its passphrase.
    if (getLocalPassphrase()) link.peerCryptoMode = 'passphrase';
  } else if (passphrase && passphraseInput) {
    passphraseInput.value = passphrase;
    onPassphraseChanged();
    // Nobody is typing it: prove it now, not after a typing pause.
    if (link.handshakeTypingTimer) {
      clearTimeout(link.handshakeTypingTimer);
      link.handshakeTypingTimer = null;
    }
    maybeSendPassphraseHandshake(link, 'join code matched', { force: true }).catch(() => {});
    ensurePassphraseHandshakeLoop(link);
  }
  renderJoinCode();
  renderDevices();
  renderPeerState();
  updateSendButton();
}

// A wrong code, on either side, ends the session: the code is spent and nothing was sent.
function joinCodeFailed(link) {
  if (link.codeExchange && link.codeExchange.kind !== 'code') {
    linkKeyFailed(link, link.codeExchange.host);
    return;
  }
  const host = link.codeExchange ? link.codeExchange.host : !page.typedJoinCode;
  addActivity('warn', 'The join code did not match');
  if (E2E_STATE) E2E_STATE.joinCodeFailed = (E2E_STATE.joinCodeFailed || 0) + 1;
  sendLeaving(link);
  if (!endLink(link, {
    tone: 'warn',
    title: `${deviceLabel(link, 'A device')} typed a different join code`,
    text: 'Nothing was sent to it, and it was disconnected. The other devices are still connected.',
  })) return;
  showNotice({
    tone: 'error',
    title: 'The join code did not match',
    text: host
      ? 'The device that joined typed a different code, so nothing was sent and the room is closed. Create a room again for a new code.'
      : 'The code typed here is not the one shown on the other device, so nothing was sent. Each code works once: ask for a new one.',
  });
}

// A connection that does not pass the invite link's check ends, as one with a
// wrong code does. Whoever is in between learns nothing it could try the secret against.
function linkKeyFailed(link, host) {
  addActivity('warn', link.side ? 'The introduction did not match' : 'The invite link did not match');
  if (E2E_STATE) E2E_STATE.linkKeyFailed = (E2E_STATE.linkKeyFailed || 0) + 1;
  sendLeaving(link);
  if (!endLink(link, link.side ? {
    tone: 'error',
    title: `The connection to ${deviceLabel(link)} could not be checked`,
    text: 'Someone may have tried to get in between, so nothing was sent to it and it was disconnected. The other devices are still connected.',
  } : {
    tone: 'warn',
    title: `${deviceLabel(link, 'A device')} did not have this room’s invite link`,
    text: 'Nothing was sent to it, and it was disconnected. The other devices are still connected.',
  })) return;
  showNotice({
    tone: 'error',
    title: 'The invite link did not match',
    text: host
      ? 'The device that joined did not have this room’s invite link, so nothing was sent and the room is closed. Someone may have tried to get in between: create a room again.'
      : 'The connection could not be checked with this invite link, so nothing was sent. Someone may be in between: ask for a new invite and open it again.',
  });
}
