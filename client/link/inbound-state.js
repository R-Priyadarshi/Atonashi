/**
 * One transfer on its way in
 *
 * A file, a message, something to see once or an offer: what is known of it, and what more than one of
 * its steps does. inbound.js takes it in piece by piece, inbound-meta.js reads what its sender says of
 * it, inbound-target.js settles where it goes, and inbound-end.js how it ends.
 */

import { page } from '../app/state.js';
import { hexId } from '../app/format.js';
import { addActivity } from '../app/activity.js';
import {
  createTransferLedgerEntry, createTransferLedgerTransfer, updateTransferLedgerTransfer,
  dropTransferLedgerEntry,
} from '../app/transfer-log.js';
import { getReceiveDestinationState, describeReceiveDestination } from '../app/receiving.js';
import { addTransferRow } from '../app/transfer-row.js';
import { SILENT_ROW } from '../app/offers.js';
import { peerSupportsFlowControl, sendPeerAbort, sendReceipt } from './receipts.js';

export function createInbound(link, session) {
  const id = hexId(session.transferId);
  // Shown once its metadata says what it is: an offer gets no row of its own.
  const row = addTransferRow({ direction: 'in', title: id, hidden: true, device: link });
  const ledgerEntry = createTransferLedgerEntry({
    direction: 'in',
    source: 'incoming',
    count: 1,
    totalBytes: 0,
    title: id.slice(0, 8),
    detail: 'Waiting for its name and size',
  });
  const ledgerTransfer = createTransferLedgerTransfer(ledgerEntry, {
    title: id.slice(0, 8),
    totalBytes: 0,
    state: 'receiving',
  });
  row.setStatus('Receiving');
  const { mode } = getReceiveDestinationState();
  row.setOutcome(describeReceiveDestination(), { warn: mode === 'discard', ok: mode === 'saved', named: mode === 'saved' });

  return {
    link,
    session,
    id,
    row,
    ledgerEntry,
    ledgerTransfer,
    sessionEpoch: page.sessionEpoch,
    reader: null,
    aesKey: null,
    cancelled: false, // by the person here
    abortSent: false,
    receiptSent: false,

    // What has come in, and how much of it the sender was told of. An older Atonashi would refuse the
    // frame that tells it.
    bytes: 0,
    chunks: 0,
    ackedChunks: 0,
    lastAckAt: 0,
    acks: peerSupportsFlowControl(link),
    relay: link.transport.relay,

    // What the sender says of it.
    meta: null,
    kind: 'file', // or 'text', 'view' (to be seen once), 'offer'
    expectedBytes: null, // of this transfer
    totalExpected: null, // of the whole file, which this transfer may be the rest of
    resumeFields: null, // which file this is, and where this transfer starts in it
    run: null, // the files that were sent with it (client/tally.js)
    saveName: `atonashi-${id}.bin`,
    saveRelativePath: '',
    metaType: '',
    fileName: null,
    filePath: null,
    fileOfferId: '', // the offer a file was accepted under
    offerId: '',
    textOnce: false, // a message to be read once
    viewHint: 'photo', // for its row while it arrives: what it is, its bytes decide
    seenOnceReserved: 0, // bytes set aside for what is to be seen once

    // Where it goes, and what there is of it there.
    attempt: null,
    sinkMode: 'discard', // or 'folder', 'download', and the kind of what is shown and not saved
    targetReady: false,
    baseOffset: 0,
    savedAs: '',
    writable: null,
    createdTarget: null, // the file made in the folder, until it is complete
    savedFileHandle: null,
    memorySink: null,
    inline: null, // { parts, pending, limit, tooLong }: what is shown and not saved
    alreadyComplete: null,
    keptAsPartial: false,

    // What the file really is, from its name and first bytes (client/file-check.js). Undefined: not
    // looked at yet.
    disguise: undefined,
  };
}

// What the lists call it: its name, once that is known.
export function nameOf(transfer) {
  return transfer.ledgerTransfer ? transfer.ledgerTransfer.title : transfer.id.slice(0, 8);
}

// It has no row, and no place in the list: an offer, or a file that has a row already.
export function hideInbound(transfer) {
  transfer.row.destroy();
  dropTransferLedgerEntry(transfer.ledgerEntry);
  transfer.row = SILENT_ROW;
  transfer.ledgerTransfer = null;
}

export function stopReading(transfer) {
  transfer.reader.cancel().catch(() => {});
}

export async function stopWriting(transfer) {
  try {
    if (transfer.writable) await transfer.writable.abort();
  } catch {
    // It had ended already.
  }
}

// The person here stops it.
export function cancelInbound(transfer) {
  transfer.cancelled = true;
  transfer.row.setStatus('Stopping');
  updateTransferLedgerTransfer(transfer.ledgerTransfer, {
    state: 'cancelling',
    detail: `Cancelling ${nameOf(transfer)}`,
  });
  abortOnce(transfer);
  stopWriting(transfer);
  stopReading(transfer);
}

export function throwIfCancelled(transfer) {
  if (transfer.cancelled) throw new Error('cancelled');
}

export function abortOnce(transfer) {
  if (transfer.abortSent) return;
  transfer.abortSent = true;
  sendPeerAbort(transfer.link, transfer.session.transferId);
  addActivity('warn', `Told the other device to stop sending ${nameOf(transfer)}`);
}

// At most one receipt per transfer: the receipt has a single nonce under the transfer's key, so a
// second one with different content would use it again.
export async function sendReceiptOnce(transfer, details) {
  if (transfer.receiptSent) return;
  transfer.receiptSent = true;
  await sendReceipt(transfer.link, transfer.session.transferId, { aesKey: transfer.aesKey, ...details });
}
