/**
 * What the other device says about the files it is getting: how much has arrived, that one is
 * complete, or that it stopped.
 */

import {
  MSG_END, MSG_ABORT, MSG_META, MSG_ACK, MSG_PASS, PASS_HEADER_BYTES, encodeAckFrame,
  decodeAckedChunks,
} from '../receiver.js';
import { encryptReceipt, decryptReceipt } from '../crypto.js';
import {
  peerSupportsFeature, FEATURE_FLOW_CONTROL, FEATURE_CONFIRMS, FEATURE_TEXT,
} from '../capabilities.js';
import { IS_E2E } from '../app/address.js';
import { page } from '../app/state.js';
import { E2E_STATE } from '../app/test-state.js';
import { _dec, _enc, formatBytes, hexId } from '../app/format.js';
import { addActivity } from '../app/activity.js';
import { updateTransferLedgerTransfer } from '../app/transfer-log.js';
import { renderStateStrip } from '../app/dashboard.js';
import { takeCircle } from '../app/everyone.js';
import { DELIVERED_TEXT, SEEN_ONCE_DELIVERED, describeReceiverRefusal } from '../app/sending.js';
import {
  META_FLAG_ENCRYPTED, MAX_RECEIPT_PLAINTEXT_BYTES, FLOW_WINDOW_CHUNKS, ACK_FRAME_BYTES,
  encodeAbortFrame, encodeMetaFrame, isHandshakeTransferId, normalizeReceiptSink,
  normalizeReceiptReason,
} from './frames.js';
import { handleInboundHandshakeMetaFrame } from './passphrase-proof.js';
import { handleOfferAnswer } from './offering.js';

// What a send is called off with when the other device stopped it.
export const STOPPED_THERE = 'The other device stopped it';

export function peerSupportsFlowControl(link) {
  return peerSupportsFeature(link.peerCapabilities, FEATURE_FLOW_CONTROL);
}

export function peerConfirmsAll(link) {
  return peerSupportsFlowControl(link) && peerSupportsFeature(link.peerCapabilities, FEATURE_CONFIRMS);
}

// How much of a transfer may be on its way. What the connection carries counts where every
// chunk is confirmed; `ahead`: what does not wait for the files (a message, an offer).
export function outboundWindow(link, ahead) {
  return {
    ahead,
    // Only apply a window if the peer will actually acknowledge chunks.
    flowWindowChunks: peerSupportsFlowControl(link) ? FLOW_WINDOW_CHUNKS : 0,
    flow: peerConfirmsAll(link) ? link.flow : null,
  };
}

export function peerSupportsText(link) {
  return peerSupportsFeature(link.peerCapabilities, FEATURE_TEXT);
}

export function sendFlowAck(link, transferId, consumedChunks) {
  if (!link.transport || !link.transportOpen) return;
  const frame = encodeAckFrame(transferId, consumedChunks);
  if (!frame) return;
  // Best-effort and never awaited: the receive loop must not stall on its own ACK.
  link.transport.send(frame).catch(() => {});
}

// What the lists call something sent: its name, or the start of its number when it has none.
function sentName(link, entry, key) {
  return entry.ledgerTransfer ? entry.ledgerTransfer.title : key.slice(0, 8);
}

// All of it was handed over, and the other device never said that it has it.
export function showUnconfirmed(link, entry, key) {
  if (entry.row) {
    entry.row.setStatus('Sent · the other device did not confirm');
    entry.row.setSpeed('');
  }
  if (entry.ledgerTransfer) {
    updateTransferLedgerTransfer(entry.ledgerTransfer, {
      state: 'receipt-timeout',
      detail: `No confirmation for ${sentName(link, entry, key)}`,
    });
  }
  addActivity('warn', `No confirmation for ${sentName(link, entry, key)}`);
}

// Nothing more is expected of a transfer: what it had on its way leaves room for the others.
export function dropOutbound(link, key) {
  const entry = link.outboundTransfers.get(key);
  if (!entry) return;
  entry.share.close();
  link.outboundTransfers.delete(key);
}

export function clearOutboundTransfers(link) {
  for (const [key, entry] of link.outboundTransfers) {
    if (entry.receiptTimer) {
      clearTimeout(entry.receiptTimer);
      entry.receiptTimer = null;
      showUnconfirmed(link, entry, key);
    }
    dropOutbound(link, key);
  }
}

export function sendPeerAbort(link, transferId) {
  if (!link.transport || !link.transportOpen) return;
  const frame = encodeAbortFrame(transferId);
  if (!frame) return;
  link.transport.send(frame).catch(() => {});
}

export async function sendReceipt(link, transferId, { aesKey = null, status = 'ok', sink = 'discarded', bytes = 0, reason = '' } = {}) {
  if (!link.transport || !link.transportOpen) return;
  if (!(transferId instanceof Uint8Array) || transferId.length !== 8) return;

  const b = Number.isFinite(bytes) && bytes >= 0 ? Math.floor(bytes) : 0;
  const receipt = {
    v: 1,
    kind: 'receipt',
    status: status === 'ok' ? 'ok' : 'abort',
    sink: normalizeReceiptSink(sink),
    bytes: b,
  };
  // Optional machine-readable hint so the sender can explain a refusal.
  const why = normalizeReceiptReason(reason);
  if (why && receipt.status === 'abort') receipt.reason = why;

  let plain;
  try {
    plain = _enc.encode(JSON.stringify(receipt));
  } catch {
    return;
  }

  if (plain.byteLength === 0 || plain.byteLength > MAX_RECEIPT_PLAINTEXT_BYTES) return;

  let flags = 0;
  let payload = plain;

  if (aesKey) {
    flags |= META_FLAG_ENCRYPTED;
    try {
      // Receipts have their own nonce + AAD domain: the sender already used
      // this transfer's metadata nonce for the META frame under the same key.
      payload = await encryptReceipt(aesKey, transferId, flags, plain);
    } catch {
      return;
    }
  }

  const frame = encodeMetaFrame(transferId, flags, payload);
  if (!frame) return;

  // Best-effort; never throw.
  link.transport.send(frame).catch(() => {});
}

export function onTransportControlFrame(link, data) {
  // Control frames are rare next to CHUNK frames: filter by type first so the
  // hot path costs one comparison.
  const frame = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (frame.byteLength < 9) return;

  const type = frame[0] & 0xff;

  // From one guest to another, in the order it came.
  if (type === MSG_PASS) {
    if (frame.byteLength >= PASS_HEADER_BYTES) takeCircle(link, frame);
    return;
  }

  // Flow-control ACK for one of our outbound transfers: open the send window.
  // Synchronous and order-independent, so it never waits behind the queue.
  if (type === MSG_ACK) {
    if (frame.byteLength !== ACK_FRAME_BYTES) return;
    const flowEntry = link.outboundTransfers.get(hexId(frame.subarray(1, 9)));
    if (flowEntry) takeAck(link, flowEntry, decodeAckedChunks(frame));
    if (!flowEntry?.share.bytes) link.transport.answer();
    return;
  }

  // The last word of a transfer, or one by itself. A chunk is answered by its confirmation.
  if (type === MSG_END || type === MSG_ABORT || type === MSG_META) link.transport.answer();
  if (type !== MSG_ABORT && type !== MSG_META) return;

  // A frame still waiting in this queue when its connection is torn down must not be
  // applied to the connection that comes next.
  const epoch = link.linkEpoch;
  link.controlFrameTail = link.controlFrameTail
    .then(() => (epoch === link.linkEpoch ? handleOutboundControlFrame(link, frame, type) : null))
    .catch(() => {});
}

// How much of a transfer the receiver has: what the overall line counts, where a transfer
// cut off goes on from, and from a device that confirms all of it, what the row shows.
function takeAck(link, entry, ackedChunks) {
  const before = entry.share.confirmedBytes;
  entry.share.confirm(ackedChunks);
  if (entry.share.confirmedBytes === before) return;
  link.confirmedAt = performance.now();
  if (entry.ledgerTransfer && entry.resumeInfo) {
    updateTransferLedgerTransfer(entry.ledgerTransfer, { confirmedBytes: entry.resumeInfo.resumeFrom + entry.share.confirmedBytes });
  }
  if (entry.onConfirmed) entry.onConfirmed(entry);
}

async function handleOutboundControlFrame(link, frame, type) {
  const transferId = frame.subarray(1, 9);

  // Passphrase verification handshake (encrypted META in reserved transferId domain).
  if (type === MSG_META && isHandshakeTransferId(transferId)) {
    await handleInboundHandshakeMetaFrame(link, frame, transferId);
    return;
  }

  const key = hexId(transferId);
  const entry = link.outboundTransfers.get(key);
  if (!entry) return;

  if (type === MSG_ABORT && entry.offer) {
    handleOfferAnswer(link, entry, key, 'refused');
    return;
  }

  if (type === MSG_ABORT) {
    if (entry.receiptTimer) {
      try { clearTimeout(entry.receiptTimer); } catch {}
      entry.receiptTimer = null;
    }

    try { if (entry.row) entry.row.setStatus('Stopped by the other device'); } catch {}
    try {
      if (entry.sender) {
        entry.sender.cancel(STOPPED_THERE, { notifyPeer: false });
      }
    } catch {}
    if (IS_E2E && E2E_STATE) {
      E2E_STATE.sentAbortCount = (E2E_STATE.sentAbortCount || 0) + 1;
      E2E_STATE.lastOutboundOutcome = 'receiver-cancelled';
    }
    if (entry.ledgerTransfer) {
      updateTransferLedgerTransfer(entry.ledgerTransfer, {
        state: 'receiver-aborted',
        detail: `The other device stopped ${sentName(link, entry, key)}`,
      });
    }
    addActivity('warn', `The other device stopped ${sentName(link, entry, key)}`);

    dropOutbound(link, key);
    renderStateStrip();
    return;
  }

  // META receipt frame: [type(1)] [transferId(8)] [flags(1)] [metaLen(2)] [metaPayload]
  if (frame.byteLength < 12) return;
  const flags = frame[9] & 0xff;
  const metaLen = ((frame[10] << 8) | frame[11]) >>> 0;
  if (metaLen > 4096) return;
  if (12 + metaLen !== frame.byteLength) return;

  let payload = frame.subarray(12, 12 + metaLen);
  const encrypted = (flags & META_FLAG_ENCRYPTED) !== 0;

  // A transfer that went out encrypted is only ever confirmed by an encrypted receipt.
  // A plaintext one is something anybody on the path could have written.
  if (entry.encrypted && !encrypted) {
    addActivity('warn', `Ignored a confirmation for ${sentName(link, entry, key)} that was not sealed`);
    return;
  }

  if (encrypted) {
    // The key this transfer was sent under, kept with it. Nothing is derived here, so a
    // peer cannot make this side do key derivations by sending receipts.
    const aesKey = entry.keyHolder ? entry.keyHolder.key : null;
    if (!aesKey) return;

    try {
      payload = await decryptReceipt(aesKey, transferId, flags, payload);
    } catch {
      return;
    }
  }

  let obj = null;
  try {
    obj = JSON.parse(_dec.decode(payload));
  } catch {
    return;
  }

  if (!obj || typeof obj !== 'object' || obj.v !== 1 || obj.kind !== 'receipt') return;

  const status = obj.status === 'ok' ? 'ok' : 'abort';
  const sink = normalizeReceiptSink(obj.sink);

  // The answer to an offer.
  if (entry.offer) {
    const reason = normalizeReceiptReason(obj.reason);
    handleOfferAnswer(link, entry, key, status === 'ok' && sink === 'accepted' ? 'accepted' : (reason || 'refused'));
    return;
  }

  // The receiver refused or stopped a transfer that is still streaming: stop
  // sending now and let startOutboundTransfer() settle the row with the reason.
  if (status !== 'ok' && entry.sender) {
    entry.sender.peerAbortReason = normalizeReceiptReason(obj.reason);
    try { entry.sender.cancel(STOPPED_THERE, { notifyPeer: false }); } catch {}
    return;
  }

  if (entry.receiptTimer) {
    try { clearTimeout(entry.receiptTimer); } catch {}
    entry.receiptTimer = null;
  }

  // "ok" has to be about the whole file. A receiver that confirms a different number of
  // bytes did not get what was sent.
  const sentTotal = typeof entry.getSentBytes === 'function' ? entry.getSentBytes() : null;
  const confirmedBytes = Number.isSafeInteger(obj.bytes) ? obj.bytes : -1;
  if (status === 'ok' && sentTotal !== null && confirmedBytes !== sentTotal) {
    try {
      if (entry.row) {
        entry.row.setStatus('Not confirmed · sizes differ');
        entry.row.setProgress(-1);
        entry.row.setOutcome(
          `The other device reported ${formatBytes(Math.max(0, confirmedBytes))}, but ${formatBytes(sentTotal)} was sent. Treat this file as not delivered and send it again.`,
          { warn: true }
        );
      }
    } catch {}
    if (entry.ledgerTransfer) {
      updateTransferLedgerTransfer(entry.ledgerTransfer, {
        state: 'receipt-abort',
        detail: `The sizes differ for ${sentName(link, entry, key)}`,
      });
    }
    addActivity('warn', `The sizes differ for ${sentName(link, entry, key)}: ${sentTotal} bytes sent, ${confirmedBytes} confirmed`);
    dropOutbound(link, key);
    renderStateStrip();
    return;
  }

  if (status === 'ok') {
    const deliveredDetail = {
      saved: 'Delivered and saved on the other device',
      download: 'Delivered as a download in the other browser',
      shown: 'Delivered and shown on the other device',
    }[sink] || 'Delivered, and not kept on the other device';
    try {
      if (entry.row) {
        entry.row.setStatus('Delivered');
        entry.row.setOutcome(SEEN_ONCE_DELIVERED[entry.seenOnce] || DELIVERED_TEXT[sink] || DELIVERED_TEXT.saved, { ok: sink !== 'discarded', warn: sink === 'discarded' });
      }
    } catch {}
    if (entry.ledgerTransfer) {
      updateTransferLedgerTransfer(entry.ledgerTransfer, {
        state: sink === 'shown' ? 'delivered-text' : `delivered-${sink}`,
        detail: deliveredDetail,
      });
    }
    addActivity('receipt', `Delivered: ${sentName(link, entry, key)}`);
    entry.delivered = true;
    page.sessionFinishedTransfers += 1;
    if (IS_E2E && E2E_STATE) {
      E2E_STATE.deliveredCount = (E2E_STATE.deliveredCount || 0) + 1;
      if (sink === 'saved') E2E_STATE.deliveredSavedCount = (E2E_STATE.deliveredSavedCount || 0) + 1;
      if (sink === 'download') E2E_STATE.deliveredDownloadCount = (E2E_STATE.deliveredDownloadCount || 0) + 1;
      if (sink === 'discarded') E2E_STATE.deliveredDiscardCount = (E2E_STATE.deliveredDiscardCount || 0) + 1;
      if (sink === 'shown') E2E_STATE.deliveredTextCount = (E2E_STATE.deliveredTextCount || 0) + 1;
    }
    renderStateStrip();
  } else {
    const reason = normalizeReceiptReason(obj.reason);
    const refusal = reason ? describeReceiverRefusal(reason) : null;
    try {
      if (entry.row) {
        entry.row.setStatus(refusal ? refusal.status : 'Stopped by the other device');
        if (refusal) {
          entry.row.setProgress(-1);
          entry.row.setOutcome(refusal.outcome, { warn: true });
        }
      }
    } catch {}
    if (entry.ledgerTransfer) {
      updateTransferLedgerTransfer(entry.ledgerTransfer, {
        state: 'receipt-abort',
        detail: `The other device stopped ${sentName(link, entry, key)}`,
      });
    }
    addActivity('receipt', `The other device stopped ${sentName(link, entry, key)}`);
  }

  dropOutbound(link, key);
  renderStateStrip();
}
