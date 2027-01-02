/**
 * The list of this session's transfers, under Advanced.
 */

import { formatBytes } from './format.js';
import { formatActivityTime, addActivity } from './activity.js';
import { outboundTally, inboundTally, scheduleOverallRender } from './progress.js';
import { renderStateStrip } from './dashboard.js';
import { countOf } from './details-check.js';

const transferLedgerListEl = document.getElementById('transfer-ledger-list');
const clearTransferLedgerBtn = document.getElementById('clear-transfer-ledger');
const transferLedgerActiveCountEl = document.getElementById('transfer-ledger-active-count');
const transferLedgerCompleteCountEl = document.getElementById('transfer-ledger-complete-count');
const transferLedgerAttentionCountEl = document.getElementById('transfer-ledger-attention-count');
const transferAdvancedDetailsEl = document.getElementById('transfer-advanced');
const TRANSFER_LEDGER_LIMIT = 40;
const transferLedgerEntries = [];

export function isLedgerTransferFinalOk(state) {
  return (
    state === 'delivered-saved'
    || state === 'delivered-download'
    || state === 'delivered-discarded'
    || state === 'received-saved'
    || state === 'received-download'
    || state === 'received-discarded'
    || state === 'delivered-text'
    || state === 'received-text'
  );
}

export function isLedgerTransferAttention(state) {
  return (
    state === 'aborted'
    || state === 'cancelled'
    || state === 'receiver-cancelled'
    || state === 'receiver-aborted'
    || state === 'receipt-abort'
    || state === 'receipt-timeout'
    || state === 'blocked'
  );
}

function computeLedgerEntrySnapshot(entry) {
  const transfers = Array.isArray(entry && entry.transfers) ? entry.transfers : [];
  const payloadCount = Math.max(0, transfers.length || Number(entry && entry.count) || 0);
  const totalBytes = transfers.reduce((sum, item) => sum + Math.max(0, Number(item && item.totalBytes) || 0), 0)
    || Math.max(0, Number(entry && entry.totalBytes) || 0);
  const bytesDone = transfers.reduce((sum, item) => sum + Math.max(0, Number(item && item.bytes) || 0), 0);
  let okCount = 0;
  let attentionCount = 0;

  for (let i = 0; i < transfers.length; i++) {
    const state = String(transfers[i] && transfers[i].state || '').trim();
    if (isLedgerTransferFinalOk(state)) okCount++;
    else if (isLedgerTransferAttention(state)) attentionCount++;
  }

  const activeCount = Math.max(0, payloadCount - okCount - attentionCount);
  let status = 'live';
  if (activeCount > 0) {
    status = attentionCount > 0 ? 'attention' : 'live';
  } else if (attentionCount > 0) {
    status = okCount > 0 ? 'partial' : 'attention';
  } else if (payloadCount > 0) {
    status = 'complete';
  }

  const progress = totalBytes > 0
    ? Math.max(0, Math.min(100, Math.floor((bytesDone / totalBytes) * 100)))
    : (payloadCount > 0 ? Math.max(0, Math.min(100, Math.floor((okCount / payloadCount) * 100))) : 0);

  return {
    payloadCount,
    totalBytes,
    bytesDone,
    okCount,
    attentionCount,
    activeCount,
    status,
    progress,
  };
}

function isLedgerEntryActive(entry) {
  const snap = computeLedgerEntrySnapshot(entry);
  return snap.activeCount > 0;
}

function pruneTransferLedger() {
  if (transferLedgerEntries.length <= TRANSFER_LEDGER_LIMIT) return;

  // Never evict in-flight entries. If overflow contains active transfers only,
  // keep the overflow until those entries settle.
  while (transferLedgerEntries.length > TRANSFER_LEDGER_LIMIT) {
    let removeIndex = -1;
    for (let i = transferLedgerEntries.length - 1; i >= 0; i--) {
      if (!isLedgerEntryActive(transferLedgerEntries[i])) {
        removeIndex = i;
        break;
      }
    }
    if (removeIndex < 0) break;
    transferLedgerEntries.splice(removeIndex, 1);
  }
}

function getLedgerStatusLabel(status) {
  if (status === 'complete') return 'Complete';
  if (status === 'partial') return 'Partial';
  if (status === 'attention') return 'Attention';
  return 'Live';
}

function getLedgerTimeLabel(entry) {
  return formatActivityTime(entry.updatedAt);
}

// The first titles, and of each whether it is Atonashi's own words and not a file's name.
function trimLedgerTitles(transfers, max = 3) {
  const out = new Map();
  for (const { title, ours } of transfers) {
    if (out.size < max && title && !out.has(title)) out.set(title, ours);
  }
  return out;
}

// Progress updates arrive once per 64 KiB chunk. Rebuilding the log that often
// costs more than the transfer itself, so progress-only updates are coalesced.
let ledgerRenderTimer = null;
const LEDGER_RENDER_INTERVAL_MS = 150;

function scheduleTransferLedgerRender() {
  if (ledgerRenderTimer) return;
  ledgerRenderTimer = setTimeout(() => {
    ledgerRenderTimer = null;
    renderTransferLedger();
  }, LEDGER_RENDER_INTERVAL_MS);
}

export function renderTransferLedger() {
  if (ledgerRenderTimer) {
    clearTimeout(ledgerRenderTimer);
    ledgerRenderTimer = null;
  }
  if (!transferLedgerListEl) return;

  const items = transferLedgerEntries.slice();
  transferLedgerListEl.textContent = '';

  let active = 0;
  let complete = 0;
  let attention = 0;

  if (items.length < 1) {
    const empty = document.createElement('div');
    empty.className = 'transfer-ledger-empty';
    empty.textContent = 'Nothing sent or received in this session yet.';
    transferLedgerListEl.appendChild(empty);
  }

  for (let i = 0; i < items.length; i++) {
    const entry = items[i];
    const snap = computeLedgerEntrySnapshot(entry);
    if (snap.status === 'complete') complete++;
    else if (snap.status === 'live') active++;
    else attention++;

    const card = document.createElement('article');
    card.className = `ledger-entry ledger-entry-${snap.status}`;

    const head = document.createElement('div');
    head.className = 'ledger-entry-head';

    const dir = document.createElement('span');
    dir.className = 'ledger-chip';
    dir.textContent = entry.direction === 'in' ? 'Incoming' : 'Outgoing';

    const count = document.createElement('span');
    count.className = 'ledger-chip';
    count.textContent = entry.source === 'text' ? 'message' : countOf(snap.payloadCount, 'file');

    const status = document.createElement('span');
    status.className = `ledger-status ledger-status-${snap.status}`;
    status.textContent = getLedgerStatusLabel(snap.status);

    head.appendChild(dir);
    head.appendChild(count);
    head.appendChild(status);

    const title = document.createElement('h4');
    title.className = 'ledger-entry-title notranslate';
    title.textContent = entry.title;

    const detail = document.createElement('p');
    detail.className = 'ledger-entry-detail notranslate';
    detail.textContent = String(entry.detail || '');

    const meta = document.createElement('div');
    meta.className = 'ledger-entry-meta';
    meta.innerHTML = [
      `<span>${formatBytes(snap.bytesDone)} / ${formatBytes(snap.totalBytes || snap.bytesDone)}</span>`,
      `<span>done ${snap.okCount}/${snap.payloadCount}</span>`,
      `<span>attention ${snap.attentionCount}</span>`,
      `<span>updated ${getLedgerTimeLabel(entry)}</span>`,
    ].join('');

    const progress = document.createElement('div');
    progress.className = 'ledger-progress';
    const fill = document.createElement('div');
    fill.className = 'ledger-progress-fill';
    fill.style.width = `${Math.max(0, Math.min(100, snap.progress))}%`;
    progress.appendChild(fill);

    const titles = trimLedgerTitles(entry.transfers);
    const strip = document.createElement('div');
    strip.className = 'ledger-title-strip';
    for (const [text, ours] of titles) {
      const pill = document.createElement('span');
      pill.className = 'ledger-title-pill notranslate';
      pill.translate = ours;
      pill.textContent = text;
      strip.appendChild(pill);
    }
    if (entry.transfers.length > titles.size) {
      const more = document.createElement('span');
      more.className = 'ledger-title-pill';
      more.textContent = `+${entry.transfers.length - titles.size} more`;
      strip.appendChild(more);
    }

    card.appendChild(head);
    card.appendChild(title);
    if (detail.textContent) card.appendChild(detail);
    card.appendChild(meta);
    card.appendChild(progress);
    if (strip.childNodes.length > 0) card.appendChild(strip);

    transferLedgerListEl.appendChild(card);
  }

  if (transferLedgerActiveCountEl) transferLedgerActiveCountEl.textContent = `active ${active}`;
  if (transferLedgerCompleteCountEl) transferLedgerCompleteCountEl.textContent = `complete ${complete}`;
  if (transferLedgerAttentionCountEl) transferLedgerAttentionCountEl.textContent = `attention ${attention}`;
}

function touchTransferLedgerEntry(entry, detail = null, { defer = false } = {}) {
  if (!entry || typeof entry !== 'object') return;
  entry.updatedAt = Date.now();
  if (typeof detail === 'string' && detail.trim()) entry.detail = detail.trim();
  pruneTransferLedger();
  if (defer) scheduleTransferLedgerRender();
  else renderTransferLedger();
}

export function createTransferLedgerEntry({
  direction = 'out',
  source = 'files',
  count = 1,
  totalBytes = 0,
  title = '',
  detail = '',
} = {}) {
  const entry = {
    direction: direction === 'in' ? 'in' : 'out',
    source,
    count: Math.max(1, Math.floor(Number(count) || 1)),
    totalBytes: Math.max(0, Number(totalBytes) || 0),
    title: String(title || '').trim() || 'Transfer batch',
    detail: String(detail || '').trim(),
    transfers: [],
    updatedAt: Date.now(),
  };

  transferLedgerEntries.unshift(entry);
  pruneTransferLedger();

  renderTransferLedger();
  return entry;
}

export function createTransferLedgerTransfer(entry, {
  title = '',
  ours = false,
  totalBytes = 0,
  state = 'queued',
} = {}) {
  if (!entry || typeof entry !== 'object') return null;
  const transfer = {
    entry,
    title,
    ours,
    totalBytes: Math.max(0, Number(totalBytes) || 0),
    bytes: 0,
    // Outbound: how much of it the receiver has confirmed (flow-control ACKs).
    confirmedBytes: 0,
    state: String(state || 'queued'),
  };
  entry.transfers.push(transfer);
  touchTransferLedgerEntry(entry);
  return transfer;
}

export function updateTransferLedgerTransfer(transfer, patch = {}) {
  if (!transfer || typeof transfer !== 'object') return;
  const previousState = transfer.state;
  if (typeof patch.title === 'string' && patch.title.trim()) transfer.title = patch.title.trim();
  if (typeof patch.ours === 'boolean') transfer.ours = patch.ours;
  if (Number.isFinite(patch.totalBytes) && patch.totalBytes >= 0) transfer.totalBytes = Math.floor(patch.totalBytes);
  if (Number.isFinite(patch.bytes) && patch.bytes >= 0) transfer.bytes = Math.floor(patch.bytes);
  if (Number.isFinite(patch.confirmedBytes) && patch.confirmedBytes >= 0) transfer.confirmedBytes = Math.floor(patch.confirmedBytes);
  if (typeof patch.state === 'string' && patch.state.trim()) transfer.state = patch.state.trim();

  // A new state, title or detail is shown at once; a few more bytes are not worth drawing
  // the whole list again.
  const progressOnly = (
    transfer.state === previousState
    && typeof patch.title !== 'string'
    && typeof patch.detail !== 'string'
    && !Number.isFinite(patch.totalBytes)
  );
  touchTransferLedgerEntry(
    transfer.entry,
    typeof patch.detail === 'string' ? patch.detail : null,
    { defer: progressOnly }
  );

  // The run this transfer belongs to, if it belongs to one.
  const tally = transfer.entry && transfer.entry.direction === 'in' ? inboundTally : outboundTally;
  if (tally.touch(transfer)) scheduleOverallRender({ now: !progressOnly });
}

export function clearTransferLedger() {
  const kept = [];
  let removed = 0;
  for (let i = 0; i < transferLedgerEntries.length; i++) {
    const entry = transferLedgerEntries[i];
    if (isLedgerEntryActive(entry)) kept.push(entry);
    else removed++;
  }
  transferLedgerEntries.length = 0;
  if (kept.length > 0) transferLedgerEntries.push(...kept);
  renderTransferLedger();
  return {
    removed,
    activeKept: kept.length,
    totalAfter: transferLedgerEntries.length,
  };
}

export function dropTransferLedgerEntry(entry) {
  const i = transferLedgerEntries.indexOf(entry);
  if (i >= 0) transferLedgerEntries.splice(i, 1);
  renderTransferLedger();
  // It never happened, for the run as well.
  let counted = false;
  for (const transfer of (entry && Array.isArray(entry.transfers) ? entry.transfers : [])) {
    if (inboundTally.remove(transfer)) counted = true;
    if (outboundTally.remove(transfer)) counted = true;
  }
  if (counted) scheduleOverallRender({ now: true });
}

export function startTransferLog() {
  if (clearTransferLedgerBtn) {
    clearTransferLedgerBtn.onclick = () => {
      const result = clearTransferLedger();
      if (result.removed > 0 && result.activeKept > 0) {
        addActivity('status', `Transfer log cleared, but for ${result.activeKept} still running`);
      } else if (result.removed > 0) {
        addActivity('status', 'Transfer log cleared');
      } else if (result.activeKept > 0) {
        addActivity('status', 'Nothing in the transfer log is finished yet');
      } else {
        addActivity('status', 'The transfer log is empty');
      }
    };
  }

  if (transferAdvancedDetailsEl) {
    transferAdvancedDetailsEl.ontoggle = () => {
      renderStateStrip();
    };
  }
}
