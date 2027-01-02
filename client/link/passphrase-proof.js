/**
 * Each device proves to the other that it has the same passphrase, before anything is sent.
 */

import { decryptMeta, encryptMeta } from '../crypto.js';
import { E2E_STATE } from '../app/test-state.js';
import { _dec, _enc } from '../app/format.js';
import { getLocalCryptoMode } from '../app/passphrase.js';
import { updateSendButton, renderPeerState } from '../app/dashboard.js';
import { handleLiveFrame } from '../app/live-line.js';
import {
  META_FLAG_ENCRYPTED, META_FLAG_HELLO, META_FLAG_APP, META_FLAG_PQ, META_FLAG_FINGERPRINT,
  META_FLAG_LIVE, LIVE_FRAME_MAX_BYTES, BOARD_FRAME, META_FLAG_CODE, MAX_HANDSHAKE_PLAINTEXT_BYTES,
  HANDSHAKE_DEBOUNCE_MS, HANDSHAKE_FORCE_MIN_MS, HANDSHAKE_RETRY_STEPS_MS,
  HANDSHAKE_TYPING_SETTLE_MS, HANDSHAKE_INBOUND_MIN_MS, CRYPTO_CHECK_SLOW_MS, encodeMetaFrame,
  makeHandshakeTransferId,
} from './frames.js';
import {
  heldSecret, linkKeying, handleInboundPq, deriveOutboundKey, deriveInboundKey,
  handleInboundLinkHello,
} from './keys.js';
import { handleInboundFingerprint } from './fingerprint-exchange.js';
import { takeBoardFrame } from './board-frames.js';
import { handleInboundCodeFrame } from './code-check.js';
import { handleInboundAppFrame } from './app-frames.js';

function clearHandshakeTimers(link) {
  if (link.handshakeRetryTimer) {
    clearTimeout(link.handshakeRetryTimer);
    link.handshakeRetryTimer = null;
  }
  if (link.handshakeTypingTimer) {
    clearTimeout(link.handshakeTypingTimer);
    link.handshakeTypingTimer = null;
  }
  if (link.cryptoCheckTimer) {
    clearTimeout(link.cryptoCheckTimer);
    link.cryptoCheckTimer = null;
  }
  link.handshakeRetryStep = 0;
  link.cryptoCheckSlow = false;
}

export function resetPassphraseVerification(link) {
  link.passphraseVerified = false;
  link.handshakeLastSentAt = 0;
  link.handshakeSending = false;
  clearHandshakeTimers(link);
  if (E2E_STATE) E2E_STATE.passphraseVerified = false;
}

function needsPassphraseProof(link) {
  return !!(link.transport && link.transportOpen && linkKeying(link) && !link.passphraseVerified);
}

/**
 * Keep proving our passphrase until the peer proves theirs. Without this, a
 * person who types the passphrase a few seconds after connecting could be
 * left waiting forever: the one handshake sent at connect time was already
 * rejected and nothing else would trigger another.
 */
export function ensurePassphraseHandshakeLoop(link) {
  if (!needsPassphraseProof(link)) {
    if (link.handshakeRetryTimer) {
      clearTimeout(link.handshakeRetryTimer);
      link.handshakeRetryTimer = null;
    }
    if (link.cryptoCheckTimer) {
      clearTimeout(link.cryptoCheckTimer);
      link.cryptoCheckTimer = null;
    }
    link.handshakeRetryStep = 0;
    link.cryptoCheckSlow = false;
    return;
  }

  if (!link.cryptoCheckTimer && !link.cryptoCheckSlow) {
    link.cryptoCheckTimer = setTimeout(() => {
      link.cryptoCheckTimer = null;
      if (!needsPassphraseProof(link)) return;
      link.cryptoCheckSlow = true;
      updateSendButton();
    }, CRYPTO_CHECK_SLOW_MS);
  }

  if (link.handshakeRetryTimer) return;
  const index = Math.min(link.handshakeRetryStep, HANDSHAKE_RETRY_STEPS_MS.length - 1);
  link.handshakeRetryTimer = setTimeout(() => {
    link.handshakeRetryTimer = null;
    if (!needsPassphraseProof(link)) return;
    link.handshakeRetryStep += 1;
    maybeSendPassphraseHandshake(link, 'retry', { force: true }).catch(() => {});
    ensurePassphraseHandshakeLoop(link);
  }, HANDSHAKE_RETRY_STEPS_MS[index]);
}

export function schedulePassphraseHandshakeAfterTyping(link) {
  if (link.handshakeTypingTimer) clearTimeout(link.handshakeTypingTimer);
  link.handshakeTypingTimer = setTimeout(() => {
    link.handshakeTypingTimer = null;
    maybeSendPassphraseHandshake(link, 'local passphrase changed', { force: true }).catch(() => {});
    ensurePassphraseHandshakeLoop(link);
  }, HANDSHAKE_TYPING_SETTLE_MS);
}

export async function maybeSendPassphraseHandshake(link, reason, { force = false } = {}) {
  // Best-effort: confirms both peers share the same passphrase so we don't
  // waste time/bandwidth sending a large encrypted transfer that will fail.
  if (!link.transport || !link.transportOpen) return;
  // Whether the quantum-safe secret goes in is known once the capabilities are.
  if (!link.peerCapabilities) return;
  // A join code still being checked brings the passphrase: a proof made before it could
  // not match, and would cost the other device a derivation ahead of the code's seal. A
  // proof waits for an invite link's check too: until then, the other end of the
  // connection could be anyone, and a proof is something to guess a passphrase against.
  if (heldSecret(link)) return;
  const keying = linkKeying(link);
  if (!keying) return;

  const now = Date.now();
  if (link.handshakeSending) return;
  const minGap = force ? HANDSHAKE_FORCE_MIN_MS : HANDSHAKE_DEBOUNCE_MS;
  if (link.handshakeLastSentAt && (now - link.handshakeLastSentAt) < minGap) return;

  // The proof is bound to the peer's nonce; its greeting triggers this again.
  if (!link.peerLinkNonce) return;

  link.handshakeSending = true;
  link.handshakeLastSentAt = now;

  const transferId = makeHandshakeTransferId();

  try {
    const aesKey = await deriveOutboundKey(link, keying, transferId);
    const obj = { v: 1, kind: 'handshake', ts: now, reason: String(reason || '') };
    const plain = _enc.encode(JSON.stringify(obj));
    if (plain.byteLength === 0 || plain.byteLength > MAX_HANDSHAKE_PLAINTEXT_BYTES) return;

    const flags = META_FLAG_ENCRYPTED;
    const encrypted = await encryptMeta(aesKey, transferId, flags, plain);
    const frame = encodeMetaFrame(transferId, flags, encrypted);
    if (!frame) return;

    await link.transport.send(frame);
  } catch {
    // Ignore: handshake is UX-only and must never disrupt the app.
  } finally {
    link.handshakeSending = false;
  }
}

export async function handleInboundHandshakeMetaFrame(link, frame, transferId) {
  if (!(frame instanceof Uint8Array) || frame.byteLength < 12) return;

  const flags = frame[9] & 0xff;
  const metaLen = ((frame[10] << 8) | frame[11]) >>> 0;
  if (metaLen > (flags === META_FLAG_LIVE || flags === BOARD_FRAME ? LIVE_FRAME_MAX_BYTES : 4096)) return;
  if (12 + metaLen !== frame.byteLength) return;

  if (flags === META_FLAG_LIVE) {
    await handleLiveFrame(link, frame.subarray(12, 12 + metaLen));
    return;
  }

  // In a line of their own, which holds up nothing else.
  if (flags === BOARD_FRAME) {
    takeBoardFrame(link, frame.slice(12));
    return;
  }

  if ((flags & META_FLAG_CODE) !== 0) {
    await handleInboundCodeFrame(link, frame.subarray(12, 12 + metaLen), transferId, flags);
    return;
  }

  if (flags === META_FLAG_APP) {
    handleInboundAppFrame(link, frame.subarray(12, 12 + metaLen));
    return;
  }

  // Not waited for: its crypto would hold up the frames behind it, such as a join code's
  // seal, and whatever needs the secret waits for it anyway.
  if (flags === META_FLAG_PQ) {
    handleInboundPq(link, frame.subarray(12, 12 + metaLen)).catch(() => {});
    return;
  }
  if ((flags & ~META_FLAG_ENCRYPTED) === META_FLAG_FINGERPRINT) {
    await handleInboundFingerprint(link, frame.subarray(12, 12 + metaLen), flags);
    return;
  }

  const encrypted = (flags & META_FLAG_ENCRYPTED) !== 0;
  if (!encrypted) {
    if ((flags & META_FLAG_HELLO) !== 0) handleInboundLinkHello(link, frame.subarray(12, 12 + metaLen));
    return;
  }

  // A well-formed handshake means the peer encrypts with a passphrase, whether
  // or not we can open it. That is what lets a device that joined without one
  // ask for it straight away (with an older device: see peerUsesPassphrase).
  if (!link.peerHandshakeSeen) {
    link.peerHandshakeSeen = true;
    if (getLocalCryptoMode() !== 'passphrase') {
      renderPeerState();
      updateSendButton();
    }
  }

  const keying = linkKeying(link);
  if (!keying) return;

  // Bound the key-derivation work a peer can make this side do. A proof that comes too soon after
  // the last one waits for its turn, unless another has come by then: it may be the one that opens.
  clearTimeout(link.handshakeInboundTimer);
  const early = link.handshakeInboundAt + HANDSHAKE_INBOUND_MIN_MS - performance.now();
  if (early > 0) {
    const epoch = link.linkEpoch;
    link.handshakeInboundTimer = setTimeout(() => {
      link.controlFrameTail = link.controlFrameTail
        .then(() => (epoch === link.linkEpoch ? handleInboundHandshakeMetaFrame(link, frame, transferId) : null))
        .catch(() => {});
    }, early);
    return;
  }
  link.handshakeInboundAt = performance.now();

  // Only a proof made for this connection, by the other end of it, opens with this key.
  // This device's own proof sent back to it does not, and neither does an old one.
  let aesKey = null;
  try {
    aesKey = await deriveInboundKey(link, keying, transferId);
  } catch {
    return;
  }

  let payload = frame.subarray(12, 12 + metaLen);
  try {
    payload = await decryptMeta(aesKey, transferId, flags, payload);
  } catch {
    if (link.passphraseVerified) {
      link.passphraseVerified = false;
      if (E2E_STATE) E2E_STATE.passphraseVerified = false;
      renderPeerState();
      updateSendButton();
    }
    ensurePassphraseHandshakeLoop(link);
    return;
  }

  let obj = null;
  try {
    obj = JSON.parse(_dec.decode(payload));
  } catch {
    return;
  }

  // Any successful decryption of a reserved-domain handshake META proves the passphrase matches.
  // Keep the JSON check for debugging / future-proofing, but don't require it for verification.
  if (!obj || typeof obj !== 'object' || obj.v !== 1 || obj.kind !== 'handshake') {
    // Still accept as verification if decrypt succeeded.
  }

  if (!link.passphraseVerified) {
    link.passphraseVerified = true;
    if (E2E_STATE) E2E_STATE.passphraseVerified = true;
    ensurePassphraseHandshakeLoop(link);
    renderPeerState();
    updateSendButton();
    // The peer just proved itself to us; make sure it has our proof too.
    maybeSendPassphraseHandshake(link, 'verified reply', { force: true }).catch(() => {});
  } else if (obj.reason !== 'verified reply') {
    // A device still proving itself has not read this one's proof: the last one may have
    // reached it before it had the passphrase, and this side stopped sending once verified.
    maybeSendPassphraseHandshake(link, 'verified reply', { force: true }).catch(() => {});
  }
}
