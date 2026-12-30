/**
 * ATONASHI — A press is answered on its button (Stage 53)
 *
 * What a press came to is said where the finger is: for two seconds the button reads "Copied" or
 * "Sent", then its own words again. It gets no narrower meanwhile, so that nothing beside it moves.
 * For the same reason a button that is switched on and off keeps the room of both its words.
 *
 * Many people press twice out of habit, and by then something else may be under the finger: "Hang
 * up" where "Answer" was. A second press that soon, in the same place, is meant for what was
 * pressed first, and does not press what has taken its place.
 */

import { englishText } from './i18n.js';

const SHOWN_MS = 2000;
const TWICE_MS = 500;
const TWICE_PX = 24;
const CONTROLS = 'button, a[href], input, select, textarea, summary';
const answering = new Map();

export function answerOn(button, words) {
  const before = answering.get(button);
  if (before) clearTimeout(before.timer);
  else button.style.minWidth = `${button.getBoundingClientRect().width}px`;
  const label = before ? before.label : englishText(button);
  button.dataset.answer = '';
  button.textContent = words;
  const timer = setTimeout(() => {
    answering.delete(button);
    delete button.dataset.answer;
    button.style.minWidth = '';
    button.textContent = label;
  }, SHOWN_MS);
  answering.set(button, { label, timer });
}

/** The words of a button that is on or off. */
export function wordsFor(button, on, whenOn, whenOff) {
  button.textContent = on ? whenOn : whenOff;
  button.dataset.room = on ? whenOff : whenOn;
}

function controlOf(el) {
  const label = el && el.closest('label');
  return (label && label.control) || (el && el.closest(CONTROLS));
}

export function guardSecondPress(view = window) {
  let first = null;
  let timer = 0;
  const guard = (event) => {
    if (!event.detail) return; // a key, or the page itself
    const { type, target, clientX: x, clientY: y } = event;
    const replaced = (el) => controlOf(el) !== first.control;
    if (first && Math.hypot(x - first.x, y - first.y) < TWICE_PX
      && replaced(target) && replaced(view.document.elementFromPoint(first.x, first.y))) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else if (type === 'click') first = { control: controlOf(target), x, y };
    else return;
    clearTimeout(timer);
    timer = setTimeout(() => { first = null; }, TWICE_MS);
  };
  // A field is entered, and a list opened, before the click.
  for (const type of ['mousedown', 'click']) view.addEventListener(type, guard, true);
}

/** Whether `text` is on the clipboard now. */
export async function copyText(text) {
  if (!text) return false;
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    await navigator.clipboard.writeText(text);
    return true;
  }

  const ta = document.createElement('textarea');
  ta.setAttribute('form', 'alone-copied');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.top = '-9999px';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();

  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {}

  try { ta.remove(); } catch {}
  return ok;
}

/** Copies `text`, and `button` says whether it did. */
export async function copyFrom(button, text) {
  const ok = await copyText(text).catch(() => false);
  answerOn(button, ok ? 'Copied' : 'Copy failed');
  return ok;
}
