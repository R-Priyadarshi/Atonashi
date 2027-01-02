/**
 * What goes over a connection besides the files themselves, in bytes, and how long each thing is
 * waited for.
 */

import { MSG_ABORT, MSG_META } from '../receiver.js';
import { PARAMS, IS_E2E } from '../app/address.js';

// The pair ICE settles on can change in the first seconds, and later when a network does:
// read when the connection opens, 1.5 and 5 seconds after that, then every 15 seconds.
export const ROUTE_PROBE_DELAYS_MS = [1500, 3500];
export const ROUTE_RECHECK_MS = 15000;

export const META_FLAG_ENCRYPTED = 0x01;
// A reserved-domain META frame with this flag (and not the encrypted one) is a greeting:
// its payload is the sender's link nonce. Older builds ignore unencrypted frames there.
export const META_FLAG_HELLO = 0x02;
// A reserved-domain META frame with only this flag carries, as JSON, what the
// server carries on other connections: { type: 'capabilities' | 'ready', payload }.
export const META_FLAG_APP = 0x08;
// The quantum-safe offer and answer (client/pq-link.js), and the fingerprint of a
// file, each in a reserved-domain META frame of its own.
export const META_FLAG_PQ = 0x10;
export const META_FLAG_FINGERPRINT = 0x20;
// What two devices say to each other about a screen, as JSON ("Show my screen"),
// and about a call ("Talk live"). A description of the connection does not fit
// the 4 KiB of the other frames.
export const META_FLAG_LIVE = 0x40;
export const LIVE_FRAME_MAX_BYTES = 0xffff;
// The most an older Atonashi takes: more would end the connection.
export const LIVE_FRAME_ONCE_MAX_BYTES = 16 * 1024;
// What two devices tell each other about the page they share, sealed ("Write and
// draw"), and as large at most.
const META_FLAG_BOARD = 0x80;
export const BOARD_FRAME = META_FLAG_BOARD | META_FLAG_ENCRYPTED;
export const BOARD_EARLY_MOST = 32;
// A file's id in a fingerprint: the 32 hex characters of client/resume.js, as bytes.
export const FILE_ID_BYTES = 16;
export const FINGERPRINTS_EARLY_MOST = 1024;
export const MAX_RECEIPT_PLAINTEXT_BYTES = 1024;

export const META_FLAG_CODE = 0x04;
const RECEIPT_TIMEOUT_MS = 120 * 1000;

export function receiptWaitMs() {
  const t = IS_E2E ? window.__e2eReceiptTimeoutMs : null;
  return Number.isFinite(t) && t > 0 ? t : RECEIPT_TIMEOUT_MS;
}

// Flow control. The sender keeps at most FLOW_WINDOW_CHUNKS chunks (~3 MiB) of a
// file unacknowledged, which stays below the receiver's 4 MiB bounded queue, so a slow receiver
// slows the sender down instead of overflowing. What the receiver has consumed it confirms
// chunk by chunk: the sender shows it, and keeps no more on its way than the
// connection carries (client/flow.js). Through the relay every confirmation counts as a
// message, so there it comes after so many chunks or after so long, whichever is first, unless
// a page is drawn on beside the file.
export const FLOW_WINDOW_CHUNKS = 48;
export const FLOW_ACK_EVERY_CHUNKS = 8;
export const FLOW_ACK_EVERY_MS = 250;
export const ACK_FRAME_BYTES = 13;

// What two devices tell each other about the connection travels in META frames that belong to no
// transfer. Their ids have the high bit of the first byte set, so none is taken for a transfer's.
const HANDSHAKE_DOMAIN_BIT = 0x80;
export const MAX_HANDSHAKE_PLAINTEXT_BYTES = 256;
export const HANDSHAKE_DEBOUNCE_MS = 1500;
// A forced send (answering a peer, or the person just finished typing) still
// respects a floor so nothing can make this side derive keys in a tight loop.
export const HANDSHAKE_FORCE_MIN_MS = 400;
// While this side holds a passphrase but has no proof the peer does, keep
// offering proof: the peer may still be typing theirs.
export const HANDSHAKE_RETRY_STEPS_MS = [1500, 2000, 3000, 4000, 5000];
export const HANDSHAKE_TYPING_SETTLE_MS = 600;
// Each inbound handshake costs a PBKDF2 derivation; never do more than one in this time.
export const HANDSHAKE_INBOUND_MIN_MS = 300;
// After this long without proof, tell the person the passphrases differ.
export const CRYPTO_CHECK_SLOW_MS = 6000;
export const CONNECT_SLOW_MS = 12000;

export function encodeAbortFrame(transferId) {
  if (!(transferId instanceof Uint8Array) || transferId.length !== 8) return null;
  const msg = new Uint8Array(9);
  msg[0] = MSG_ABORT;
  msg.set(transferId, 1);
  return msg;
}

export function encodeMetaFrame(transferId, flags, metaPayload) {
  if (!(transferId instanceof Uint8Array) || transferId.length !== 8) return null;
  const payload = metaPayload instanceof Uint8Array ? metaPayload : new Uint8Array(metaPayload);
  const len = payload.byteLength;
  if (len > 0xffff) return null;
  const msg = new Uint8Array(12 + len);
  msg[0] = MSG_META;
  msg.set(transferId, 1);
  msg[9] = flags & 0xff;
  msg[10] = (len >>> 8) & 0xff;
  msg[11] = len & 0xff;
  msg.set(payload, 12);
  return msg;
}

export function makeHandshakeTransferId() {
  const id = new Uint8Array(8);
  crypto.getRandomValues(id);
  id[0] |= HANDSHAKE_DOMAIN_BIT;
  return id;
}

export function isHandshakeTransferId(transferId) {
  return (
    (transferId instanceof Uint8Array) &&
    transferId.length === 8 &&
    (transferId[0] & HANDSHAKE_DOMAIN_BIT) === HANDSHAKE_DOMAIN_BIT
  );
}

// 'accepted' answers an offer.
const RECEIPT_SINKS = new Set(['saved', 'download', 'discarded', 'shown', 'accepted']);
// A message is held in memory to be shown, so it stays small.
export const TEXT_MAX_BYTES = 64 * 1024;
// How much of something shown, not saved, the page holds before it goes into a Blob.
export const INLINE_FOLD_BYTES = 8 * 1024 * 1024;
// Pictures shown as thumbnails: common photo formats (no SVG), small enough to decode
// without a spike in memory.
const PREVIEW_TYPE_RE = /^image\/(?:png|jpeg|gif|webp|avif|bmp)$/;
const PREVIEW_MAX_BYTES = 32 * 1024 * 1024;

export function canPreview(type, size) {
  return PREVIEW_TYPE_RE.test(String(type || '')) && Number(size) > 0 && Number(size) <= PREVIEW_MAX_BYTES;
}

const RECEIPT_REASON_RE = /^[a-z][a-z_]{0,31}$/;

export function normalizeReceiptSink(value) {
  return RECEIPT_SINKS.has(value) ? value : 'discarded';
}

export function normalizeReceiptReason(value) {
  return typeof value === 'string' && RECEIPT_REASON_RE.test(value) ? value : '';
}

// How long a connection attempt may stay without an open channel. Network failures are
// reported by the transport itself; this covers the case where nothing happens at all,
// such as an offer that is never answered.
export const CONNECT_DEADLINE_MS = 45_000;
// Test-only: a shorter deadline so the gate does not have to wait 45 s. It can only
// shorten the deadline, never extend it.
export const E2E_CONNECT_DEADLINE_MS = (() => {
  if (!IS_E2E) return 0;
  const raw = Number(PARAMS.get('connectDeadlineMs') || 0);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(CONNECT_DEADLINE_MS, Math.max(1000, Math.floor(raw)));
})();

// How long the device that made the room waits for a direct route before it moves
// to Atonashi's relay. Most direct connections open within a few seconds.
export const RELAY_FALLBACK_MS = 8000;
// Test-only: no direct route at all, and a shorter wait for one.
export const E2E_NO_DIRECT = IS_E2E && PARAMS.get('noDirect') === '1';
// Test-only: none between two guests.
export const E2E_GUESTS_APART = IS_E2E && PARAMS.get('noDirect') === 'guests';
export const E2E_RELAY_FALLBACK_MS = (() => {
  if (!IS_E2E) return 0;
  const raw = Number(PARAMS.get('relayFallbackMs') || 0);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(RELAY_FALLBACK_MS, Math.max(500, Math.floor(raw)));
})();
