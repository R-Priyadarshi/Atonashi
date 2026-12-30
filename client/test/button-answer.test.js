/**
 * ATONASHI — A press is answered on its button (Stage 53, client/button-answer.js)
 *
 * COVERS:
 * 1. The button reads what came of the press for two seconds, gets no narrower, and has its own
 *    words again afterwards.
 * 2. Pressed again within that time it answers again, for two seconds from then, and the answer
 *    never becomes its label.
 * 3. "Copied" only when the text is on the clipboard: refused by the browser, or nothing to copy,
 *    it says that it failed.
 * 4. A button that is on or off keeps the room of the word it does not read.
 * 5. A second press in the same place, within half a second, presses the same control again but
 *    never one that has taken its place, nor enters a field that has. A neighbour pressed quickly,
 *    a tick pressed through its words, a press after a pause and a key are taken as they are.
 */

import { answerOn, copyFrom, guardSecondPress, wordsFor } from '../button-answer.js';

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

const button = (label) => ({ textContent: label, style: {}, dataset: {}, getBoundingClientRect: () => ({ width: 71.5 }) });

export async function runButtonAnswerTest() {
  console.log('--- TEST: a press is answered on its button (Stage 53) ---');

  const { setTimeout: realSet, clearTimeout: realClear } = globalThis;
  const realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let now = 0;
  let count = 0;
  const timers = new Map();
  const pass = (ms) => {
    now += ms;
    for (const [id, { at, run }] of [...timers]) {
      if (at > now) continue;
      timers.delete(id);
      run();
    }
  };

  try {
    globalThis.setTimeout = (run, ms) => {
      count += 1;
      timers.set(count, { at: now + ms, run });
      return count;
    };
    globalThis.clearTimeout = (id) => timers.delete(id);

    const copy = button('Copy');
    answerOn(copy, 'Copied');
    assert(copy.textContent === 'Copied' && copy.style.minWidth === '71.5px' && 'answer' in copy.dataset, 'the button did not answer');
    pass(1_500);
    answerOn(copy, 'Copied');
    pass(1_500);
    assert(copy.textContent === 'Copied', 'the second press was not answered in full');
    pass(500);
    assert(copy.textContent === 'Copy' && copy.style.minWidth === '' && !('answer' in copy.dataset), 'the button did not get its words back');
    assert(timers.size === 0, 'a timer was left running');

    const written = [];
    let allowed = true;
    const clipboard = {
      writeText: async (text) => {
        if (!allowed) throw new DOMException('Not now', 'NotAllowedError');
        written.push(text);
      },
    };
    Object.defineProperty(globalThis, 'navigator', { value: { clipboard }, configurable: true });
    assert(await copyFrom(copy, 'seven words') === true && copy.textContent === 'Copied' && written.join() === 'seven words', 'not copied, or not said');
    pass(2_000);
    allowed = false;
    assert(await copyFrom(copy, 'seven words') === false && copy.textContent === 'Copy failed', 'a refusal was not said');
    pass(2_000);
    allowed = true;
    assert(await copyFrom(copy, '') === false && copy.textContent === 'Copy failed' && written.length === 1, 'nothing was called copied');
    pass(2_000);
    assert(copy.textContent === 'Copy', 'the label was lost');

    const mute = button('Mute');
    wordsFor(mute, true, 'Unmute', 'Mute');
    assert(mute.textContent === 'Unmute' && mute.dataset.room === 'Mute', 'on: not both words');
    wordsFor(mute, null, 'Unmute', 'Mute');
    assert(mute.textContent === 'Mute' && mute.dataset.room === 'Unmute', 'off: not both words');

    const guards = {};
    let shown = null;
    guardSecondPress({ addEventListener: (type, run) => { guards[type] = run; }, document: { elementFromPoint: () => shown } });
    const control = (label = null) => {
      const el = { closest: (what) => (what === 'label' ? label : el) };
      return el;
    };
    const taken = (type, target, more = {}) => {
      let stopped = 0;
      const stop = () => { stopped += 1; };
      guards[type]({ type, target, detail: 1, clientX: 200, clientY: 600, preventDefault: stop, stopImmediatePropagation: stop, ...more });
      return stopped === 0;
    };
    const press = (target, more) => [taken('mousedown', target, more), taken('click', target, more)].join();

    const answer = control();
    const hangUp = control();
    shown = answer;
    assert(press(answer) === 'true,true' && press(answer) === 'true,true', 'the same button, twice');
    shown = hangUp;
    pass(200);
    assert(press(hangUp, { clientX: 204 }) === 'false,false', 'pressed what took its place');
    pass(400);
    assert(press(hangUp) === 'false,false', 'a third press, no slower, was taken');
    pass(500);
    assert(press(hangUp) === 'true,true', 'not taken after a pause');

    pass(500);
    const beside = control();
    assert(press(hangUp) === 'true,true' && press(beside, { clientX: 215 }) === 'true,true', 'a neighbour was not taken');
    pass(500);
    shown = answer;
    press(answer);
    shown = null;
    assert(press(hangUp, { clientX: 230 }) === 'true,true', 'something else in another place was not taken');
    pass(500);
    const words = control({ control: beside });
    shown = words;
    assert(taken('click', words) && taken('click', beside), 'a tick pressed through its words was not taken');
    shown = hangUp;
    assert(taken('click', hangUp, { detail: 0 }), 'a key was not taken');
    pass(500);
    assert(timers.size === 0, 'what was pressed was kept');
  } finally {
    globalThis.setTimeout = realSet;
    globalThis.clearTimeout = realClear;
    if (realNavigator) Object.defineProperty(globalThis, 'navigator', realNavigator);
    else delete globalThis.navigator;
  }

  console.log('PASS: answered for two seconds, as wide as before, never "Copied" when it was not, and no second press on something else');
}
