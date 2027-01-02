/**
 * The keys of one connection. Every connection gets two fresh nonces, one from each device, as the
 * first frames on its channel, and all its keys are derived from them (crypto.js): a frame echoed
 * back to its author, or recorded on an earlier connection, cannot be opened. The quantum-safe
 * exchange is in here as well (pq-link.js).
 */

import {
  LINK_NONCE_BYTES, sameBytes, compareBytes, deriveLinkSecret, deriveTransferKey,
} from '../crypto.js';
import { peerSupportsFeature, FEATURE_PQ } from '../capabilities.js';
import {
  makePqOffer, answerPqOffer, finishPqOffer, PQ_OFFER_BYTES, PQ_ANSWER_BYTES,
} from '../pq-link.js';
import { localCapabilities } from '../app/abilities.js';
import { page } from '../app/state.js';
import { E2E_STATE } from '../app/test-state.js';
import { addActivity } from '../app/activity.js';
import { getLocalPassphrase } from '../app/passphrase.js';
import { deriveSecurityCode, renderSecurityCode } from '../app/check.js';
import { renderPeerState } from '../app/dashboard.js';
import { renderDevices } from '../app/devices.js';
import {
  META_FLAG_HELLO, META_FLAG_PQ, encodeMetaFrame, makeHandshakeTransferId,
} from './frames.js';
import { sendFingerprints } from './fingerprint-exchange.js';
import { startCodeExchange } from './code-check.js';
import { ensurePassphraseHandshakeLoop, maybeSendPassphraseHandshake } from './passphrase-proof.js';

// The code this connection is checked with: the one typed here or, on the device that
// made the room, the one its guest came with.
export function heldJoinCode(link) {
  if (link.side) return null;
  return page.isInitiator ? link.joinCode : page.typedJoinCode;
}

// The invite link's secret this connection is still to be checked with. A device
// that came by a link holds the one it carried; the device that made the room holds its
// own once the other has started the check. Without X25519 neither can check, and a page
// that cannot puts no secret in its links. Two guests hold the one they were introduced with.
function heldLinkKey(link) {
  if (link.linkKeyChecked || page.joinCodesUsable !== true) return null;
  if (link.side) return link.side.secret;
  if (!page.isInitiator) return page.inviteLinkKey;
  return link.linkKeyStarted ? page.hostLinkKey : null;
}

// What this connection is still to be checked with, a join code first: { kind, secret }.
export function heldSecret(link) {
  const code = heldJoinCode(link);
  if (code) return { kind: 'code', secret: code };
  const key = heldLinkKey(link);
  return key ? { kind: link.side ? 'guests' : 'link', secret: key } : null;
}

// A new connection has new certificates, and a new code.
export function showSecurityCode(link, t) {
  const epoch = ++link.securityCodeEpoch;
  if (!t) {
    setSecurityCode(link, '');
    return;
  }
  deriveSecurityCode(t.certificates())
    .then(({ code, digest }) => { if (epoch === link.securityCodeEpoch) setSecurityCode(link, code, digest); })
    .catch(() => {});
}

function setSecurityCode(link, code, digest = '') {
  link.securityCode = code;
  link.securityDigest = digest;
  if (page.link === link) renderSecurityCode(code);
  renderDevices();
}

export function resetLinkBinding(link) {
  link.localLinkNonce = null;
  link.peerLinkNonce = null;
  link.linkSecretCache = null;
  link.codeExchange = null;
  link.linkKeyStarted = false;
  link.linkKeyChecked = false;
  link.checkedBy = '';
  link.pq = null;
  link.earlyPqFrame = null;
  link.directionKeys = null;
  link.boardSent = 0;
  link.boardTaken = 0;
  link.boardEarly = [];
  link.fingerprintsEarly.clear();
}

// These are used only when both devices said they do them. The other device
// first, so this one's capabilities are not settled before there is a device to tell.
export function bothDo(link, feature) {
  return peerSupportsFeature(link.peerCapabilities, feature) && peerSupportsFeature(localCapabilities(), feature);
}

export function pqActive(link) {
  return bothDo(link, FEATURE_PQ);
}

// And the exchange of this connection is done.
export function pqAgreed(link) {
  return !!(link.pq && link.pq.agreed);
}

// What this connection's keys are made from: the passphrase, the quantum-safe secret,
// or both. Null when nothing of Atonashi's own encrypts: an older device and no passphrase.
export function linkKeying(link) {
  const passphrase = getLocalPassphrase();
  return passphrase || pqActive(link) ? { passphrase } : null;
}

function pqNonces(link) {
  const localFirst = compareBytes(link.localLinkNonce, link.peerLinkNonce) < 0;
  return localFirst
    ? { low: link.localLinkNonce, high: link.peerLinkNonce }
    : { low: link.peerLinkNonce, high: link.localLinkNonce };
}

// Once the connection is up, both greetings are in and both devices are known to do it.
// The capabilities come through the server and the greetings through the connection,
// so this is tried on each, and an offer that came first waits for the capabilities.
export function startPq(link) {
  if (link.pq || !link.transport || !link.transportOpen || !link.localLinkNonce || !link.peerLinkNonce || !pqActive(link)) return;
  let resolve;
  let reject;
  const secret = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  secret.catch(() => {});
  const run = { offers: pqNonces(link).low === link.localLinkNonce, state: null, done: false, secret, resolve, reject };
  link.pq = run;
  secret.then(() => {
    if (link.pq !== run) return;
    run.agreed = true;
    addActivity('conn', 'Quantum-safe keys agreed');
    if (E2E_STATE) E2E_STATE.pqAgreed = true;
    renderPeerState();
  }, (err) => {
    if (link.pq !== run) return;
    addActivity('warn', `Quantum-safe keys not agreed (${err && err.message ? err.message : 'failed'})`);
  });
  if (run.offers) {
    makePqOffer().then(({ offer, state }) => {
      if (link.pq !== run) return;
      run.state = state;
      sendPqFrame(link, offer);
    }, run.reject);
  }
  if (link.earlyPqFrame) {
    const frame = link.earlyPqFrame;
    link.earlyPqFrame = null;
    handleInboundPq(link, frame);
  }
}

function sendPqFrame(link, payload) {
  const frame = encodeMetaFrame(makeHandshakeTransferId(), META_FLAG_PQ, payload);
  if (frame && link.transport) link.transport.send(frame).catch(() => {});
}

// The first offer, or the answer to this device's offer; anything else is dropped.
export async function handleInboundPq(link, payload) {
  if (!link.pq) {
    if (link.transportOpen && !link.earlyPqFrame && payload.byteLength === PQ_OFFER_BYTES) link.earlyPqFrame = payload.slice();
    startPq(link);
    return;
  }
  const run = link.pq;
  if (run.done || payload.byteLength !== (run.offers ? PQ_ANSWER_BYTES : PQ_OFFER_BYTES)) return;
  if (run.offers && !run.state) return;
  run.done = true;
  try {
    if (run.offers) {
      run.resolve(await finishPqOffer(run.state, payload.slice(), pqNonces(link)));
    } else {
      const { answer, secret } = await answerPqOffer(payload.slice(), pqNonces(link));
      if (link.pq !== run) return;
      sendPqFrame(link, answer);
      run.resolve(secret);
    }
  } catch (err) {
    run.reject(err);
  }
}

// The slow derivation happens once per connection and passphrase; transfers reuse it.
// With the quantum-safe secret it waits for that too.
function getLinkSecret(link, keying) {
  const local = link.localLinkNonce;
  const peer = link.peerLinkNonce;
  const passphrase = keying ? keying.passphrase : null;
  // Both devices do it, so a key without the secret would not match the other's.
  if (pqActive(link)) startPq(link);
  const run = link.pq;
  if ((pqActive(link) ? !run : !passphrase) || !local || !peer) {
    return Promise.reject(new Error('The secure link is not established yet'));
  }

  const cached = link.linkSecretCache;
  if (cached && cached.passphrase === passphrase && cached.local === local && cached.peer === peer && cached.pq === run) {
    return cached.promise;
  }

  const promise = (run ? run.secret : Promise.resolve(null))
    .then((pqSecret) => deriveLinkSecret(passphrase, local, peer, { pqSecret }));
  link.linkSecretCache = { passphrase, local, peer, pq: run, promise };
  promise.catch(() => {
    if (link.linkSecretCache && link.linkSecretCache.promise === promise) link.linkSecretCache = null;
  });
  return promise;
}

// Key for something this device encrypts first (a file it sends, its passphrase proof).
export async function deriveOutboundKey(link, keying, transferId) {
  const local = link.localLinkNonce;
  const peer = link.peerLinkNonce;
  const secret = await getLinkSecret(link, keying);
  return deriveTransferKey(secret, local, peer, transferId);
}

// Key for something the other device encrypted first.
export async function deriveInboundKey(link, keying, transferId) {
  const local = link.localLinkNonce;
  const peer = link.peerLinkNonce;
  const secret = await getLinkSecret(link, keying);
  return deriveTransferKey(secret, peer, local, transferId);
}

// The key that `derive` (crypto.js) makes for what goes 'out' or comes 'in' on this connection:
// only the other device can read or make what is sealed with it.
export function directionKey(link, derive, direction) {
  const secret = getLinkSecret(link, linkKeying(link));
  if (!link.directionKeys || link.directionKeys.secret !== secret) link.directionKeys = { secret, made: new Map() };
  const { made } = link.directionKeys;
  if (!made.has(derive)) {
    const local = link.localLinkNonce;
    const peer = link.peerLinkNonce;
    const keys = {
      out: secret.then((s) => derive(s, local, peer)),
      in: secret.then((s) => derive(s, peer, local)),
    };
    keys.out.catch(() => {});
    keys.in.catch(() => {});
    made.set(derive, keys);
  }
  return made.get(derive)[direction];
}

export function sendLinkHello(link) {
  if (!link.transport || !link.transportOpen || !link.localLinkNonce) return;
  const frame = encodeMetaFrame(makeHandshakeTransferId(), META_FLAG_HELLO, link.localLinkNonce);
  if (!frame) return;
  link.transport.send(frame).catch(() => {});
}

export function handleInboundLinkHello(link, payload) {
  if (!(payload instanceof Uint8Array) || payload.byteLength !== LINK_NONCE_BYTES) return;
  if (!link.localLinkNonce) return;
  // Our own greeting coming back is not a peer.
  if (sameBytes(payload, link.localLinkNonce)) return;
  // The first greeting stands for the life of the connection.
  if (link.peerLinkNonce) return;

  link.peerLinkNonce = payload.slice();
  link.linkSecretCache = null;
  startPq(link);
  maybeSendPassphraseHandshake(link, 'link established', { force: true }).catch(() => {});
  ensurePassphraseHandshakeLoop(link);
  startCodeExchange(link);
  sendFingerprints(link);
}
