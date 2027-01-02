/**
 * Brings into view what somebody waits for, or says at the foot of the screen that it is there.
 */

import { englishText } from '../i18n.js';
import { page } from './state.js';
import {
  offlinePairCardEl, guideTitleEl, guideWaysEl, inviteCardEl, callViewEl, callOverEl, idleWarningEl,
  joinCodeBoxEl,
} from './elements.js';
import { motionAllowed } from './devices-line.js';
import { sayCallOver, hideCallOver } from './call-break.js';
import { renderBoard } from './write-and-draw.js';

// What has arrived out of sight. New rows are at the end of a long page, so a button at
// the foot of the screen says what is there and goes to it. What needs an answer keeps the button
// until it has one; anything else, until it has been in view.
const wayThereBtn = document.getElementById('way-there');
export const awaited = new Map();
let wayThereTo = null;
let awaitedSight = null;

// What stands over whatever is open, each with its place on the page (placeOverAll), and the windows that are
// open: the last one opened is on top of the others.
export const overAll = new Map([callViewEl, callOverEl, idleWarningEl].filter(Boolean).map((el) => [el, document.createComment('')]));
export const openWindows = new Set();
export const isCovered = () => callOverEl.previousSibling !== overAll.get(callOverEl);

export function setAwaited(el, words = '', { answer = false, says = 'Waiting for you on the page.', stays = answer } = {}) {
  if (!el || !wayThereBtn || (awaited.has(el) ? awaited.get(el).words : '') === words) return;
  if (!awaitedSight) {
    // What is under the bar at the top is not in view; on a phone the bar scrolls away.
    const bar = document.querySelector('.topbar');
    const over = getComputedStyle(bar).position === 'sticky' ? bar.offsetHeight : 0;
    awaitedSight = new IntersectionObserver(seeAwaited, { rootMargin: `-${over}px 0px 0px`, threshold: 0.9 });
  }
  if (words) {
    awaited.set(el, { away: false, ...awaited.get(el), words, answer });
    awaitedSight.observe(el);
    // Behind an open window it can be neither seen nor pressed, and is told over that. Nothing closes
    // the window but the person, as something may be begun there.
    if (isCovered() && !page.call) {
      sayCallOver(words, says, stays);
      page.toldOver = el;
    }
  } else {
    awaited.delete(el);
    awaitedSight.unobserve(el);
    if (page.toldOver === el) hideCallOver();
  }
  renderWayThere();
}

// What is in view and what is not is found out anew.
export function lookAgain() {
  for (const el of awaited.keys()) {
    awaitedSight.unobserve(el);
    awaitedSight.observe(el);
  }
}

function seeAwaited(entries) {
  for (const { target, intersectionRatio } of entries) {
    const it = awaited.get(target);
    if (!it) continue;
    // Under the shared page or an open window nothing is in view.
    it.away = intersectionRatio < 0.9 || !!page.boardView?.visible || isCovered();
    if (!it.away && !it.answer) setAwaited(target);
  }
  renderWayThere();
}

function renderWayThere() {
  if (page.boardView?.visible) renderBoard();
  const away = [...awaited].filter(([, it]) => it.away);
  const [el, it] = away.find(([, one]) => one.answer) || away[0] || [null];
  wayThereTo = el;
  wayThereBtn.hidden = !el;
  if (!el) return;
  wayThereBtn.toggleAttribute('data-up', el.getBoundingClientRect().top < 0);
  if (englishText(wayThereBtn) !== it.words) wayThereBtn.textContent = it.words;
}

// What comes next, or has come up below its button, is brought into view whole: half a code cannot
// be scanned. In the next frame, when the line that tells of it stands above it.
export function bringIntoView(el) {
  requestAnimationFrame(() => {
    el.scrollIntoView({ block: 'nearest', behavior: motionAllowed() ? 'smooth' : 'instant' });
  });
}

// Where a step begins: at the top of the page, with its question. A code for the other device has
// to be seen whole, and where it is not, its card goes to the top instead.
export function showBeginning() {
  window.scrollTo({ top: 0, behavior: 'instant' });
  const [card, code] = page.offline ? [offlinePairCardEl, offlinePairCardEl] : [inviteCardEl, joinCodeBoxEl];
  if (code?.getBoundingClientRect().bottom > window.innerHeight) card.scrollIntoView({ block: 'start', behavior: 'instant' });
}

export function goThere(el) {
  const at = el.closest('.transfer, #offline-pair-card') || el;
  at.scrollIntoView({ block: 'start', behavior: motionAllowed() ? 'smooth' : 'instant' });
  // To the row and not its first button: a key still held down would press that.
  at.tabIndex = -1;
  at.focus({ preventScroll: true });
}

export function followSent(row) {
  if (performance.now() - page.sentAt > 3000) return;
  page.sentAt = -Infinity;
  if (guideTitleEl.getBoundingClientRect().bottom < 90) goThere(row);
}

export function startIntoView() {
  for (const [el, place] of overAll) el.before(place);

  guideWaysEl?.addEventListener('click', ({ target }) => {
    if (target.dataset.to) goThere(document.getElementById(target.dataset.to));
  });

  if (wayThereBtn) {
    wayThereBtn.onclick = () => goThere(wayThereTo);
    window.addEventListener('scroll', () => { if (wayThereTo) renderWayThere(); }, { passive: true });
  }
}
