/**
 * How far a whole run of files has got (tally.js), the pause and the speed limit. And the screen,
 * kept on while something runs.
 */

import { wordsFor } from '../button-answer.js';
import { TransferWakeLock } from '../wake-lock.js';
import { RunTally, inboundRunState, describeRun, RateMeter } from '../tally.js';
import { Pace } from '../pace.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { formatBytes } from './format.js';
import { addActivity } from './activity.js';
import { isLedgerTransferFinalOk, isLedgerTransferAttention } from './transfer-log.js';
import { thread } from './devices-line.js';
import { finishZipBatch } from './zip-batch.js';
import { capture, lightSheet } from './tools.js';
import { tellSettled } from './arrivals.js';
import { allLinksDown, deviceLabel } from './devices.js';
import { callIsLive, callWaits } from './call.js';
import { hasUnconfirmedOutbound } from '../link/ready.js';
import { applyPause } from '../link/app-frames.js';

const transfersOverallEl = document.getElementById('transfers-overall');
const overallEls = {
  out: {
    row: document.getElementById('overall-out'),
    label: document.getElementById('overall-out-label'),
    text: document.getElementById('overall-out-text'),
    bar: document.getElementById('overall-out-bar'),
    fill: document.getElementById('overall-out-fill'),
  },
  in: {
    row: document.getElementById('overall-in'),
    label: document.getElementById('overall-in-label'),
    text: document.getElementById('overall-in-text'),
    bar: document.getElementById('overall-in-bar'),
    fill: document.getElementById('overall-in-fill'),
  },
};

const pauseTransfersBtn = document.getElementById('pause-transfers');
const speedLimitSelect = document.getElementById('speed-limit');

// The speed limit, one timeline for each direction (client/pace.js); whether this
// device holds its transfers, and the transfers waiting for it not to; and the files of the
// batch coming in that wait to go into one zip (client/zip.js). None of it outlives the page.
export const sendPace = new Pace();
export const receivePace = new Pace();
const pauseWaiters = new Set();

// Keep the screen on while a transfer runs or waits to resume (client/wake-lock.js).
const transferWakeLock = new TransferWakeLock();

// How far the whole batch has got, one tally per direction (client/tally.js). The sender
// counts its own run; the receiver is told the totals in each file's metadata. The
// sending side counts what the receiver has confirmed, not what it has handed to the
// connection: with several files in flight that can be tens of megabytes ahead.
export const outboundTally = new RunTally({
  classify: classifyLedgerStateForTally,
  bytesOf: (transfer) => transfer.confirmedBytes,
});

export const inboundTally = new RunTally({ classify: classifyLedgerStateForTally });
const outboundRate = new RateMeter();
const inboundRate = new RateMeter();

export function syncTransferWakeLock() {
  // And while a call is live. And while codes are shown or read, or something is recorded.
  const busy = hasLiveTransfers() || page.links.some((l) => l.outboundResumables.size > 0 || l.inboundPartials.size > 0)
    || callIsLive() || callWaits() || !!page.call?.lost.size || !!lightSheet?.awake || !!capture?.records;
  transferWakeLock.setActive(busy);
  if (E2E_STATE) E2E_STATE.wakeLockWanted = busy;
}

/* ---------- Overall progress of a run (client/tally.js) ---------- */

// Progress arrives once per 64 KiB chunk; the line is repainted at most this often.
const OVERALL_RENDER_INTERVAL_MS = 100;
// The sender stated more files than have arrived and nothing is running: how long the
// next one may take to start before the line stops saying "Receiving".
const INBOUND_RUN_GRACE_MS = 3000;

function classifyLedgerStateForTally(state) {
  if (isLedgerTransferFinalOk(state)) return 'ok';
  if (isLedgerTransferAttention(state)) return 'failed';
  return state === 'interrupted' ? 'paused' : 'open';
}

function clearInboundRunGrace() {
  if (page.inboundRunGraceTimer) {
    clearTimeout(page.inboundRunGraceTimer);
    page.inboundRunGraceTimer = null;
  }
  page.inboundRunGraceOver = false;
}

// The receiving side cannot see what the sender still has queued. It goes by what the
// sender stated, and gives up on files that do not start.
function isInboundRunSettled(snap) {
  const state = inboundRunState(snap, { linkDown: allLinksDown() });
  if (state === 'over') return true;
  if (state === 'running') {
    clearInboundRunGrace();
    return false;
  }
  if (page.inboundRunGraceOver) return true;
  if (!page.inboundRunGraceTimer) {
    page.inboundRunGraceTimer = setTimeout(() => {
      page.inboundRunGraceTimer = null;
      page.inboundRunGraceOver = true;
      renderOverallProgress();
    }, INBOUND_RUN_GRACE_MS);
  }
  return false;
}

function paintOverallRow(els, view) {
  if (!els || !els.row) return;
  els.row.hidden = !view.visible;
  if (!view.visible) return;
  els.row.dataset.tone = view.tone;
  if (els.label) els.label.textContent = view.label;
  // One piece per figure, so a narrow screen wraps between figures and not inside one.
  if (els.text && els.text.dataset.shown !== view.text) {
    els.text.dataset.shown = view.text;
    els.text.textContent = '';
    // The dot between two figures is part of the figure after it (see app.css).
    const list = document.createElement('span');
    list.className = 'overall-parts';
    view.parts.forEach((part, i) => {
      const piece = document.createElement('span');
      piece.className = 'overall-part';
      if (i > 0) {
        const dot = document.createElement('span');
        dot.className = 'overall-sep';
        dot.textContent = ' · ';
        piece.appendChild(dot);
      }
      piece.appendChild(document.createTextNode(part));
      list.appendChild(piece);
    });
    els.text.appendChild(list);
  }
  if (els.bar) {
    els.bar.setAttribute('aria-valuenow', String(view.percent));
    els.bar.setAttribute('aria-valuetext', `${view.label}: ${view.text}`);
  }
  if (els.fill) els.fill.style.width = `${view.percent}%`;
}

function renderOverallProgress() {
  if (page.overallRenderTimer) {
    clearTimeout(page.overallRenderTimer);
    page.overallRenderTimer = null;
  }
  const outSnap = outboundTally.snapshot();
  const inSnap = inboundTally.snapshot();
  // Bytes that waited out a dropped link would read as a burst of speed once it is back.
  if (allLinksDown()) {
    outboundRate.reset();
    inboundRate.reset();
  } else {
    const now = performance.now();
    outboundRate.sample(now, outSnap.movedBytes);
    inboundRate.sample(now, inSnap.movedBytes);
  }
  const hold = holdLabel();
  const outView = describeRun(outSnap, {
    direction: 'out',
    settled: outSnap.open === 0,
    linkDown: allLinksDown(),
    hold,
    rate: outboundRate.rate(),
    formatBytes,
  });
  const inView = describeRun(inSnap, {
    direction: 'in',
    settled: isInboundRunSettled(inSnap),
    linkDown: allLinksDown(),
    hold,
    rate: inboundRate.rate(),
    formatBytes,
  });
  paintOverallRow(overallEls.out, outView);
  paintOverallRow(overallEls.in, inView);
  tellSettled('out', outView);
  tellSettled('in', inView);
  // Speed and time left go stale when nothing moves: look again each second while a run is live.
  clearTimeout(page.overallHeartbeatTimer);
  page.overallHeartbeatTimer = outView.tone === 'live' || inView.tone === 'live'
    ? setTimeout(scheduleOverallRender, 1000)
    : null;
  if (transfersOverallEl) transfersOverallEl.hidden = !(outView.visible || inView.visible);
  const goes = (view, rate) => (view.visible && view.tone === 'live' ? Math.max(1, rate || 0) : 0);
  thread.flow('out', goes(outView, outboundRate.rate()));
  thread.flow('in', goes(inView, inboundRate.rate()));
  thread.hold([outView, inView].some((view) => view.visible && view.tone === 'paused'));
  // Pause while something is on its way, and Continue while paused.
  if (pauseTransfersBtn) {
    pauseTransfersBtn.hidden = !page.transfersPaused
      && ![outView, inView].some((view) => view.visible && (view.tone === 'live' || view.tone === 'paused'));
  }
  if (E2E_STATE) {
    E2E_STATE.overallOut = { ...outView, files: outSnap.files, ok: outSnap.ok, failed: outSnap.failed, open: outSnap.open };
    E2E_STATE.overallIn = { ...inView, files: inSnap.files, ok: inSnap.ok, failed: inSnap.failed, open: inSnap.open };
  }
}

export function scheduleOverallRender({ now = false } = {}) {
  if (now) {
    renderOverallProgress();
    return;
  }
  if (page.overallRenderTimer) return;
  page.overallRenderTimer = setTimeout(() => {
    page.overallRenderTimer = null;
    renderOverallProgress();
  }, OVERALL_RENDER_INTERVAL_MS);
}

/* ---------- Pause and speed limit ---------- */

// Everything this device sends or takes in waits while paused, and the devices it is
// connected to are told, over the connection, so that their screens say why nothing moves.
// Nothing is dropped and nothing times out: each transfer carries on where it stood.
function setTransfersPaused(paused) {
  if (page.transfersPaused === paused) return;
  page.transfersPaused = paused;
  if (!paused) releasePauseWaiters();
  for (const l of page.links) applyPause(l);
  addActivity('transfer', paused ? 'Transfers paused on this device' : 'Transfers continued');
  renderPauseControl();
  scheduleOverallRender({ now: true });
}

export function releasePauseWaiters() {
  for (const wake of pauseWaiters) wake();
  pauseWaiters.clear();
}

// Settles once transfers may move again; null when they may now.
export function untilUnpaused() {
  return page.transfersPaused ? new Promise((resolve) => { pauseWaiters.add(resolve); }) : null;
}

// What the overall lines say while transfers are held: "Paused" on this device, or "Paused
// by …" when every device it is connected to holds them. Empty when they may move.
function holdLabel() {
  if (page.transfersPaused) return 'Paused';
  const open = page.links.filter((l) => l.transportOpen);
  if (open.length === 0 || !open.every((l) => l.peerPaused)) return '';
  return open.length === 1 ? `Paused by ${deviceLabel(open[0], 'the other device')}` : 'Paused by the other devices';
}

export function renderPauseControl() {
  if (!pauseTransfersBtn) return;
  wordsFor(pauseTransfersBtn, page.transfersPaused, 'Continue', 'Pause');
  pauseTransfersBtn.title = page.transfersPaused
    ? 'Let the transfers move again'
    : 'Hold everything this device sends and receives, without losing any of it';
  if (E2E_STATE) E2E_STATE.transfersPaused = page.transfersPaused;
}

// The session is over: its runs go with it.
export function resetOverallProgress() {
  outboundTally.reset('');
  inboundTally.reset('');
  clearInboundRunGrace();
  renderOverallProgress();
}

// A file's metadata named the run it belongs to (receiving side). `transfer` is null
// for a file this device already has. `fileId` makes a second attempt at a file take
// the place of the first instead of counting as another file.
export function joinInboundRun(transfer, run, fileId = '') {
  if (!run) return;
  if (inboundTally.runId !== run.id) {
    finishZipBatch();
    inboundTally.reset(run.id);
  }
  inboundTally.expect(run);
  if (transfer) inboundTally.join(transfer, fileId);
  clearInboundRunGrace();
  scheduleOverallRender({ now: true });
}

export function hasLiveTransfers() {
  return page.liveTransferCount > 0 || page.links.some((l) => hasUnconfirmedOutbound(l));
}

export function startProgress() {
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => transferWakeLock.handleVisibilityChange());
  }

  if (pauseTransfersBtn) pauseTransfersBtn.onclick = () => setTransfersPaused(!page.transfersPaused);

  if (speedLimitSelect) {
    speedLimitSelect.onchange = () => {
      const limit = Number(speedLimitSelect.value) || 0;
      sendPace.setLimit(limit);
      receivePace.setLimit(limit);
      addActivity('transfer', limit ? `Speed limit ${formatBytes(limit)}/s each way` : 'No speed limit');
      if (E2E_STATE) E2E_STATE.speedLimit = sendPace.bytesPerSecond;
    };
  }
}
