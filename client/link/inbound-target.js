/**
 * Where a transfer goes: into the chosen folder, into memory for a download, nowhere in test mode, or
 * onto the page where it is shown and not saved. And where it begins, when it is the rest of a file that
 * was cut off.
 */

import { planInboundResume } from '../resume.js';
import { OFFER_MAX_BYTES } from '../offer.js';
import { DownloadBudgetExceededError, MemoryDownloadSink } from '../download-sink.js';
import { downloadBudget, page } from '../app/state.js';
import { E2E_STATE } from '../app/test-state.js';
import { formatBytes } from '../app/format.js';
import { addActivity } from '../app/activity.js';
import { updateTransferLedgerTransfer } from '../app/transfer-log.js';
import { joinInboundRun } from '../app/progress.js';
import {
  buildReceiveDestinationPath, RECEIVE_DOWNLOAD_TEXT, RECEIVE_TEST_TEXT,
  resolveReceiveWriteTargetExclusive,
} from '../app/receiving.js';
import { VIEW_LEDGER_TITLES } from '../app/seen-once.js';
import { ResumeRefusedError } from '../app/offers.js';
import { TEXT_MAX_BYTES } from './frames.js';
import { watchFingerprint } from './fingerprint-exchange.js';
import {
  takeInboundPartial, discardInboundPartial, getCompletedFile, claimInboundAttempt,
} from './resuming.js';
import { cancelInbound, hideInbound, throwIfCancelled } from './inbound-state.js';

export async function settleTarget(transfer) {
  const plan = transfer.resumeFields ? await planFile(transfer) : { action: 'fresh' };
  if (plan.action === 'refuse') throw new ResumeRefusedError();
  if (plan.action === 'already') takeAgain(transfer);
  else if (plan.action === 'resume') await continueFile(transfer, plan.offset);
  else await beginAnew(transfer);
  transfer.targetReady = true;
}

// The rest of a file that was cut off, a file this device has already, or a new one (client/resume.js).
async function planFile(transfer) {
  const { link, resumeFields } = transfer;
  // An earlier attempt at this same file may still be finishing here. Let it, before deciding what this
  // transfer is: decided any sooner, a continuation would be refused, or saved as a second copy, while the
  // first attempt completes the file.
  transfer.attempt = await claimInboundAttempt(link, resumeFields.fileId);
  throwIfCancelled(transfer);
  if (!transfer.attempt) throw new ResumeRefusedError();

  const partial = link.inboundPartials.get(resumeFields.fileId) || null;
  const plan = planInboundResume(resumeFields, {
    partial,
    completed: getCompletedFile(link, resumeFields.fileId),
  });
  if (plan.dropPartial) await discardInboundPartial(link, partial, 'replaced');
  return plan;
}

// Completed here before the connection broke off, and the confirmation was lost with it. The bytes are
// taken without being kept, and confirmed again.
function takeAgain(transfer) {
  transfer.alreadyComplete = getCompletedFile(transfer.link, transfer.resumeFields.fileId);
  hideInbound(transfer);
  joinInboundRun(null, transfer.run);
}

// The rest of a file that was cut off, in the row and the place it had.
async function continueFile(transfer, offset) {
  const { link, resumeFields, totalExpected } = transfer;
  const partial = takeInboundPartial(link, resumeFields.fileId);
  hideInbound(transfer);
  const { row, ledgerTransfer, sinkMode, writable, memorySink, createdTarget, savedAs } = partial;
  Object.assign(transfer, { row, ledgerTransfer, sinkMode, writable, memorySink, createdTarget, savedAs });
  transfer.savedFileHandle = (createdTarget && createdTarget.fileHandle) || null;
  if (partial.metaType) transfer.metaType = partial.metaType;
  transfer.baseOffset = offset;
  joinInboundRun(ledgerTransfer, transfer.run, resumeFields.fileId);
  row.setCancel(() => cancelInbound(transfer), { label: 'Stop' });

  // The sender continues from the last point it knows was stored, which can be a little before what
  // arrived here: everything after it is written again.
  if (writable) await writable.seek(offset);
  if (memorySink) memorySink.truncate(offset);

  const pct = totalExpected > 0 ? Math.floor((offset / totalExpected) * 100) : 0;
  row.setStatus(`Continuing from ${pct}%`);
  row.setOutcome('Continuing after the connection came back.', {});
  updateTransferLedgerTransfer(ledgerTransfer, { state: 'receiving', detail: `Resumed at ${formatBytes(offset)}` });
  addActivity('transfer', `Continuing to receive ${savedAs}, from ${formatBytes(offset)}`);
  if (!E2E_STATE) return;
  E2E_STATE.resumedInboundCount = (E2E_STATE.resumedInboundCount || 0) + 1;
  E2E_STATE.lastResumeOffset = offset;
  E2E_STATE.recvBytes = 0;
}

async function beginAnew(transfer) {
  const { link, row, ledgerTransfer, kind, resumeFields, run } = transfer;
  joinInboundRun(ledgerTransfer, run, resumeFields ? resumeFields.fileId : '');
  if (resumeFields) watchFingerprint(link, resumeFields.fileId, row);
  // Whatever this device chose for files: nothing of these is saved.
  if (kind !== 'file') {
    beginOnPage(transfer);
    return;
  }
  transfer.savedAs = transfer.saveRelativePath || transfer.saveName;
  addActivity('transfer', `Receiving: ${transfer.savedAs}`);
  if (page.receiveDirHandle && typeof page.receiveDirHandle.getFileHandle === 'function') await beginInFolder(transfer);
  else if (page.receiveSinkMode === 'download') beginInMemory(transfer);
  else beginInTestMode(transfer);
}

function beginOnPage(transfer) {
  const { row, ledgerTransfer, kind } = transfer;
  transfer.sinkMode = kind;
  transfer.inline = { parts: [], pending: 0, ...limitOnPage(transfer) };
  row.setStatus('Receiving');
  updateTransferLedgerTransfer(ledgerTransfer, {
    state: 'receiving',
    detail: kind === 'view' ? `Receiving: ${VIEW_LEDGER_TITLES[transfer.viewHint]}` : 'Receiving a message',
  });
}

// How much of it may come, and what is wrong when more does. What is to be seen once holds no more than
// it said it would: that is what was set aside.
function limitOnPage({ kind, seenOnceReserved }) {
  if (kind === 'text') return { limit: TEXT_MAX_BYTES, tooLong: 'Message too long' };
  if (kind === 'view') return { limit: seenOnceReserved, tooLong: 'Too large to see once' };
  return { limit: OFFER_MAX_BYTES, tooLong: 'Offer unreadable' };
}

async function beginInFolder(transfer) {
  const { row, ledgerTransfer } = transfer;
  const target = await resolveReceiveWriteTargetExclusive(page.receiveDirHandle, transfer.id, {
    relativePath: transfer.saveRelativePath,
    fallbackName: transfer.saveName,
  });
  const savedAs = target.savedRelativePath || target.fileName;
  Object.assign(transfer, { createdTarget: target, savedFileHandle: target.fileHandle, savedAs });
  transfer.writable = await target.fileHandle.createWritable();
  transfer.sinkMode = 'folder';
  row.setTitle(savedAs);
  row.setStatus('Receiving');
  row.setOutcome(`Saving to ${buildReceiveDestinationPath(savedAs)}`, { ok: true, named: true });
  updateTransferLedgerTransfer(ledgerTransfer, {
    title: savedAs,
    state: 'receiving',
    detail: `Saving into ${buildReceiveDestinationPath(savedAs)}`,
  });
}

// Collected in memory, as much as its budget allows, and then handed to the browser as a file.
function beginInMemory(transfer) {
  const { row, ledgerTransfer, expectedBytes, savedAs } = transfer;
  transfer.sinkMode = 'download';
  if (expectedBytes > 0 && !downloadBudget.canHold(expectedBytes)) {
    throw new DownloadBudgetExceededError(downloadBudget.limitBytes);
  }
  transfer.memorySink = new MemoryDownloadSink(downloadBudget);
  row.setTitle(savedAs);
  row.setStatus('Receiving');
  row.setOutcome(RECEIVE_DOWNLOAD_TEXT, {});
  updateTransferLedgerTransfer(ledgerTransfer, {
    title: savedAs,
    state: 'receiving',
    detail: `Receiving ${savedAs} for download`,
  });
}

function beginInTestMode(transfer) {
  const { row, ledgerTransfer, savedAs } = transfer;
  row.setTitle(savedAs);
  row.setStatus('Receiving · test mode');
  row.setOutcome(RECEIVE_TEST_TEXT, { warn: true });
  updateTransferLedgerTransfer(ledgerTransfer, {
    title: savedAs,
    state: 'receiving',
    detail: `Discarding ${savedAs} after verification`,
  });
}
