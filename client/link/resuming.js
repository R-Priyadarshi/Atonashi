/**
 * Transfers that were cut off, kept so that they go on where they stopped (resume.js).
 */

import { peerSupportsFeature, FEATURE_RESUME } from '../capabilities.js';
import { RESUME_HOLD_MS, MAX_INBOUND_PARTIALS, MAX_COMPLETED_FILE_IDS } from '../resume.js';
import { page } from '../app/state.js';
import { E2E_STATE } from '../app/test-state.js';
import { formatBytes } from '../app/format.js';
import { addActivity } from '../app/activity.js';
import { updateTransferLedgerTransfer } from '../app/transfer-log.js';
import { showNotice } from '../app/guide.js';
import { renderStateStrip, updateSendButton } from '../app/dashboard.js';
import { removeUnfinishedReceiveFile } from '../app/receiving.js';
import { countOf } from '../app/details-check.js';
import { settleDroppedResumable } from '../app/sending.js';
import { INBOUND_ATTEMPT_WAIT_MS } from '../app/offers.js';
import { getSendGateState } from './ready.js';
import { linkKeying } from './keys.js';
import { dropOutbound } from './receipts.js';
import { endLinkRecovery } from './recovery.js';
import { startOutboundTransfer } from './outbound.js';
import { acquireOutboundSlot, releaseOutboundSlot } from './outbound-batch.js';
import { hasOffersToResend, resendOutboundOffers } from './offering.js';

function peerSupportsResume(link) {
  return peerSupportsFeature(link.peerCapabilities, FEATURE_RESUME);
}

export function registerOutboundResumable(link, { fileId, entry, totalBytes, weight, row = null, ledgerTransfer = null, offset = 0, peerToken = '' }) {
  if (!fileId || !entry) return;
  const previous = link.outboundResumables.get(fileId);
  if (previous && previous.expiryTimer) clearTimeout(previous.expiryTimer);

  const total = Math.max(0, Number(totalBytes) || 0);
  const rec = {
    fileId,
    entry,
    totalBytes: total,
    weight,
    row,
    ledgerTransfer,
    offset: Math.max(0, Math.min(total, Math.floor(Number(offset) || 0))),
    peerToken: typeof peerToken === 'string' ? peerToken : '',
    expiryTimer: null,
  };
  rec.expiryTimer = setTimeout(() => dropOutboundResumable(link, fileId, 'expired'), RESUME_HOLD_MS);
  link.outboundResumables.set(fileId, rec);

  const pct = total > 0 ? Math.floor((rec.offset / total) * 100) : 0;
  if (row) {
    row.setStatus(`Paused at ${pct}% · connection lost`);
    row.setBytes(rec.offset);
    if (total > 0) row.setProgress(pct);
    row.setSpeed('');
    row.setOutcome('Continues from here once the other device is back.', {});
    row.setCancel(() => dropOutboundResumable(link, fileId, 'cancelled'));
  }
  if (ledgerTransfer) {
    updateTransferLedgerTransfer(ledgerTransfer, {
      bytes: rec.offset,
      confirmedBytes: rec.offset,
      state: 'interrupted',
      detail: `Paused at ${pct}%: waiting for the connection`,
    });
  }
  addActivity('transfer', `Sending paused at ${formatBytes(rec.offset)} of ${formatBytes(total)}: connection lost`);
  updateSendButton();
}

function dropOutboundResumable(link, fileId, why) {
  const rec = link.outboundResumables.get(fileId);
  if (!rec) return;
  link.outboundResumables.delete(fileId);
  settleDroppedResumable(rec, why);
  renderStateStrip();
}

// Transfers that were fully sent but not yet confirmed when the link dropped: the
// receiver may or may not have the whole file, so they are continued like the others.
export function interruptTransfersAwaitingReceipt(link) {
  for (const [key, tracked] of Array.from(link.outboundTransfers.entries())) {
    if (!tracked || tracked.sender || tracked.delivered || !tracked.resumeInfo) continue;
    if (tracked.receiptTimer) {
      try { clearTimeout(tracked.receiptTimer); } catch {}
      tracked.receiptTimer = null;
    }
    dropOutbound(link, key);
    const info = tracked.resumeInfo;
    registerOutboundResumable(link, {
      fileId: info.fileId,
      entry: info.entry,
      totalBytes: info.totalBytes,
      weight: info.weight,
      row: tracked.row,
      ledgerTransfer: tracked.ledgerTransfer,
      offset: info.resumeFrom + tracked.share.confirmedBytes,
      peerToken: info.peerToken,
    });
  }
}

// Called whenever the send gate may have changed: continue paused transfers once the new
// connection has passed every check a new transfer would have to pass.
export function maybeResumeInterrupted(link) {
  if ((link.outboundResumables.size === 0 && !hasOffersToResend(link)) || link.resumeScheduled) return;
  if (!link.transportOpen || !getSendGateState(link, { ignoreFiles: true }).enabled) return;
  link.resumeScheduled = true;
  setTimeout(() => {
    link.resumeScheduled = false;
    resumeInterruptedNow(link);
  }, 0);
}

export function resumeInterruptedNow(link) {
  if (!link.transportOpen || !getSendGateState(link, { ignoreFiles: true }).enabled) return;
  // Offers not answered before the drop are offered again first.
  resendOutboundOffers(link);
  if (link.outboundResumables.size === 0) return;
  if (!peerSupportsResume(link)) {
    for (const fileId of Array.from(link.outboundResumables.keys())) dropOutboundResumable(link, fileId, 'unsupported');
    return;
  }

  const keying = linkKeying(link);
  const records = Array.from(link.outboundResumables.values());
  link.outboundResumables.clear();

  // Only for the device they were sent to. Whoever else has joined the room in the
  // meantime gets nothing that was not sent to them on purpose.
  const sameDevice = records.filter((rec) => rec.peerToken && rec.peerToken === link.peerSessionToken);
  const otherDevice = records.filter((rec) => !sameDevice.includes(rec));
  for (const rec of otherDevice) settleDroppedResumable(rec, 'different');
  if (otherDevice.length > 0) {
    showNotice({
      tone: 'warn',
      title: 'A different device connected',
      text: 'Transfers that were paused for the previous device were not continued. Send again if this device should have those files.',
    });
    renderStateStrip();
  }
  if (sameDevice.length === 0) return;
  addActivity('transfer', `Continuing after the break: ${countOf(sameDevice.length, 'transfer')}`);

  for (const rec of sameDevice) {
    if (rec.expiryTimer) {
      clearTimeout(rec.expiryTimer);
      rec.expiryTimer = null;
    }
    if (rec.row) {
      rec.row.setCancel(null);
      rec.row.setStatus('Waiting to continue');
    }
    setTimeout(async () => {
      const slot = await acquireOutboundSlot(link);
      if (slot === null) {
        // The link dropped again before this one started: it stays paused.
        if (link.linkRecoveryActive && page.activeRoomId) registerOutboundResumable(link, rec);
        else settleDroppedResumable(rec, 'gone');
        return;
      }
      try {
        await startOutboundTransfer(link, rec.entry, {
          weight: rec.weight,
          keying,
          ledgerTransfer: rec.ledgerTransfer,
          resume: rec,
        });
      } catch {
        // startOutboundTransfer settles its own row.
      } finally {
        releaseOutboundSlot(link, slot);
      }
    }, 0);
  }
}

export function keepInboundPartial(link, partial) {
  // Bounded: the oldest is let go of first.
  if (link.inboundPartials.size >= MAX_INBOUND_PARTIALS) {
    const oldest = link.inboundPartials.values().next().value;
    discardInboundPartial(link, oldest, 'limit');
  }
  partial.expiryTimer = setTimeout(() => discardInboundPartial(link, partial, 'expired'), RESUME_HOLD_MS);
  link.inboundPartials.set(partial.fileId, partial);

  const pct = partial.totalBytes > 0 ? Math.floor((partial.writtenBytes / partial.totalBytes) * 100) : 0;
  const row = partial.row;
  row.setStatus(`Paused at ${pct}% · connection lost`);
  row.setSpeed('');
  row.setOutcome('Kept open in this tab until the other device is back, then it continues from here.', {});
  row.setCancel(() => discardInboundPartial(link, partial, 'cancelled'), { label: 'Discard' });
  updateTransferLedgerTransfer(partial.ledgerTransfer, {
    state: 'interrupted',
    detail: `Paused at ${pct}%: waiting for the connection`,
  });
  addActivity('transfer', `Receiving paused at ${formatBytes(partial.writtenBytes)} of ${formatBytes(partial.totalBytes)}: connection lost`);
  if (E2E_STATE) E2E_STATE.inboundPartialsKept = (E2E_STATE.inboundPartialsKept || 0) + 1;
  renderStateStrip();
}

export function takeInboundPartial(link, fileId) {
  const partial = link.inboundPartials.get(fileId) || null;
  if (!partial) return null;
  link.inboundPartials.delete(fileId);
  if (partial.expiryTimer) {
    clearTimeout(partial.expiryTimer);
    partial.expiryTimer = null;
  }
  return partial;
}

export async function discardInboundPartial(link, partial, why) {
  if (!partial || partial.discarded) return;
  partial.discarded = true;
  if (link.inboundPartials.get(partial.fileId) === partial) link.inboundPartials.delete(partial.fileId);
  if (partial.expiryTimer) {
    clearTimeout(partial.expiryTimer);
    partial.expiryTimer = null;
  }
  if (partial.memorySink) {
    try { partial.memorySink.abort(); } catch {}
    partial.memorySink = null;
  }
  if (partial.writable) {
    try { await partial.writable.abort(); } catch {}
    partial.writable = null;
  }
  await removeUnfinishedReceiveFile(partial.createdTarget);
  partial.createdTarget = null;

  const text = why === 'expired'
    ? 'The other device did not come back in time. Nothing partial was kept.'
    : 'Nothing partial was kept.';
  try {
    partial.row.setCancel(null);
    partial.row.setProgress(-1);
    partial.row.setStatus(why === 'cancelled' ? 'Discarded' : 'Stopped');
    partial.row.setOutcome(text, { warn: true });
  } catch {}
  updateTransferLedgerTransfer(partial.ledgerTransfer, { state: 'aborted', detail: text });
  renderStateStrip();
}

export function rememberCompletedFile(link, fileId, totalBytes, sink) {
  if (!fileId) return;
  const now = Date.now();
  for (const [key, value] of link.inboundCompleted) {
    if (value.expiresAt <= now) link.inboundCompleted.delete(key);
  }
  while (link.inboundCompleted.size >= MAX_COMPLETED_FILE_IDS) {
    link.inboundCompleted.delete(link.inboundCompleted.keys().next().value);
  }
  link.inboundCompleted.set(fileId, { totalBytes, sink, expiresAt: now + RESUME_HOLD_MS });
}

export function getCompletedFile(link, fileId) {
  const value = link.inboundCompleted.get(fileId) || null;
  if (!value) return null;
  if (value.expiresAt <= Date.now()) {
    link.inboundCompleted.delete(fileId);
    return null;
  }
  return value;
}

// Resolves with this loop's claim on the file once no earlier loop is working on it, or
// with null if one still is after INBOUND_ATTEMPT_WAIT_MS. Looking and claiming happen in
// one step, so two loops that waited for the same one cannot both go ahead.
export async function claimInboundAttempt(link, fileId) {
  const deadline = Date.now() + INBOUND_ATTEMPT_WAIT_MS;
  for (;;) {
    const earlier = link.inboundAttempts.get(fileId);
    if (!earlier) {
      const attempt = { fileId, settled: null, done: null };
      attempt.settled = new Promise((resolve) => { attempt.done = resolve; });
      link.inboundAttempts.set(fileId, attempt);
      return attempt;
    }
    const left = deadline - Date.now();
    if (left <= 0) return null;
    if (E2E_STATE) E2E_STATE.inboundAttemptWaits = (E2E_STATE.inboundAttemptWaits || 0) + 1;
    let timer = null;
    await Promise.race([
      earlier.settled,
      new Promise((resolve) => { timer = setTimeout(resolve, left); }),
    ]);
    clearTimeout(timer);
  }
}

export function releaseInboundAttempt(link, attempt) {
  if (!attempt) return;
  if (link.inboundAttempts.get(attempt.fileId) === attempt) link.inboundAttempts.delete(attempt.fileId);
  attempt.done();
}

// The session is over: nothing interrupted outlives it.
export function clearResumeState(link) {
  endLinkRecovery(link, { quiet: true });
  for (const rec of link.outboundResumables.values()) settleDroppedResumable(rec, 'gone');
  link.outboundResumables.clear();
  for (const partial of Array.from(link.inboundPartials.values())) {
    discardInboundPartial(link, partial, 'ended');
  }
  link.inboundPartials.clear();
  link.inboundCompleted.clear();
  link.resumeScheduled = false;
  link.peerLeftDeliberately = false;
  link.peerSessionToken = '';
  link.peerMarker = '';
}
