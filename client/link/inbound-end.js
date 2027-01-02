/**
 * How a transfer ends here: as a file that is kept, handed over or only checked, as something shown, or
 * without having been taken. And what its sender is told of it.
 */

import { readOffer } from '../offer.js';
import { checkReceivedFile } from '../file-check.js';
import { DownloadBudgetExceededError } from '../download-sink.js';
import { downloadBudget, page } from '../app/state.js';
import { E2E_STATE } from '../app/test-state.js';
import { formatBytes, sanitizeFileName, getTransferPathBasename } from '../app/format.js';
import { addActivity } from '../app/activity.js';
import { updateTransferLedgerTransfer } from '../app/transfer-log.js';
import { showNotice } from '../app/guide.js';
import {
  buildReceiveDestinationPath, removeUnfinishedReceiveFile, offerHeldDownload, DOWNLOAD_STARTED_TEXT,
} from '../app/receiving.js';
import { holdForZip } from '../app/zip-batch.js';
import { warnDisguised } from '../app/arrivals.js';
import { VIEW_LEDGER_TITLES, readShown, offerSeenOnce } from '../app/seen-once.js';
import { NotAcceptedError, ResumeRefusedError, isLinkLossError } from '../app/offers.js';
import { showReceivedMessage } from '../app/messages.js';
import { canPreview } from './frames.js';
import { fingerprintOwn } from './fingerprint-exchange.js';
import { keepInboundPartial, rememberCompletedFile } from './resuming.js';
import { peerSupportsOffers, receiveOffer } from './offering.js';
import {
  abortOnce, hideInbound, nameOf, sendReceiptOnce, stopReading, stopWriting,
} from './inbound-state.js';

/* ---------- All of it has come, or the person stopped it ---------- */

export async function finishInbound(transfer) {
  const { bytes, expectedBytes } = transfer;
  // The sender said how long the file is. Anything else is not the file: keep nothing.
  if (!transfer.cancelled && expectedBytes !== null && bytes !== expectedBytes) {
    throw new Error(`Incomplete transfer: received ${bytes} of ${expectedBytes} bytes`);
  }
  if (transfer.writable && !transfer.cancelled) {
    await transfer.writable.close();
    transfer.writable = null;
    transfer.createdTarget = null;
  }

  if (transfer.cancelled) await endStopped(transfer);
  else if (transfer.alreadyComplete) confirmAgain(transfer);
  else if (transfer.kind === 'offer') await endOffer(transfer);
  else if (transfer.kind === 'view') await endSeenOnce(transfer);
  else if (transfer.kind === 'text') await endMessage(transfer);
  else endFile(transfer);
}

async function endStopped(transfer) {
  const { row } = transfer;
  await dropUnfinished(transfer);
  row.setStatus('Stopped');
  row.setProgress(-1);
  row.setSpeed('');
  row.setOutcome('Stopped before the file was complete. Nothing partial was kept.', { warn: true });
  addActivity('warn', `Stopped: ${nameOf(transfer)}`);
  updateTransferLedgerTransfer(transfer.ledgerTransfer, {
    bytes: transfer.baseOffset + transfer.bytes,
    state: 'cancelled',
    detail: `Cancelled ${nameOf(transfer)}`,
  });
}

function confirmAgain(transfer) {
  const { sink } = transfer.alreadyComplete;
  sendReceiptOnce(transfer, { status: 'ok', sink, bytes: transfer.bytes }).catch(() => {});
  addActivity('receipt', 'Confirmed again a file that was already complete');
}

async function endOffer(transfer) {
  const bytes = await wholeOnPage(transfer).arrayBuffer();
  receiveOffer(transfer.link, transfer.offerId, readOffer(new Uint8Array(bytes)), transfer.id, (details) => sendReceiptOnce(transfer, details));
}

async function endSeenOnce(transfer) {
  const { row, seenOnceReserved } = transfer;
  // Only what this page can show is shown, whatever it was called: the bytes decide.
  const shown = await readShown(wholeOnPage(transfer), transfer.viewHint);
  if (!shown) throw new Error('Not something that can be shown');
  // What was set aside for it is given back once it has been seen (app/seen-once.js).
  transfer.seenOnceReserved = 0;
  offerSeenOnce(row, { ...shown, bytes: seenOnceReserved });
  row.setProgress(100);
  const title = VIEW_LEDGER_TITLES[shown.kind];
  settleShown(transfer, title, `Received: ${title} (${formatBytes(transfer.bytes)})`);
}

async function endMessage(transfer) {
  const { row, textOnce } = transfer;
  const text = await wholeOnPage(transfer).text();
  if (textOnce) offerSeenOnce(row, { kind: 'message', text, bytes: 0 });
  else showReceivedMessage(row, text);
  settleShown(transfer, textOnce ? 'Message to read once' : 'Message shown', `Received a message (${formatBytes(transfer.bytes)})`);
  if (E2E_STATE && !textOnce) E2E_STATE.receivedMessages = [...(E2E_STATE.receivedMessages || []), text];
}

// What came to be shown and not saved, in one piece.
function wholeOnPage(transfer) {
  const whole = new Blob(transfer.inline.parts);
  transfer.inline = null;
  return whole;
}

function settleShown(transfer, detail, activity) {
  const { row, ledgerTransfer, bytes } = transfer;
  row.setSpeed('');
  updateTransferLedgerTransfer(ledgerTransfer, { bytes, state: 'received-text', detail });
  addActivity('transfer', activity);
  page.sessionFinishedTransfers += 1;
  sendReceiptOnce(transfer, { status: 'ok', sink: 'shown', bytes }).catch(() => {});
}

// What became of a file, by where it went: for the list, for its sender, and for the warning when it is
// not what its name says.
const FILE_ENDS = Object.freeze({
  folder: { state: 'received-saved', sink: 'saved', disguised: 'saved' },
  download: { state: 'received-download', sink: 'download', disguised: 'held' },
  discard: { state: 'received-discarded', sink: 'discarded', disguised: 'discarded' },
});

function endFile(transfer) {
  const { link, row, bytes, totalExpected, resumeFields, savedAs, sinkMode } = transfer;
  const { state, sink, disguised } = FILE_ENDS[sinkMode];
  // An empty file, or one that was continued: its name says what it can.
  if (transfer.disguise === undefined) transfer.disguise = checkReceivedFile(transfer.fileName);

  const outcome = sinkMode === 'download' ? handOver(transfer) : showKept(transfer);
  const whole = transfer.baseOffset + bytes;
  updateTransferLedgerTransfer(transfer.ledgerTransfer, { bytes: whole, state, detail: outcome });
  if (transfer.disguise) warnDisguised(row, transfer.disguise, disguised);
  addActivity('transfer', `Received: ${savedAs} (${formatBytes(whole)}) · ${outcome}`);
  if (totalExpected > 0) row.setProgress(100);
  row.setSpeed('');
  page.sessionFinishedTransfers += 1;
  // The same file, continued after this confirmation was lost, is confirmed again and not saved twice.
  if (resumeFields) rememberCompletedFile(link, resumeFields.fileId, totalExpected, sink);
  // The receipt counts the bytes of this transfer: that is what the sender checks.
  sendReceiptOnce(transfer, { status: 'ok', sink, bytes }).catch(() => {});
  if (!E2E_STATE) return;
  E2E_STATE.recvDoneCount = (E2E_STATE.recvDoneCount || 0) + 1;
  E2E_STATE.recvDone = true;
  E2E_STATE.lastInboundOutcome = outcome;
}

// A file held in memory goes to the browser, or into one zip with the others of its run.
function handOver(transfer) {
  const { link, row, bytes, metaType, resumeFields, savedAs, disguise } = transfer;
  const held = transfer.memorySink.finish(metaType);
  transfer.memorySink = null;
  const name = sanitizeFileName(getTransferPathBasename(savedAs) || savedAs) || transfer.saveName;
  if (resumeFields) fingerprintOwn(link, resumeFields.fileId, held.blob);
  // One that is not what its name says is never zipped: it waits for "Save anyway" on its own row.
  if (!disguise && holdForZip(transfer.run, { path: savedAs, name, held, row })) {
    if (canPreview(metaType, bytes)) row.setThumbnail(held.blob);
    return 'Goes into one zip';
  }
  const offered = offerHeldDownload(row, held, name, { hold: !!disguise });
  if (!offered) throw new Error('Could not hand the file to the browser');
  if (canPreview(metaType, bytes)) row.setThumbnail(offered.url);
  // Received in full; whether the browser has saved it is for the line below to say.
  row.setStatus('Received');
  row.setOutcome(DOWNLOAD_STARTED_TEXT, { ok: true });
  return disguise ? 'Held back: its name says something else' : 'Downloaded';
}

// A file in its folder, or one that was only checked.
function showKept(transfer) {
  const { link, row, bytes, metaType, resumeFields, savedFileHandle, savedAs } = transfer;
  if (transfer.sinkMode === 'discard') {
    row.setStatus('Checked · test mode');
    row.setOutcome('Checked and not kept: this device receives in test mode.', { warn: true });
    return 'Checked, not kept';
  }
  row.setStatus('Saved');
  // What was written, read back: the fingerprint is of the file as kept.
  const pictured = canPreview(metaType, bytes);
  if (savedFileHandle && (resumeFields || pictured)) {
    savedFileHandle.getFile().then((saved) => {
      if (pictured) row.setThumbnail(saved);
      if (resumeFields) fingerprintOwn(link, resumeFields.fileId, saved);
    }).catch(() => {});
  }
  const where = `Saved to ${buildReceiveDestinationPath(savedAs)}`;
  row.setOutcome(where, { ok: true, named: true });
  return where;
}

// Nothing partial is kept.
async function dropUnfinished(transfer) {
  dropFromMemory(transfer);
  await stopWriting(transfer);
  transfer.writable = null;
  await removeUnfinishedReceiveFile(transfer.createdTarget);
  transfer.createdTarget = null;
}

function dropFromMemory(transfer) {
  if (transfer.memorySink) transfer.memorySink.abort();
  transfer.memorySink = null;
}

/* ---------- It was not taken ---------- */

export async function failInbound(transfer, err) {
  const why = err && err.message ? err.message : 'receive failed';
  if (transfer.kind === 'offer') {
    failOffer(transfer, err, why);
    return;
  }
  transfer.row.reveal();
  if (isCutOff(transfer, err) && keepForLater(transfer)) return;

  const { row } = transfer;
  dropFromMemory(transfer);
  row.setProgress(-1);
  row.setSpeed('');
  const reason = sayWhyNot(transfer, err);
  // Tell the sender why. The receipt has to be queued before the abort below (frames are sent in order),
  // or the sender would stop tracking this transfer before the explanation arrives.
  if (reason) await sendReceiptOnce(transfer, { status: 'abort', reason }).catch(() => {});
  await dropUnfinished(transfer);
  stopReading(transfer);

  const { cancelled } = transfer;
  const name = nameOf(transfer);
  if (!cancelled) abortOnce(transfer);
  updateTransferLedgerTransfer(transfer.ledgerTransfer, {
    bytes: transfer.baseOffset + transfer.bytes,
    state: cancelled ? 'cancelled' : 'aborted',
    detail: cancelled ? `Cancelled ${name}` : `Not received: ${name}`,
  });
  addActivity('warn', cancelled ? `Stopped: ${name}` : `Not received: ${name} (${why})`);
  if (!E2E_STATE || cancelled) return;
  E2E_STATE.recvAbortCount = (E2E_STATE.recvAbortCount || 0) + 1;
  E2E_STATE.lastInboundOutcome = 'inbound aborted';
  if (reason === 'cannot_resume') E2E_STATE.resumeRefusedCount = (E2E_STATE.resumeRefusedCount || 0) + 1;
  else if (reason === 'not_accepted') E2E_STATE.notAcceptedCount = (E2E_STATE.notAcceptedCount || 0) + 1;
  else E2E_STATE.error = why;
}

// An offer that cannot be read is refused whole, and leaves no row.
function failOffer(transfer, err, why) {
  hideInbound(transfer);
  stopReading(transfer);
  if (!isLinkLossError(err)) {
    abortOnce(transfer);
    if (E2E_STATE) E2E_STATE.offersRefused = (E2E_STATE.offersRefused || 0) + 1;
  }
  addActivity('warn', `Could not read what the other device offered (${why})`);
}

// By the connection, and not stopped by anybody.
function isCutOff(transfer, err) {
  return !transfer.cancelled && isLinkLossError(err)
    && page.sessionEpoch === transfer.sessionEpoch && !!page.activeRoomId;
}

// Says whether what was cut off needs nothing more: once the devices are connected again, its sender goes
// on with it or starts it again.
function keepForLater(transfer) {
  const { row, writable, memorySink, createdTarget, resumeFields } = transfer;
  const begun = transfer.targetReady || writable || memorySink || createdTarget;
  if (transfer.alreadyComplete || !begun) {
    if (!transfer.alreadyComplete) hideInbound(transfer);
    addActivity('transfer', 'Cut off before it started; it begins again with the connection');
    return true;
  }
  if (!transfer.targetReady || !resumeFields) return false;

  // The file stays open in this tab, so that it can be continued.
  keepInboundPartial(transfer.link, {
    fileId: resumeFields.fileId,
    totalBytes: transfer.totalExpected,
    writtenBytes: transfer.baseOffset + transfer.bytes,
    sinkMode: transfer.sinkMode,
    savedAs: transfer.savedAs,
    metaType: transfer.metaType,
    writable,
    memorySink,
    createdTarget,
    row,
    ledgerTransfer: transfer.ledgerTransfer,
    expiryTimer: null,
    discarded: false,
  });
  Object.assign(transfer, { writable: null, memorySink: null, createdTarget: null, keptAsPartial: true });
  return true;
}

// Why it was not taken, on its row and where it needs more words in a notice. Gives back what the sender
// is told, where it can do something about it.
function sayWhyNot(transfer, err) {
  const { row, cancelled } = transfer;
  if (err instanceof DownloadBudgetExceededError) {
    sayTooLarge(row);
    return 'too_large';
  }
  if (err instanceof ResumeRefusedError) {
    row.setStatus('Could not continue');
    row.setOutcome('The other device tried to continue a file this device does not have the first part of. Ask them to send it again.', { warn: true });
    return 'cannot_resume';
  }
  if (err instanceof NotAcceptedError) {
    sayNotAccepted(transfer);
    return 'not_accepted';
  }
  row.setStatus(cancelled ? 'Stopped' : 'Failed');
  row.setOutcome(
    cancelled ? 'Stopped before the file was complete.' : 'The transfer failed before the file was complete.',
    { warn: true }
  );
  return '';
}

function sayTooLarge(row) {
  const limitText = formatBytes(downloadBudget.limitBytes);
  row.setStatus('Too large for download mode');
  row.setOutcome(
    `Download mode can hold ${limitText} at a time in this tab’s memory, and this file does not fit. Choose “Save to a folder” (Chrome or Edge on a computer), or remove finished downloads, then ask for the file again.`,
    { warn: true }
  );
  showNotice({
    tone: 'warn',
    title: 'That file is too large for download mode',
    text: `This browser can hold ${limitText} of incoming files in memory at a time. Switch to “Save to a folder” to receive larger files, then ask the other device to send it again.`,
  });
}

function sayNotAccepted({ link, row, fileOfferId }) {
  row.setStatus('Refused · not accepted');
  row.setOutcome(
    page.askEachBatch
      ? 'Not part of a batch you accepted, so it was not taken. Nothing was kept.'
      : 'Not taken: choose where incoming files go in the Receive box first. Nothing was kept.',
    { warn: true }
  );
  // An older Atonashi cannot offer its files first.
  if (!page.askEachBatch || fileOfferId || peerSupportsOffers(link) || link.legacyRefusalNoticeShown) return;
  link.legacyRefusalNoticeShown = true;
  showNotice({
    tone: 'warn',
    title: 'The other device runs an older Atonashi',
    text: 'It cannot show you its files before sending them, so they were not taken. Ask them to reload the page, or untick “Ask me before each batch of files” to take their files without being asked.',
  });
}
