/**
 * Quick exit
 *
 * For when someone else comes to the screen. One press, or Esc twice, blanks the page at
 * once, says goodbye to the room and puts an empty page in this one's place in the tab's
 * history, so Back does not return to it. Nothing is asked first: a transfer under way is
 * dropped. Atonashi keeps nothing, so nothing is left behind to clear; the browser's own list
 * of sites visited is the browser's.
 */

import { page } from './state.js';
import { hasLiveTransfers } from './progress.js';
import { sealSheet, noteSheet, lightSheet, scanSheet } from './tools.js';
import { callIsLive, callWaits } from './call.js';
import { hideCallOver } from './call-break.js';
import { roomSheet } from './watch-room.js';
import { board } from './write-and-draw.js';
import { cleanup, announceLeaving, goodbyesLeft } from './leaving.js';

const quickExitBtn = document.getElementById('quick-exit');
const QUICK_EXIT_ESC_MS = 700;
export let quickExiting = false;
let lastEscape = -Infinity;

async function quickExit() {
  if (quickExiting) return;
  quickExiting = true;
  document.body.hidden = true;
  try {
    announceLeaving();
    await goodbyesLeft();
    cleanup();
    forgetSealed();
  } catch {}
  location.replace('about:blank');
}

// Closing or reloading mid-transfer loses the transfer for good, so ask first; the same for a
// file being sealed or opened, pages scanned and not yet in the list, what goes or came
// by light, and a live call. The teardown itself runs on pagehide, i.e. only
// once the page really goes.
export function leavingLoses() {
  return hasLiveTransfers() || !!(sealSheet && sealSheet.busy) || !!scanSheet?.pages.length || !!lightSheet?.holds
    || callIsLive() || callWaits() || !!page.boardView?.onlyHere
    || page.links.some((l) => l.outboundResumables.size > 0 || l.inboundPartials.size > 0);
}

// A sealed file's words, and whatever the sheet held, go with the page. They do not
// belong to a session, so a session ending leaves them be. So do a sealed note's,
// the shared page somebody was looking at when its session ended, and the pages of a
// scan and what goes or came by light.
export function forgetSealed() {
  if (sealSheet) sealSheet.close();
  if (noteSheet) noteSheet.close();
  if (scanSheet) scanSheet.close();
  if (lightSheet) lightSheet.close();
  if (roomSheet) roomSheet.close();
  hideCallOver();
  board.close();
}

export function startQuickExit() {
  if (quickExitBtn) quickExitBtn.onclick = quickExit;
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.repeat || event.isComposing) return;
    // An Esc that closed something was for that.
    if (event.defaultPrevented) {
      lastEscape = -Infinity;
      return;
    }
    if (event.timeStamp - lastEscape < QUICK_EXIT_ESC_MS) quickExit();
    else lastEscape = event.timeStamp;
  });

  // Enter in a field of one line sends the form it is alone in (client/index.html). That
  // goes nowhere, but a browser takes note of a form that was sent, and may keep what was in it.
  // The key does what a phone's keyboard calls it instead: it goes on to the next field, or puts the
  // keyboard away, which covers half of the page. What Go is for, each field says itself.
  document.addEventListener('keydown', (event) => {
    const field = event.target;
    if (event.key !== 'Enter' || event.isComposing || !/^(?:text|search)$/.test(field.type)) return;
    event.preventDefault();
    const key = field.getAttribute('enterkeyhint');
    if (key === 'next') {
      const fields = Array.from(document.querySelectorAll('[type="text"]'));
      fields[fields.indexOf(field) + 1].focus();
    } else if (key !== 'go' && window.matchMedia('(pointer: coarse)').matches) field.blur();
  }, true);

  window.addEventListener('beforeunload', (event) => {
    if (quickExiting || !leavingLoses()) return;
    event.preventDefault();
    // Legacy browsers need a return value to show their own generic prompt.
    event.returnValue = '';
  });
  // Also covers pages parked in the back/forward cache: they could otherwise be
  // restored showing a session whose sockets are long dead.
  window.addEventListener('pagehide', () => {
    // Nothing held by this page can be continued once it is gone.
    announceLeaving();
    cleanup();
    forgetSealed();
  });
}
