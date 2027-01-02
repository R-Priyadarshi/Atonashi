/**
 * Sends a file, and keeps the others waiting for their turn.
 */

import { AtonashiSender } from '../sender.js';
import { createFileId } from '../resume.js';
import { RateMeter } from '../tally.js';
import { IS_E2E } from '../app/address.js';
import { page } from '../app/state.js';
import { E2E_STATE } from '../app/test-state.js';
import {
  formatBytes, sanitizeRelativeTransferPath, getOutboundEntryDisplayName, getOutboundBatchRoot,
  buildOutboundBatchTitle, hexId,
} from '../app/format.js';
import { addActivity, setStatus } from '../app/activity.js';
import {
  createTransferLedgerEntry, createTransferLedgerTransfer, updateTransferLedgerTransfer,
} from '../app/transfer-log.js';
import {
  sendPace, outboundTally, syncTransferWakeLock, scheduleOverallRender,
} from '../app/progress.js';
import { renderStateStrip } from '../app/dashboard.js';
import { addTransferRow } from '../app/transfer-row.js';
import { inferOutboundSource } from '../app/chosen-files.js';
import {
  describeReceiverRefusal, LINK_LOST_TEXT, MAX_CONCURRENT_OUTBOUND,
} from '../app/sending.js';
import { VIEW_LIMITS } from '../app/seen-once.js';
import { relayPace } from '../app/live-line.js';
import { receiptWaitMs, canPreview } from './frames.js';
import { linkKeying, deriveOutboundKey } from './keys.js';
import { watchFingerprint, fingerprintOwn } from './fingerprint-exchange.js';
import {
  STOPPED_THERE, peerConfirmsAll, outboundWindow, showUnconfirmed, dropOutbound,
} from './receipts.js';
import { holdText } from './app-frames.js';
import { registerOutboundResumable } from './resuming.js';

export async function startOutboundTransfer(link, entry, { weight, keying, markE2E = false, ledgerTransfer = null, resume = null, text = null, view = false, once = false } = {}) {
  const file = entry && entry.file ? entry.file : entry;
  if (!file) return false;
  // A message, or a photo to see once (or a video, a recording or
  // a text, `view` saying which): shown on the other device, never kept there, and never
  // continued after a drop.
  const inline = text !== null || !!view;
  const seenOnce = view ? (VIEW_LIMITS[view] ? view : 'photo') : (text !== null && once ? 'message' : '');

  const relativePath = sanitizeRelativeTransferPath(entry && entry.relativePath);
  const displayName = getOutboundEntryDisplayName(entry && entry.file ? entry : { file });
  const totalBytes = Number(file.size) || 0;

  // A resumed transfer is the same file (same id, same row) continuing from
  // the point the receiver confirmed. `sentBytes` below counts this transfer only; the
  // row shows the whole file.
  const fileId = resume && resume.fileId ? resume.fileId : createFileId();
  const resumeFrom = resume
    ? Math.max(0, Math.min(totalBytes, Math.floor(Number(resume.offset) || 0)))
    : 0;
  const startSessionEpoch = page.sessionEpoch;
  // The device this file is for: the one connected when it was sent.
  const peerToken = resume ? resume.peerToken : link.peerSessionToken;
  let paused = false;

  const row = resume && resume.row ? resume.row : addTransferRow({
    direction: 'out',
    title: seenOnce === 'message' ? 'Message to read once' : displayName,
    device: link,
    ours: text !== null,
  });
  // What is sent to be seen once is not shown here either.
  if (text !== null && !once) row.setMessage(text);
  // Things to see once go one after another, and the connection may be lost under the first.
  if (!link.transportOpen) {
    row.setStatus('Not sent');
    row.setOutcome(LINK_LOST_TEXT, { warn: true });
    if (ledgerTransfer) updateTransferLedgerTransfer(ledgerTransfer, { state: 'cancelled', detail: LINK_LOST_TEXT });
    return false;
  }

  page.liveTransferCount += 1;
  link.ownLiveTransfers += 1;
  syncTransferWakeLock();
  // The title says "Transferring…" from here on, as it does when a file comes in.
  renderStateStrip();
  addActivity('transfer', resume
    ? `Continuing to send ${displayName}, from ${formatBytes(resumeFrom)} of ${formatBytes(totalBytes)}`
    : `Sending: ${displayName} (${formatBytes(file.size || 0)})`);
  if (resume && E2E_STATE) {
    E2E_STATE.resumedOutboundCount = (E2E_STATE.resumedOutboundCount || 0) + 1;
    E2E_STATE.lastOutboundResumeOffset = resumeFrom;
  }
  if (ledgerTransfer) {
    updateTransferLedgerTransfer(ledgerTransfer, {
      title: displayName,
      totalBytes: totalBytes || 0,
      state: 'sending',
      detail: `Sending ${displayName}`,
    });
  }
  let sentBytes = 0;
  let shownPct = totalBytes > 0 ? Math.floor((resumeFrom / totalBytes) * 100) : 0;
  let lastPct = null;
  const speedMeter = new RateMeter();
  let lastSpeedTs = 0;
  let cancelled = false;
  let arrived = false;

  if (!inline && !resume && canPreview(file.type, totalBytes)) row.setThumbnail(file);
  if (!inline) watchFingerprint(link, fileId, row);

  // Reading a file runs ahead of a slow connection by megabytes. So the row, its speed and the
  // list in Advanced count what the other device confirms, where it confirms all it has as it
  // goes, and elsewhere what was read.
  const confirms = peerConfirmsAll(link);
  const showMoved = (moved) => {
    row.setBytes(resumeFrom + moved);
    if (ledgerTransfer) updateTransferLedgerTransfer(ledgerTransfer, { bytes: resumeFrom + moved });

    const held = !inline && holdText(link);
    const now = performance.now();
    if (!held && now - lastSpeedTs >= 250) {
      lastSpeedTs = now;
      speedMeter.sample(now, moved);
      const bps = speedMeter.rate();
      if (bps > 0) row.setSpeed(`${formatBytes(bps)}/s`);
    }

    if (cancelled || totalBytes < 1) return;
    shownPct = Math.min(100, Math.floor(((resumeFrom + moved) / totalBytes) * 100));
    // A message goes in one piece, so its row has no bar, here or on the other device.
    if (text === null) row.setProgress(shownPct);
    if (shownPct === lastPct) return;
    lastPct = shownPct;
    row.setStatus(`${held || (resume ? 'Continuing' : 'Sending')} · ${shownPct}%`);
  };

  const srcReader = (resumeFrom > 0 ? file.slice(resumeFrom) : file).stream().getReader();
  const stream = new ReadableStream({
    async pull(controller) {
      let readResult;
      try {
        readResult = await srcReader.read();
      } catch (err) {
        try { controller.error(err); } catch {}
        try { srcReader.releaseLock(); } catch {}
        return;
      }

      const { done, value } = readResult;
      if (done) {
        controller.close();
        try { srcReader.releaseLock(); } catch {}
        return;
      }

      const u8 = value instanceof Uint8Array ? value : new Uint8Array(value);
      sentBytes += u8.byteLength;
      if (markE2E && E2E_STATE) E2E_STATE.sentBytes = sentBytes;
      if (IS_E2E && E2E_STATE) E2E_STATE.sentTotalBytes += u8.byteLength;
      if (!confirms) showMoved(sentBytes);

      controller.enqueue(u8);
    },

    cancel() {
      try {
        const p = srcReader.cancel();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {}
      try { srcReader.releaseLock(); } catch {}
    },
  });

  // What the receiver needs to show how far the whole run has got (client/tally.js).
  const runNow = ledgerTransfer && outboundTally.has(ledgerTransfer) ? outboundTally.snapshot() : null;

  // Holds this transfer's key so the receipt can be opened with it later.
  const keyHolder = { key: null };
  const localSender = new AtonashiSender(link.transport, {
    weight,
    ...(keying ? {
      deriveKey: async (id) => {
        keyHolder.key = await deriveOutboundKey(link, keying, id);
        return keyHolder.key;
      },
    } : null),
    ...outboundWindow(link, inline),
    // A message or a photo to see once is too small to hold back. Through
    // the relay, a file leaves a call or a screen its room.
    ...(inline ? null : { paused: !!holdText(link), pace: { delay: (bytes) => Math.max(sendPace.delay(bytes), relayPace(link.transport)?.delay(bytes) ?? 0), get piece() { return relayPace(link.transport)?.piece; } } }),
    meta: {
      // A photo to see once goes without its name: there is nothing to save it under.
      name: view ? null : (file.name || null),
      type: file.type || null,
      // Always stated, zero included: the receiver checks what it got against it. For a
      // resumed transfer it is what this transfer carries; `total` is the whole file.
      size: totalBytes - resumeFrom,
      path: relativePath || null,
      fid: fileId,
      ...(text !== null ? { kind: 'text', ...(once ? { once: true } : null) } : null),
      ...(view ? { kind: 'view', show: seenOnce } : null),
      // The offer the other device accepted this file under.
      ...(entry && entry.offerId ? { offer: entry.offerId } : null),
      ...(resume ? { off: resumeFrom, total: totalBytes } : null),
      ...(runNow && runNow.runId
        ? { run: runNow.runId, runFiles: runNow.joined, runBytes: runNow.grossBytes }
        : null),
    },
  });
  link.activeSenders.add(localSender);

  // Held on either device, the sender waits and the row says why.
  const showHold = () => {
    const by = holdText(link);
    localSender.setPaused(!!by);
    if (cancelled || arrived) return;
    row.setStatus(`${by || (resume ? 'Continuing' : 'Sending')} · ${shownPct}%`);
    if (by) row.setSpeed('');
  };

  row.setStatus(resume ? 'Continuing' : 'Sending');
  if (!inline && holdText(link)) showHold();
  row.setCancel(() => {
    cancelled = true;
    row.setStatus('Stopping');
    if (ledgerTransfer) {
      updateTransferLedgerTransfer(ledgerTransfer, {
        state: 'cancelling',
        detail: `Cancelling ${displayName}`,
      });
    }
    try { localSender.cancel('Transfer cancelled by sender'); } catch {}
  });

  const showWhole = (status) => {
    arrived = true;
    row.setBytes(totalBytes || sentBytes);
    if (totalBytes > 0 && text === null) row.setProgress(100);
    row.setSpeed('');
    row.setStatus(status);
    if (ledgerTransfer) updateTransferLedgerTransfer(ledgerTransfer, { bytes: totalBytes || sentBytes });
  };
  // Handed over is not arrived. A device that confirms all it has is waited for, and the row
  // counts on until then.
  const showHandedOver = () => {
    const tracked = link.outboundTransfers.get(transferKey);
    if (confirms && tracked && tracked.share.bytes > 0) return;
    showWhole(tracked ? 'Sent · waiting for the other device to confirm' : 'Sent');
  };

  // Start immediately so transferId is assigned synchronously.
  const startPromise = localSender.start(stream);
  const transferId = localSender.transferId;
  const transferKey = transferId ? hexId(transferId) : null;
  const clearOutboundTracking = () => {
    if (!transferKey) return;
    const tracked = link.outboundTransfers.get(transferKey);
    if (tracked && tracked.receiptTimer) {
      try { clearTimeout(tracked.receiptTimer); } catch {}
      tracked.receiptTimer = null;
    }
    dropOutbound(link, transferKey);
  };
  if (transferKey) {
    link.outboundTransfers.set(transferKey, {
      row,
      sender: localSender,
      receiptTimer: null,
      delivered: false,
      ledgerTransfer,
      // What a genuine receipt has to match.
      encrypted: !!keying,
      keyHolder,
      getSentBytes: () => sentBytes,
      // Enough to continue this file if the link drops before the receipt.
      // A message is not continued after a drop; it is short enough to send again.
      resumeInfo: !inline ? { fileId, entry, totalBytes, weight, resumeFrom, peerToken } : null,
      seenOnce,
      share: localSender.share,
      onConfirmed: !confirms ? null : (entry) => {
        showMoved(entry.share.confirmedBytes);
        if (!entry.sender) showHandedOver();
      },
      showHold: inline ? null : showHold,
    });
  }

  try {
    await startPromise;

    // The receiver refused or stopped this transfer while the last of it was going out.
    // The send finished all the same, but nothing was delivered: settle it below like
    // any other refusal instead of calling it sent.
    if (!cancelled && localSender.cancelReason) throw new Error(String(localSender.cancelReason));

    if (cancelled) {
      showWhole('Cancelled');
      addActivity('warn', `Stopped: ${displayName}`);
      if (ledgerTransfer) {
        updateTransferLedgerTransfer(ledgerTransfer, {
          state: 'cancelled',
          detail: `Cancelled ${displayName}`,
        });
      }
      if (E2E_STATE) E2E_STATE.lastOutboundOutcome = 'sender-cancelled';
      clearOutboundTracking();
      return false;
    }

    let awaitingReceipt = false;
    if (transferKey) {
      const entry = link.outboundTransfers.get(transferKey);
      if (entry) {
        // Release sender reference after successful send; keep row only until receipt or timeout.
        entry.sender = null;
        awaitingReceipt = true;

        const receiptTimeoutMs = receiptWaitMs();
        const expire = () => {
          const cur = link.outboundTransfers.get(transferKey);
          if (!cur) return;
          if (!cur.delivered) {
            // A pause on either device holds the receipt back too. So does, on a slow
            // connection, all that is still on its way ahead of it.
            const wait = holdText(link) ? receiptTimeoutMs : Math.max(link.holdEndedAt, link.confirmedAt) + receiptTimeoutMs - performance.now();
            if (wait > 0) {
              cur.receiptTimer = setTimeout(expire, wait);
              return;
            }
            showUnconfirmed(link, cur, transferKey);
          }
          dropOutbound(link, transferKey);
          renderStateStrip();
        };
        entry.receiptTimer = setTimeout(expire, receiptTimeoutMs);
      }
    }

    showHandedOver();
    if (ledgerTransfer) {
      updateTransferLedgerTransfer(ledgerTransfer, {
        state: awaitingReceipt ? 'awaiting-receipt' : 'sent',
        detail: awaitingReceipt
          ? `Waiting for the other device to confirm ${displayName}`
          : `Sent ${displayName}`,
      });
    }
    addActivity('transfer', awaitingReceipt
      ? `Sent: ${displayName}, waiting for the other device to confirm`
      : `Sent: ${displayName}`);
    if (IS_E2E && E2E_STATE) E2E_STATE.sentDoneCount = (E2E_STATE.sentDoneCount || 0) + 1;
    if (!inline) fingerprintOwn(link, fileId, file);
    return true;
  } catch (err) {
    const cancellationReason = String(localSender.cancelReason || '').trim();
    const receiverCancelled = cancellationReason === STOPPED_THERE;

    // Cut off by the link, not stopped by anybody. Keep what is needed to
    // continue from the point the receiver confirmed, while this session lasts.
    if (!cancelled && !cancellationReason && localSender.linkLost && !inline
      && page.sessionEpoch === startSessionEpoch && page.activeRoomId) {
      clearOutboundTracking();
      paused = true;
      registerOutboundResumable(link, {
        fileId,
        entry,
        totalBytes,
        weight,
        row,
        ledgerTransfer,
        offset: resumeFrom + localSender.share.confirmedBytes,
        peerToken,
      });
      return false;
    }

    if (cancelled || cancellationReason) {
      const state = receiverCancelled ? 'receiver-cancelled' : 'cancelled';
      const refusal = receiverCancelled ? describeReceiverRefusal(localSender.peerAbortReason) : null;
      const status = refusal ? refusal.status : 'Cancelled';
      row.setStatus(status);
      row.setProgress(-1);
      row.setSpeed('');
      if (refusal) row.setOutcome(refusal.outcome, { warn: true });
      addActivity('warn', refusal ? `The other device did not take ${displayName}` : `Stopped: ${displayName}`);
      if (ledgerTransfer) {
        updateTransferLedgerTransfer(ledgerTransfer, {
          bytes: totalBytes || sentBytes,
          state,
          detail: receiverCancelled
            ? `The other device did not take ${displayName}`
            : `Cancelled ${displayName}`,
        });
      }
      if (E2E_STATE) {
        E2E_STATE.lastOutboundOutcome = receiverCancelled
          ? 'receiver-cancelled'
          : 'sender-cancelled';
      }
      clearOutboundTracking();
      return false;
    }

    row.setStatus(localSender.linkLost ? 'Not sent' : 'Failed');
    row.setSpeed('');
    if (localSender.linkLost) row.setOutcome(LINK_LOST_TEXT, { warn: true });
    addActivity('warn', `Not sent: ${displayName} (${err && err.message ? err.message : 'send failed'})`);
    if (ledgerTransfer) {
      updateTransferLedgerTransfer(ledgerTransfer, {
        bytes: totalBytes || sentBytes,
        state: 'aborted',
        detail: `Not sent: ${displayName}`,
      });
    }
    if (IS_E2E && E2E_STATE) E2E_STATE.sentAbortCount = (E2E_STATE.sentAbortCount || 0) + 1;
    if (IS_E2E && E2E_STATE && !E2E_STATE.error) {
      const detail = err && err.message ? err.message : 'send failed';
      const name = displayName || 'unknown';
      E2E_STATE.error = `send failed (${name}): ${detail}`;
    }

    clearOutboundTracking();
    return false;
  } finally {
    link.activeSenders.delete(localSender);
    // A paused transfer keeps the Cancel button registerOutboundResumable() gave it.
    if (!paused) row.setCancel(null);
    page.liveTransferCount = Math.max(0, page.liveTransferCount - 1);
    link.ownLiveTransfers = Math.max(0, link.ownLiveTransfers - 1);
    renderStateStrip();
  }
}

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
          markE2E: IS_E2E && i === 0,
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
