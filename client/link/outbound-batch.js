/**
 * Sends a batch of files: a few at a time, and the others wait for their turn.
 */

import { createFileId } from '../resume.js';
import { page } from '../app/state.js';
import {
  getOutboundEntryDisplayName, getOutboundBatchRoot, buildOutboundBatchTitle,
} from '../app/format.js';
import { setStatus } from '../app/activity.js';
import {
  createTransferLedgerEntry, createTransferLedgerTransfer, updateTransferLedgerTransfer,
} from '../app/transfer-log.js';
import { outboundTally, scheduleOverallRender } from '../app/progress.js';
import { inferOutboundSource } from '../app/chosen-files.js';
import { MAX_CONCURRENT_OUTBOUND } from '../app/sending.js';
import { linkKeying } from './keys.js';
import { startOutboundTransfer } from './outbound.js';
import { registerOutboundResumable } from './resuming.js';

// Resolves with a token once a slot is free, or with null if the connection the file
// was queued for has gone in the meantime.
export function acquireOutboundSlot(link) {
  if (!link.transportOpen) return Promise.resolve(null);
  const epoch = link.outboundQueueEpoch;
  if (link.outboundRunning < MAX_CONCURRENT_OUTBOUND) {
    link.outboundRunning += 1;
    return Promise.resolve(epoch);
  }
  return new Promise((resolve) => {
    link.outboundWaiters.push(() => resolve(epoch === link.outboundQueueEpoch ? epoch : null));
  });
}

export function releaseOutboundSlot(link, token) {
  // A slot from an earlier connection is no longer counted.
  if (token === null || token !== link.outboundQueueEpoch) return;
  const next = link.outboundWaiters.shift();
  if (next) next();
  else link.outboundRunning = Math.max(0, link.outboundRunning - 1);
}

// The peer link is gone: nothing that was waiting may be sent to whoever connects next.
export function resetOutboundQueue(link) {
  link.outboundQueueEpoch += 1;
  link.outboundRunning = 0;
  const waiting = link.outboundWaiters.splice(0);
  for (const wake of waiting) wake();
}

// Sends a batch: a few files at a time, each with its own row, all in one run.
export async function launchOutboundBatch(link, files, { weight, peerToken }) {
  setStatus(files.length === 1 ? 'Sending 1 file' : `Sending ${files.length} files`);

  const keying = linkKeying(link);
  const source = inferOutboundSource(files);
  const totalBytes = files.reduce((sum, current) => {
    const file = current && current.file ? current.file : null;
    return sum + Math.max(0, Number(file && file.size) || 0);
  }, 0);
  const batchRoot = source === 'folder' ? getOutboundBatchRoot(files) : '';
  // A new run, unless the previous one is still going: then these files join it.
  if (outboundTally.snapshot().open === 0) outboundTally.reset(createFileId());
  const ledgerEntry = createTransferLedgerEntry({
    direction: 'out',
    source,
    count: files.length,
    totalBytes,
    title: buildOutboundBatchTitle(files, source),
    detail: source === 'folder'
      ? (batchRoot ? `Sending the folder ${batchRoot}` : 'Sending a folder')
      : (files.length === 1 ? 'Sending 1 file' : `Sending ${files.length} files`),
  });

  // Start transfers on a new task so the click handler returns immediately,
  // even when many files are queued.
  const tasks = files.map((entry, i) => new Promise((resolve) => {
    const displayName = getOutboundEntryDisplayName(entry);
    const transfer = createTransferLedgerTransfer(ledgerEntry, {
      title: displayName,
      totalBytes: Number(entry && entry.file && entry.file.size) || 0,
      state: 'queued',
    });
    outboundTally.join(transfer);
    setTimeout(async () => {
      const slot = await acquireOutboundSlot(link);
      if (slot === null && link.linkRecoveryActive && page.activeRoomId) {
        // Queued or about to start when the link dropped: it starts once the connection is back.
        registerOutboundResumable(link, {
          fileId: createFileId(),
          entry,
          totalBytes: Number(entry && entry.file && entry.file.size) || 0,
          weight,
          ledgerTransfer: transfer,
          offset: 0,
          peerToken,
        });
        resolve(false);
        return;
      }
      if (slot === null) {
        updateTransferLedgerTransfer(transfer, {
          state: 'cancelled',
          detail: `Not sent: the connection ended before ${displayName} was started`,
        });
        resolve(false);
        return;
      }
      try {
        resolve(await startOutboundTransfer(link, entry, {
          weight,
          keying,
          markE2E: i === 0,
          ledgerTransfer: transfer,
        }));
      } catch {
        resolve(false);
      } finally {
        releaseOutboundSlot(link, slot);
      }
    }, 0);
  }));
  scheduleOverallRender({ now: true });
  const results = await Promise.all(tasks);

  const ok = results.filter(Boolean).length;
  const fail = results.length - ok;
  if (fail > 0 && (link.linkRecoveryActive || link.outboundResumables.size > 0)) {
    setStatus('Connection lost. Paused transfers continue once the other device is back.');
    return;
  }
  setStatus(fail === 0 ? 'Sent' : `${ok} sent, ${fail} not sent`);
}
