/**
 * Both devices tell each other the SHA-256 of a file, so that both can show that it is the same.
 */

import {
  compareBytes, concatBytes, deriveFingerprintKey, sealFingerprint, openFingerprint,
  SEALED_FINGERPRINT_BYTES,
} from '../crypto.js';
import { FEATURE_FINGERPRINT } from '../capabilities.js';
import { E2E_STATE } from '../app/test-state.js';
import { hexId, hexBytes, shortFingerprint } from '../app/format.js';
import { addActivity } from '../app/activity.js';
import { fingerprintFile } from '../app/fingerprints.js';
import {
  META_FLAG_ENCRYPTED, META_FLAG_FINGERPRINT, FILE_ID_BYTES, FINGERPRINTS_EARLY_MOST,
  encodeMetaFrame, makeHandshakeTransferId,
} from './frames.js';
import { bothDo, directionKey } from './keys.js';

export function watchFingerprint(link, fileId, row) {
  if (!fileId || !bothDo(link, FEATURE_FINGERPRINT)) return;
  const rec = link.fingerprints.get(fileId);
  if (rec) {
    rec.row = row;
    return;
  }
  link.fingerprints.set(fileId, { own: null, peer: link.fingerprintsEarly.get(fileId) || null, row, state: '' });
  link.fingerprintsEarly.delete(fileId);
}

// The fingerprint of what this device sent or kept: shown, and given to the other device.
export function fingerprintOwn(link, fileId, blob) {
  const rec = link.fingerprints.get(fileId);
  if (!rec || !blob) return;
  fingerprintFile(blob).then((digest) => {
    if (link.fingerprints.get(fileId) !== rec) return;
    rec.own = digest;
    showFingerprint(link, fileId, rec);
    sendFingerprint(link, fileId, rec);
  }, (err) => addActivity('warn', `Fingerprint not taken (${err && err.message ? err.message : 'failed'})`));
}

function showFingerprint(link, fileId, rec) {
  if (!rec.own) return;
  const hex = hexId(rec.own);
  const state = !rec.peer ? 'own' : (compareBytes(rec.own, rec.peer) === 0 ? 'match' : 'mismatch');
  rec.row.setFingerprint(hex, state);
  if (state === rec.state) return;
  rec.state = state;
  if (state === 'match') addActivity('transfer', `Fingerprints match: ${shortFingerprint(hex)}`);
  if (state === 'mismatch') addActivity('warn', `Fingerprints differ: ${shortFingerprint(hex)} here`);
  if (E2E_STATE) {
    if (!E2E_STATE.fingerprints) E2E_STATE.fingerprints = {};
    E2E_STATE.fingerprints[fileId] = { own: hex, peer: rec.peer ? hexId(rec.peer) : null, state };
  }
}

async function sendFingerprint(link, fileId, rec) {
  if (!rec.own || !link.transport || !link.transportOpen || !link.peerLinkNonce || !bothDo(link, FEATURE_FINGERPRINT)) return;
  try {
    const id = hexBytes(fileId);
    const sealed = await sealFingerprint(await directionKey(link, deriveFingerprintKey, 'out'), id, rec.own);
    const frame = encodeMetaFrame(makeHandshakeTransferId(), META_FLAG_FINGERPRINT | META_FLAG_ENCRYPTED, concatBytes(id, sealed));
    if (frame && link.transport) await link.transport.send(frame);
  } catch {
    // Sent again on the next connection.
  }
}

// Each connection, once both greetings and the capabilities are in: a fingerprint may
// have been lost with the one before.
export function sendFingerprints(link) {
  for (const [fileId, rec] of link.fingerprints) sendFingerprint(link, fileId, rec);
}

export async function handleInboundFingerprint(link, payload, flags) {
  if (flags !== (META_FLAG_FINGERPRINT | META_FLAG_ENCRYPTED)) return;
  if (payload.byteLength !== FILE_ID_BYTES + SEALED_FINGERPRINT_BYTES) return;
  const id = payload.slice(0, FILE_ID_BYTES);
  const fileId = hexId(id);
  // For no file of this device, and none is on its way in.
  if (!link.fingerprints.has(fileId) && !link.confirming.size) return;
  let peer;
  try {
    peer = await openFingerprint(await directionKey(link, deriveFingerprintKey, 'in'), id, payload.slice(FILE_ID_BYTES));
  } catch {
    addActivity('warn', 'A fingerprint from the other device could not be opened');
    return;
  }
  const rec = link.fingerprints.get(fileId);
  if (!rec) {
    keepEarly(link, fileId, peer);
    return;
  }
  rec.peer = peer;
  showFingerprint(link, fileId, rec);
}

// A small file's fingerprint can be here before this device has begun with the file, and waits for it
// (watchFingerprint). When too many wait, the oldest goes.
function keepEarly({ fingerprintsEarly }, fileId, peer) {
  if (fingerprintsEarly.size >= FINGERPRINTS_EARLY_MOST) fingerprintsEarly.delete(fingerprintsEarly.keys().next().value);
  fingerprintsEarly.set(fileId, peer);
}
