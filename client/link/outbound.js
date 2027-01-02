/**
 * Sends a file to one other device, or a message, or something to be seen once: from its first byte read
 * here until the other device has all of it.
 */

import { AtonashiSender } from '../sender.js';
import { createFileId } from '../resume.js';
import { RateMeter } from '../tally.js';
import { page } from '../app/state.js';
import { E2E_STATE } from '../app/test-state.js';
import {
  formatBytes, sanitizeRelativeTransferPath, getOutboundEntryDisplayName, hexId,
} from '../app/format.js';
import { addActivity } from '../app/activity.js';
import { updateTransferLedgerTransfer } from '../app/transfer-log.js';
import { sendPace, outboundTally, syncTransferWakeLock } from '../app/progress.js';
import { renderStateStrip } from '../app/dashboard.js';
import { addTransferRow } from '../app/transfer-row.js';
import { describeReceiverRefusal, LINK_LOST_TEXT } from '../app/sending.js';
import { VIEW_LIMITS } from '../app/seen-once.js';
import { relayPace } from '../app/live-line.js';
import { receiptWaitMs, canPreview } from './frames.js';
import { deriveOutboundKey } from './keys.js';
import { watchFingerprint, fingerprintOwn } from './fingerprint-exchange.js';
import {
  STOPPED_THERE, peerConfirmsAll, outboundWindow, showUnconfirmed, dropOutbound,
} from './receipts.js';
import { holdText } from './app-frames.js';
import { registerOutboundResumable } from './resuming.js';

// Says whether all of it was handed over. `resume`: the rest of a file that was cut off. `text`: a message,
// which `once` makes one to be read once. `view`: what kind of thing to be seen once it is.
export async function startOutboundTransfer(link, entry, options) {
  const transfer = createOutbound(link, entry, options);
  const { row, text, inline, file } = transfer;
  // What is sent to be read once is not shown here either.
  if (text !== null && !transfer.seenOnce) row.setMessage(text);
  // Things to see once go one after another, and the connection may be lost under the first.
  if (!link.transportOpen) {
    row.setStatus('Not sent');
    row.setOutcome(LINK_LOST_TEXT, { warn: true });
    updateTransferLedgerTransfer(transfer.ledgerTransfer, { state: 'cancelled', detail: LINK_LOST_TEXT });
    return false;
  }

  page.liveTransferCount += 1;
  link.ownLiveTransfers += 1;
  syncTransferWakeLock();
  // The title says "Transferring…" from here on, as it does when a file comes in.
  renderStateStrip();
  announce(transfer);
  if (!inline && !transfer.resumed && canPreview(file.type, transfer.totalBytes)) row.setThumbnail(file);
  if (!inline) watchFingerprint(link, transfer.fileId, row);

  try {
    await handOver(transfer);
    const { cancelled, sender } = transfer;
    // The receiver refused or stopped it while the last of it was going out. All of it went, but nothing
    // was delivered: settled below like any other refusal, instead of being called sent.
    if (!cancelled && sender.cancelReason) throw new Error(String(sender.cancelReason));
    if (cancelled) endCancelledLate(transfer);
    else endHandedOver(transfer);
    return !cancelled;
  } catch (err) {
    endUnsent(transfer, err);
    return false;
  } finally {
    link.activeSenders.delete(transfer.sender);
    // A paused transfer keeps the Cancel button registerOutboundResumable() gave it.
    if (!transfer.paused) row.setCancel(null);
    page.liveTransferCount = Math.max(0, page.liveTransferCount - 1);
    link.ownLiveTransfers = Math.max(0, link.ownLiveTransfers - 1);
    renderStateStrip();
  }
}

function createOutbound(link, entry, {
  weight, keying, ledgerTransfer, resume = null, text = null, view = '', once = false, markE2E = false,
}) {
  const { file } = entry;
  const displayName = getOutboundEntryDisplayName(entry);
  const totalBytes = Number(file.size) || 0;
  const resumeFrom = resume ? Math.max(0, Math.min(totalBytes, Math.floor(Number(resume.offset) || 0))) : 0;
  let seenOnce = text !== null && once ? 'message' : '';
  if (view) seenOnce = VIEW_LIMITS[view] ? view : 'photo';

  return {
    link,
    entry,
    file,
    weight,
    keying,
    ledgerTransfer,
    displayName,
    totalBytes,
    // A message, or something to be seen once: shown on the other device, never kept there, and never
    // continued after the connection broke off.
    inline: text !== null || !!view,
    text,
    view,
    seenOnce,

    // The rest of a file is the same file, with the same id and the same row, from the point the other
    // device confirmed. What is sent is counted for this transfer only; the row shows the whole file.
    fileId: (resume && resume.fileId) || createFileId(),
    resumed: !!resume,
    resumeFrom,
    // The device this file is for: the one connected when it was sent.
    peerToken: resume ? resume.peerToken : link.peerSessionToken,
    sessionEpoch: page.sessionEpoch,

    row: (resume && resume.row) || addTransferRow({
      direction: 'out',
      title: seenOnce === 'message' ? 'Message to read once' : displayName,
      device: link,
      ours: text !== null,
    }),
    doing: resume ? 'Continuing' : 'Sending',
    percent: totalBytes > 0 ? Math.floor((resumeFrom / totalBytes) * 100) : 0,
    percentSaid: null,
    meter: new RateMeter(),
    speedShownAt: 0,

    sender: null,
    key: '', // what it is called on the connection
    keyHolder: { key: null }, // what it is encrypted with, so that its receipt can be opened later
    confirms: peerConfirmsAll(link),
    sentBytes: 0,
    cancelled: false, // by the person here
    arrived: false,
    paused: false,
    markE2E, // the one whose bytes the tests count
  };
}

function announce(transfer) {
  const { displayName, totalBytes, resumed, resumeFrom } = transfer;
  addActivity('transfer', resumed
    ? `Continuing to send ${displayName}, from ${formatBytes(resumeFrom)} of ${formatBytes(totalBytes)}`
    : `Sending: ${displayName} (${formatBytes(totalBytes)})`);
  updateTransferLedgerTransfer(transfer.ledgerTransfer, {
    title: displayName,
    totalBytes,
    state: 'sending',
    detail: `Sending ${displayName}`,
  });
  if (!resumed || !E2E_STATE) return;
  E2E_STATE.resumedOutboundCount = (E2E_STATE.resumedOutboundCount || 0) + 1;
  E2E_STATE.lastOutboundResumeOffset = resumeFrom;
}

/* ---------- Handing it over ---------- */

// Settles once all of it has been handed to the connection.
function handOver(transfer) {
  const { link, row, inline } = transfer;
  const sender = createSender(transfer);
  transfer.sender = sender;
  link.activeSenders.add(sender);
  row.setStatus(transfer.doing);
  if (!inline && holdText(link)) showHold(transfer);
  row.setCancel(() => cancelOutbound(transfer));
  const handedOver = sender.start(readOut(transfer));
  transfer.key = hexId(sender.transferId);
  follow(transfer);
  return handedOver;
}

function createSender(transfer) {
  const { link, keying, keyHolder, inline } = transfer;
  return new AtonashiSender(link.transport, {
    weight: transfer.weight,
    ...(keying && {
      deriveKey: async (id) => {
        keyHolder.key = await deriveOutboundKey(link, keying, id);
        return keyHolder.key;
      },
    }),
    ...outboundWindow(link, inline),
    // What is shown and not saved is too small to hold back.
    ...(!inline && { paused: !!holdText(link), pace: paceOf(link) }),
    meta: describeOutbound(transfer),
  });
}

// A file keeps to the speed limit, and through the relay it leaves a call or a screen its room.
function paceOf(link) {
  return {
    delay: (bytes) => Math.max(sendPace.delay(bytes), relayPace(link.transport)?.delay(bytes) ?? 0),
    get piece() { return relayPace(link.transport)?.piece; },
  };
}

// What the other device is told of it before its first byte.
function describeOutbound(transfer) {
  const { entry, file, text, view, seenOnce, totalBytes, resumed, resumeFrom, ledgerTransfer } = transfer;
  // To show there how far the whole run has got (client/tally.js).
  const run = outboundTally.has(ledgerTransfer) ? outboundTally.snapshot() : null;
  return {
    // Something to be seen once goes without its name: there is nothing to save it under.
    name: view ? null : (file.name || null),
    type: file.type || null,
    // Always stated, zero included: the receiver checks what it got against it. For the rest of a file it
    // is what this transfer carries; `total` is the whole file.
    size: totalBytes - resumeFrom,
    path: sanitizeRelativeTransferPath(entry.relativePath),
    fid: transfer.fileId,
    ...(text !== null && { kind: 'text', ...(seenOnce && { once: true }) }),
    ...(view && { kind: 'view', show: seenOnce }),
    // The offer the other device accepted this file under.
    ...(entry.offerId && { offer: entry.offerId }),
    ...(resumed && { off: resumeFrom, total: totalBytes }),
    ...(run && run.runId && { run: run.runId, runFiles: run.joined, runBytes: run.grossBytes }),
  };
}

// The file, counted as it is read.
function readOut(transfer) {
  const { file, resumeFrom } = transfer;
  const reader = (resumeFrom > 0 ? file.slice(resumeFrom) : file).stream().getReader();
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      transfer.sentBytes += value.byteLength;
      if (E2E_STATE) {
        if (transfer.markE2E) E2E_STATE.sentBytes = transfer.sentBytes;
        E2E_STATE.sentTotalBytes += value.byteLength;
      }
      if (!transfer.confirms) showMoved(transfer, transfer.sentBytes);
      controller.enqueue(value);
    },
    cancel() {
      reader.cancel().catch(() => {});
    },
  });
}

// For as long as the other device may still say something of it (receipts.js).
function follow(transfer) {
  const { link, row, ledgerTransfer, sender, inline } = transfer;
  const { fileId, entry, totalBytes, weight, resumeFrom, peerToken } = transfer;
  link.outboundTransfers.set(transfer.key, {
    row,
    sender,
    receiptTimer: null,
    delivered: false,
    ledgerTransfer,
    // What a genuine receipt has to match.
    encrypted: !!transfer.keying,
    keyHolder: transfer.keyHolder,
    getSentBytes: () => transfer.sentBytes,
    // Enough to continue this file if the connection breaks off before the receipt. A message is not
    // continued: it is short enough to send again.
    resumeInfo: inline ? null : { fileId, entry, totalBytes, weight, resumeFrom, peerToken },
    seenOnce: transfer.seenOnce,
    share: sender.share,
    onConfirmed: !transfer.confirms ? null : (tracked) => {
      showMoved(transfer, tracked.share.confirmedBytes);
      if (!tracked.sender) showHandedOver(transfer);
    },
    showHold: inline ? null : () => showHold(transfer),
  });
}

function unfollow(transfer) {
  const { link, key } = transfer;
  const tracked = link.outboundTransfers.get(key);
  if (tracked) clearTimeout(tracked.receiptTimer);
  dropOutbound(link, key);
}

function cancelOutbound(transfer) {
  transfer.cancelled = true;
  transfer.row.setStatus('Stopping');
  updateTransferLedgerTransfer(transfer.ledgerTransfer, {
    state: 'cancelling',
    detail: `Cancelling ${transfer.displayName}`,
  });
  transfer.sender.cancel('Transfer cancelled by sender');
}

/* ---------- What its row says ---------- */

// Reading a file runs ahead of a slow connection by megabytes. So the row, its speed and the list in
// Advanced count what the other device confirms, where it confirms all it has as it goes, and elsewhere
// what was read.
function showMoved(transfer, moved) {
  const { link, row, totalBytes, meter } = transfer;
  const there = transfer.resumeFrom + moved;
  row.setBytes(there);
  updateTransferLedgerTransfer(transfer.ledgerTransfer, { bytes: there });

  const held = !transfer.inline && holdText(link);
  const now = performance.now();
  if (!held && now - transfer.speedShownAt >= 250) {
    transfer.speedShownAt = now;
    meter.sample(now, moved);
    const bps = meter.rate();
    if (bps > 0) row.setSpeed(`${formatBytes(bps)}/s`);
  }

  if (transfer.cancelled || totalBytes < 1) return;
  transfer.percent = Math.min(100, Math.floor((there / totalBytes) * 100));
  // A message goes in one piece, so its row has no bar, here or on the other device.
  if (transfer.text === null) row.setProgress(transfer.percent);
  if (transfer.percent === transfer.percentSaid) return;
  transfer.percentSaid = transfer.percent;
  row.setStatus(`${held || transfer.doing} · ${transfer.percent}%`);
}

// Held on either device, the sender waits and the row says why.
function showHold(transfer) {
  const { row } = transfer;
  const held = holdText(transfer.link);
  transfer.sender.setPaused(!!held);
  if (transfer.cancelled || transfer.arrived) return;
  row.setStatus(`${held || transfer.doing} · ${transfer.percent}%`);
  if (held) row.setSpeed('');
}

function showWhole(transfer, status) {
  const { row, totalBytes, sentBytes } = transfer;
  transfer.arrived = true;
  row.setBytes(totalBytes || sentBytes);
  if (totalBytes > 0 && transfer.text === null) row.setProgress(100);
  row.setSpeed('');
  row.setStatus(status);
  updateTransferLedgerTransfer(transfer.ledgerTransfer, { bytes: totalBytes || sentBytes });
}

// Handed over is not arrived. A device that confirms all it has is waited for, and the row counts on until
// then.
function showHandedOver(transfer) {
  const tracked = transfer.link.outboundTransfers.get(transfer.key);
  if (transfer.confirms && tracked && tracked.share.bytes > 0) return;
  showWhole(transfer, tracked ? 'Sent · waiting for the other device to confirm' : 'Sent');
}

/* ---------- How it ends ---------- */

function endHandedOver(transfer) {
  const { displayName } = transfer;
  const awaited = awaitReceipt(transfer);
  showHandedOver(transfer);
  updateTransferLedgerTransfer(transfer.ledgerTransfer, {
    state: awaited ? 'awaiting-receipt' : 'sent',
    detail: awaited ? `Waiting for the other device to confirm ${displayName}` : `Sent ${displayName}`,
  });
  addActivity('transfer', awaited
    ? `Sent: ${displayName}, waiting for the other device to confirm`
    : `Sent: ${displayName}`);
  if (E2E_STATE) E2E_STATE.sentDoneCount = (E2E_STATE.sentDoneCount || 0) + 1;
  if (!transfer.inline) fingerprintOwn(transfer.link, transfer.fileId, transfer.file);
}

// The other device has so long to say that it has all of it. Says whether that is still waited for.
function awaitReceipt({ link, key }) {
  const tracked = link.outboundTransfers.get(key);
  if (!tracked) return false;
  tracked.sender = null;
  const most = receiptWaitMs();
  const expire = () => {
    if (!link.outboundTransfers.has(key)) return;
    if (!tracked.delivered) {
      // A pause on either device holds the receipt back too. So does, on a slow connection, all that is
      // still on its way ahead of it.
      const wait = holdText(link) ? most : Math.max(link.holdEndedAt, link.confirmedAt) + most - performance.now();
      if (wait > 0) {
        tracked.receiptTimer = setTimeout(expire, wait);
        return;
      }
      showUnconfirmed(link, tracked, key);
    }
    dropOutbound(link, key);
    renderStateStrip();
  };
  tracked.receiptTimer = setTimeout(expire, most);
  return true;
}

// Stopped here, when all of it had gone already.
function endCancelledLate(transfer) {
  const { displayName } = transfer;
  showWhole(transfer, 'Cancelled');
  addActivity('warn', `Stopped: ${displayName}`);
  updateTransferLedgerTransfer(transfer.ledgerTransfer, { state: 'cancelled', detail: `Cancelled ${displayName}` });
  if (E2E_STATE) E2E_STATE.lastOutboundOutcome = 'sender-cancelled';
  unfollow(transfer);
}

function endUnsent(transfer, err) {
  const { link, sender, cancelled } = transfer;
  const stopped = String(sender.cancelReason || '').trim();
  unfollow(transfer);
  // By the connection, and not stopped by anybody: what is needed to continue from the point the other
  // device confirmed is kept for as long as this session lasts.
  if (!cancelled && !stopped && sender.linkLost && !transfer.inline
    && page.sessionEpoch === transfer.sessionEpoch && page.activeRoomId) {
    transfer.paused = true;
    registerOutboundResumable(link, {
      fileId: transfer.fileId,
      entry: transfer.entry,
      totalBytes: transfer.totalBytes,
      weight: transfer.weight,
      row: transfer.row,
      ledgerTransfer: transfer.ledgerTransfer,
      offset: transfer.resumeFrom + sender.share.confirmedBytes,
      peerToken: transfer.peerToken,
    });
  } else if (cancelled || stopped) {
    sayStopped(transfer, stopped === STOPPED_THERE);
  } else {
    sayFailed(transfer, err && err.message ? err.message : 'send failed');
  }
}

// Here, or `there`, where the other device may have said why.
function sayStopped(transfer, there) {
  const { row, displayName } = transfer;
  const refusal = there ? describeReceiverRefusal(transfer.sender.peerAbortReason) : null;
  row.setStatus(refusal ? refusal.status : 'Cancelled');
  row.setProgress(-1);
  row.setSpeed('');
  if (refusal) row.setOutcome(refusal.outcome, { warn: true });
  addActivity('warn', refusal ? `The other device did not take ${displayName}` : `Stopped: ${displayName}`);
  updateTransferLedgerTransfer(transfer.ledgerTransfer, {
    bytes: transfer.totalBytes || transfer.sentBytes,
    state: there ? 'receiver-cancelled' : 'cancelled',
    detail: there ? `The other device did not take ${displayName}` : `Cancelled ${displayName}`,
  });
  if (E2E_STATE) E2E_STATE.lastOutboundOutcome = there ? 'receiver-cancelled' : 'sender-cancelled';
}

function sayFailed(transfer, why) {
  const { row, displayName } = transfer;
  const { linkLost } = transfer.sender;
  row.setStatus(linkLost ? 'Not sent' : 'Failed');
  row.setSpeed('');
  if (linkLost) row.setOutcome(LINK_LOST_TEXT, { warn: true });
  addActivity('warn', `Not sent: ${displayName} (${why})`);
  updateTransferLedgerTransfer(transfer.ledgerTransfer, {
    bytes: transfer.totalBytes || transfer.sentBytes,
    state: 'aborted',
    detail: `Not sent: ${displayName}`,
  });
  if (!E2E_STATE) return;
  E2E_STATE.sentAbortCount = (E2E_STATE.sentAbortCount || 0) + 1;
  E2E_STATE.error ||= `send failed (${displayName}): ${why}`;
}
