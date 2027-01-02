/**
 * Forgets on its own
 *
 * A page left open is a page anybody can read. After IDLE_FORGET_MS without a touch, a
 * click or a key, Atonashi warns; IDLE_WARN_MS later it leaves the session and clears all it
 * showed: transfers, messages, the activity log and the transfer list. Never while anything
 * is being sent or received. A page the phone put to sleep is judged when it wakes, so coming
 * back to it after long enough finds it already clear.
 */

import { IS_E2E } from './address.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { messageInputEl, idleWarningEl } from './elements.js';
import { clearActivityTimeline } from './activity.js';
import { clearTransferLedger } from './transfer-log.js';
import { hasLiveTransfers } from './progress.js';
import { showNotice } from './guide.js';
import { sealSheet, noteSheet, lightSheet, scanSheet } from './tools.js';
import { anyLinkRecovering } from './devices.js';
import { screenBusy } from './screen.js';
import { board } from './write-and-draw.js';
import { cleanup, announceLeaving, goodbyesLeft } from './leaving.js';
import { renderMessageComposer } from './messages.js';
import { forgetSealed } from './quick-exit.js';

const idleWarningTextEl = document.getElementById('idle-warning-text');
const idleKeepBtn = document.getElementById('idle-keep');

const IDLE_FORGET_MS = 10 * 60 * 1000;
const IDLE_WARN_MS = 60 * 1000;
let lastUse = Date.now();
let idleTouched = false;
let idleWarned = false;
let forgetting = false;

function idleTimes() {
  const t = IS_E2E ? window.__e2eIdle : null;
  return t && Number.isFinite(t.idleMs) && Number.isFinite(t.warnMs) ? t : { idleMs: IDLE_FORGET_MS, warnMs: IDLE_WARN_MS };
}

// Anything on its way, or waiting to continue, counts as use.
function idleBusy() {
  return hasLiveTransfers() || anyLinkRecovering() || screenBusy() || !!page.call || page.callStarting
    || !!(sealSheet && sealSheet.busy) || !!(noteSheet && noteSheet.busy) || !!lightSheet?.busy || page.links.some((l) => l.outboundResumables.size > 0 || l.inboundPartials.size > 0);
}

// A page that never had a session or a file has nothing to forget.
function somethingToForget() {
  if (page.activeRoomId || page.offline || messageInputEl.value || board.board || (sealSheet && sealSheet.isOpen) || (noteSheet && noteSheet.isOpen) || scanSheet?.pages.length || lightSheet?.isOpen
    || (Array.isArray(page.pendingOutboundEntries) && page.pendingOutboundEntries.length > 0)) idleTouched = true;
  return idleTouched;
}

// Once the warning shows, moving the pointer towards it is not enough: it takes a click, a
// key, a touch or a scroll, so that the warning cannot vanish on the way to its button.
export function markUse(event) {
  if (idleWarned && event && event.type === 'pointermove') return;
  lastUse = Date.now();
  if (idleWarned) hideIdleWarning();
}

function hideIdleWarning() {
  idleWarned = false;
  if (idleWarningEl) idleWarningEl.hidden = true;
  if (E2E_STATE) E2E_STATE.idleWarning = false;
}

function showIdleWarning(seconds) {
  if (idleWarningTextEl) {
    idleWarningTextEl.textContent = `Nobody has used this page for a while. To leave nothing behind, Atonashi clears it in ${seconds} second${seconds === 1 ? '' : 's'}.`;
  }
  if (!idleWarned && idleWarningEl) idleWarningEl.hidden = false;
  idleWarned = true;
  if (E2E_STATE) E2E_STATE.idleWarning = true;
}

function idleTick() {
  if (forgetting) return;
  const now = Date.now();
  if (!somethingToForget() || idleBusy()) {
    lastUse = now;
    if (idleWarned) hideIdleWarning();
    return;
  }
  const { idleMs, warnMs } = idleTimes();
  const idle = now - lastUse;
  if (idle >= idleMs + warnMs) forgetEverything();
  else if (idle >= idleMs) showIdleWarning(Math.max(1, Math.ceil((idleMs + warnMs - idle) / 1000)));
}

async function forgetEverything() {
  forgetting = true;
  hideIdleWarning();
  try {
    announceLeaving();
    await goodbyesLeft();
    cleanup();
    forgetSealed();
    messageInputEl.value = '';
    renderMessageComposer();
    clearTransferLedger();
    clearActivityTimeline();
    showNotice({
      tone: 'info',
      title: 'Cleared because nobody was using it',
      text: 'Atonashi left the session and cleared this page: transfers, messages and the activity log. Nothing of it is kept anywhere.',
    });
    // Whoever comes back finds that said first.
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (E2E_STATE) E2E_STATE.forgotten = (E2E_STATE.forgotten || 0) + 1;
  } finally {
    idleTouched = false;
    lastUse = Date.now();
    forgetting = false;
  }
}

export function startIdle() {
  // Choosing a file or dropping one comes without the first five, and so may what a screen reader or a
  // voice presses or writes.
  for (const type of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'click', 'input', 'change', 'drop']) {
    document.addEventListener(type, markUse, { capture: true, passive: true });
  }
  // Coming back to the page is not using it: what was left too long is cleared at once.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) idleTick();
  });
  if (idleKeepBtn) idleKeepBtn.onclick = markUse;
  setInterval(idleTick, 1000);
}
