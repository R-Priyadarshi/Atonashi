/**
 * The activity list under Advanced, and the line that says what happened last.
 */

import { page } from './state.js';
import { copyAndSay } from './invite.js';
import { renderStateStrip } from './dashboard.js';

const activityTimelineEl = document.getElementById('activity-timeline');
const clearActivityBtn = document.getElementById('clear-activity');
const activitySearchInput = document.getElementById('activity-search');
const activityKindConnInput = document.getElementById('activity-kind-conn');
const activityKindTransferInput = document.getElementById('activity-kind-transfer');
const activityKindReceiptInput = document.getElementById('activity-kind-receipt');
const activityKindWarnInput = document.getElementById('activity-kind-warn');
const activityKindStatusInput = document.getElementById('activity-kind-status');
const activityKindsAllBtn = document.getElementById('activity-kinds-all');
const activityKindsNoneBtn = document.getElementById('activity-kinds-none');
const copyActivityBtn = document.getElementById('copy-activity');
const downloadActivityTxtBtn = document.getElementById('download-activity-txt');
const downloadActivityJsonBtn = document.getElementById('download-activity-json');
const activityCountEl = document.getElementById('activity-count');
const statusEl = document.getElementById('status');
const ACTIVITY_LIMIT = 240;
const activityEntries = [];

/* ---------- The activity list ---------- */

export function formatActivityTime(ts) {
  const d = new Date(Number.isFinite(ts) ? ts : Date.now());
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

// One line of at most 220 characters. A long name is shortened in its middle first, so that
// the line still says how it ended (and still reads in another language, client/i18n.js).
function normalizeActivityMessage(message) {
  const s = typeof message === 'string' ? message.trim() : '';
  if (!s) return '';
  let oneLine = s.replace(/\s+/g, ' ');
  if (oneLine.length > 220) oneLine = oneLine.replace(/\S{61,}/g, (run) => `${run.slice(0, 28)}…${run.slice(-28)}`);
  if (oneLine.length <= 220) return oneLine;
  return `${oneLine.slice(0, 217)}...`;
}

function mapActivityKind(kind) {
  const k = typeof kind === 'string' ? kind.trim().toLowerCase() : '';
  if (k === 'conn' || k === 'transfer' || k === 'receipt' || k === 'warn') return k;
  return 'status';
}

// What a kind is called where somebody reads it: as on the tick boxes above the list.
const KIND_WORDS = { conn: 'connection', warn: 'warning' };
const kindWord = (kind) => KIND_WORDS[kind] || kind;

function inferActivityKindFromStatus(text) {
  const t = String(text || '').toLowerCase();
  if (!t) return 'status';
  if (t.includes('error') || t.includes('failed') || t.includes('abort') || t.includes('cancel')) return 'warn';
  if (t.includes('delivery') || t.includes('delivered') || t.includes('receipt')) return 'receipt';
  if (t.includes('send') || t.includes('receive') || t.includes('transfer')) return 'transfer';
  if (t.includes('device') || t.includes('connect') || t.includes('server') || t.includes('joined the room')) return 'conn';
  return 'status';
}

function isActivityKindEnabled(kind) {
  if (kind === 'conn') return !activityKindConnInput || !!activityKindConnInput.checked;
  if (kind === 'transfer') return !activityKindTransferInput || !!activityKindTransferInput.checked;
  if (kind === 'receipt') return !activityKindReceiptInput || !!activityKindReceiptInput.checked;
  if (kind === 'warn') return !activityKindWarnInput || !!activityKindWarnInput.checked;
  return !activityKindStatusInput || !!activityKindStatusInput.checked;
}

function getActivityQuery() {
  const raw = activitySearchInput ? String(activitySearchInput.value || '') : '';
  return raw.trim().toLowerCase();
}

function isActivityEntryVisible(entry, query) {
  if (!entry || typeof entry !== 'object') return false;
  if (!isActivityKindEnabled(entry.kind)) return false;
  if (!query) return true;
  return String(entry.msg || '').toLowerCase().includes(query);
}

function getVisibleActivityEntries() {
  const query = getActivityQuery();
  const out = [];
  const total = activityEntries.length;
  for (let i = 0; i < total; i++) {
    const entry = activityEntries[i];
    if (!isActivityEntryVisible(entry, query)) continue;
    out.push(entry);
  }
  return out;
}

function buildActivityRow(entry) {
  const row = document.createElement('div');
  row.className = 'activity-item';

  const time = document.createElement('span');
  time.className = 'activity-time';
  time.textContent = formatActivityTime(entry.ts);

  const tag = document.createElement('span');
  tag.className = `activity-kind activity-kind-${entry.kind}`;
  tag.textContent = kindWord(entry.kind);

  const body = document.createElement('span');
  body.className = 'activity-msg notranslate';
  body.textContent = entry.msg;

  row.appendChild(time);
  row.appendChild(tag);
  row.appendChild(body);
  return row;
}

function renderActivityTimeline({ autoScroll = false } = {}) {
  if (!activityTimelineEl) return;

  const visibleEntries = getVisibleActivityEntries();
  activityTimelineEl.textContent = '';

  for (let i = 0; i < visibleEntries.length; i++) {
    const row = buildActivityRow(visibleEntries[i]);
    activityTimelineEl.appendChild(row);
  }

  if (activityCountEl) {
    activityCountEl.textContent = `Showing ${visibleEntries.length}/${activityEntries.length}`;
  }

  if (autoScroll) {
    try {
      activityTimelineEl.scrollTop = activityTimelineEl.scrollHeight;
    } catch {}
  }
}

export function clearActivityTimeline() {
  activityEntries.length = 0;
  renderActivityTimeline();
}

/* ---------- Both lists: cleared, and saved as a file ---------- */

function buildActivityExportText(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  const lines = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry || typeof entry !== 'object') continue;
    const kind = kindWord(mapActivityKind(entry.kind));
    const msg = normalizeActivityMessage(entry.msg);
    if (!msg) continue;
    lines.push(`[${formatActivityTime(entry.ts)}] [${kind}] ${msg}`);
  }
  return lines.join('\n');
}

function buildActivityFilterSnapshot() {
  return {
    query: getActivityQuery(),
    kinds: {
      conn: isActivityKindEnabled('conn'),
      transfer: isActivityKindEnabled('transfer'),
      receipt: isActivityKindEnabled('receipt'),
      warn: isActivityKindEnabled('warn'),
      status: isActivityKindEnabled('status'),
    },
  };
}

function buildActivityExportJson(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return '';
  const list = [];
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry || typeof entry !== 'object') continue;
    const msg = normalizeActivityMessage(entry.msg);
    if (!msg) continue;
    list.push({
      id: Number.isFinite(entry.id) ? entry.id : null,
      timeLocal: formatActivityTime(entry.ts),
      timeIso: new Date(Number(entry.ts) || Date.now()).toISOString(),
      kind: mapActivityKind(entry.kind),
      message: msg,
    });
  }

  if (list.length < 1) return '';

  const payload = {
    exportedAt: new Date().toISOString(),
    filters: buildActivityFilterSnapshot(),
    visibleCount: list.length,
    entries: list,
  };
  return JSON.stringify(payload, null, 2);
}

function buildActivityFileBaseName() {
  const d = new Date();
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  const s = String(d.getSeconds()).padStart(2, '0');
  return `atonashi-activity-${y}${mo}${da}-${h}${mi}${s}`;
}

function downloadTextFile(filename, text, mimeType = 'text/plain;charset=utf-8') {
  if (!text) return false;

  let url = null;
  let link = null;
  try {
    const blob = new Blob([text], { type: mimeType });
    url = URL.createObjectURL(blob);
    link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    return true;
  } catch {
    return false;
  } finally {
    try {
      if (link && link.parentNode) link.parentNode.removeChild(link);
    } catch {}
    if (url) {
      try {
        setTimeout(() => URL.revokeObjectURL(url), 0);
      } catch {}
    }
  }
}

export function addActivity(kind, message) {
  const msg = normalizeActivityMessage(message);
  if (!msg) return;
  const normalizedKind = mapActivityKind(kind);
  page.activitySeq++;
  activityEntries.push({
    id: page.activitySeq,
    ts: Date.now(),
    kind: normalizedKind,
    msg,
  });

  if (activityEntries.length > ACTIVITY_LIMIT) {
    const overflow = activityEntries.length - ACTIVITY_LIMIT;
    activityEntries.splice(0, overflow);
  }

  renderActivityTimeline({ autoScroll: true });
}

export function setStatus(text, { named = false } = {}) {
  const value = typeof text === 'string' ? text : '';
  statusEl.textContent = value;
  statusEl.classList.toggle('notranslate', named);
  const msg = normalizeActivityMessage(value);
  if (!msg) {
    page.lastStatusText = '';
  } else if (msg !== page.lastStatusText) {
    addActivity(inferActivityKindFromStatus(msg), msg);
    page.lastStatusText = msg;
  }
  renderStateStrip();
}

const activityKindInputs = [
  activityKindConnInput,
  activityKindTransferInput,
  activityKindReceiptInput,
  activityKindWarnInput,
  activityKindStatusInput,
].filter(Boolean);

export function startActivity() {
  if (clearActivityBtn) {
    clearActivityBtn.onclick = () => {
      clearActivityTimeline();
      addActivity('status', 'Activity list cleared');
    };
  }

  if (activitySearchInput) {
    activitySearchInput.oninput = () => {
      renderActivityTimeline();
    };
  }

  for (let i = 0; i < activityKindInputs.length; i++) {
    activityKindInputs[i].onchange = () => {
      renderActivityTimeline();
    };
  }

  if (activityKindsAllBtn) {
    activityKindsAllBtn.onclick = () => {
      for (let i = 0; i < activityKindInputs.length; i++) {
        activityKindInputs[i].checked = true;
      }
      renderActivityTimeline();
    };
  }

  if (activityKindsNoneBtn) {
    activityKindsNoneBtn.onclick = () => {
      for (let i = 0; i < activityKindInputs.length; i++) {
        activityKindInputs[i].checked = false;
      }
      renderActivityTimeline();
    };
  }

  if (copyActivityBtn) {
    copyActivityBtn.onclick = () => {
      const visible = getVisibleActivityEntries();
      if (visible.length < 1) {
        setStatus('No visible activity to copy');
        return;
      }

      const text = buildActivityExportText(visible);
      if (!text) {
        setStatus('No visible activity to copy');
        return;
      }

      const n = visible.length;
      copyAndSay(copyActivityBtn, text, n === 1 ? 'Copied 1 activity line' : `Copied ${n} activity lines`);
    };
  }

  if (downloadActivityTxtBtn) {
    downloadActivityTxtBtn.onclick = () => {
      const visible = getVisibleActivityEntries();
      if (visible.length < 1) {
        setStatus('No visible activity to download');
        return;
      }

      const text = buildActivityExportText(visible);
      if (!text) {
        setStatus('No visible activity to download');
        return;
      }

      const filename = `${buildActivityFileBaseName()}.txt`;
      const ok = downloadTextFile(filename, `${text}\n`, 'text/plain;charset=utf-8');
      const n = visible.length;
      setStatus(ok ? (n === 1 ? 'Downloaded 1 activity line as TXT' : `Downloaded ${n} activity lines as TXT`) : 'Download failed');
    };
  }

  if (downloadActivityJsonBtn) {
    downloadActivityJsonBtn.onclick = () => {
      const visible = getVisibleActivityEntries();
      if (visible.length < 1) {
        setStatus('No visible activity to download');
        return;
      }

      const text = buildActivityExportJson(visible);
      if (!text) {
        setStatus('No visible activity to download');
        return;
      }

      const filename = `${buildActivityFileBaseName()}.json`;
      const ok = downloadTextFile(filename, `${text}\n`, 'application/json;charset=utf-8');
      const n = visible.length;
      setStatus(ok ? (n === 1 ? 'Downloaded 1 activity line as JSON' : `Downloaded ${n} activity lines as JSON`) : 'Download failed');
    };
  }
}
