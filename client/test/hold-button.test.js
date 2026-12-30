/**
 * ATONASHI — A button that works while it is held (Stage 53, client/hold-button.js)
 *
 * COVERS:
 * 1. A finger or the mouse: on from the press until that same one is up, also where it has moved
 *    off the button; a second finger changes nothing, and the other mouse buttons do nothing.
 * 2. Space and Enter: on while they are down, however often the keyboard repeats them.
 * 3. Whoever cannot hold: a click of a screen reader starts it, the next one stops it.
 * 4. What takes the press away ends it: a call that comes in, another window, a page out of sight,
 *    and the app itself. It is never told twice, and a button that is off never starts.
 */

import { whileHeld } from '../hold-button.js';

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

class Button extends EventTarget {
  constructor() {
    super();
    this.disabled = false;
    this.caught = [];
  }

  setPointerCapture(id) {
    if (id === 13) throw new Error('that pointer is gone');
    this.caught.push(id);
  }
}

// Whether the browser's own answer to it was held back.
function fire(target, type, more = {}) {
  const event = Object.assign(new Event(type, { cancelable: true }), more);
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

export async function runHoldButtonTest() {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const page = Object.assign(new EventTarget(), { hidden: false });
  Object.defineProperty(globalThis, 'document', { value: page, configurable: true });
  try {
    const button = new Button();
    let said = '';
    const letGo = whileHeld(button, (on) => { said += on ? '+' : '-'; });
    const expect = (what, text) => {
      assert(said === what, `${text}: ${said || 'nothing'}, wanted ${what || 'nothing'}`);
      said = '';
    };

    fire(button, 'pointerdown', { pointerId: 1, button: 0 });
    expect('+', 'pressed');
    assert(button.caught[0] === 1, 'held also where the finger moves off it');
    fire(button, 'pointerdown', { pointerId: 2, button: 0 });
    fire(button, 'pointerup', { pointerId: 2 });
    expect('', 'a second finger');
    fire(button, 'pointerup', { pointerId: 1 });
    fire(button, 'lostpointercapture', { pointerId: 1 });
    fire(button, 'click', { detail: 1 });
    expect('-', 'let go, once');
    fire(button, 'pointerdown', { pointerId: 1, button: 2 });
    expect('', 'the right button of a mouse');
    for (const end of ['pointercancel', 'lostpointercapture']) {
      fire(button, 'pointerdown', { pointerId: 13, button: 0 });
      fire(button, end, { pointerId: 13 });
      expect('+-', end);
    }

    for (const key of [' ', 'Enter']) {
      assert(fire(button, 'keydown', { key }) && fire(button, 'keydown', { key, repeat: true }), 'the key does nothing else');
      expect('+', `"${key}" down`);
      fire(button, 'keyup', { key: key === ' ' ? 'Enter' : ' ' });
      expect('', 'another key up');
      assert(fire(button, 'keyup', { key }), 'nor does it as it comes up: no click follows');
      expect('-', `"${key}" up`);
    }
    assert(!fire(button, 'keydown', { key: 'Tab' }) && !fire(button, 'keyup', { key: 'Tab' }), 'other keys work as ever');
    expect('', 'Tab');

    fire(button, 'click', { detail: 0 });
    fire(button, 'blur');
    expect('+', 'a click of a screen reader, which moves on');
    fire(button, 'click', { detail: 0 });
    expect('-', 'and the next');

    fire(button, 'keydown', { key: ' ' });
    fire(button, 'blur');
    expect('+-', 'another window');
    fire(button, 'click', { detail: 0 });
    fire(page, 'visibilitychange');
    expect('+', 'the page still in sight');
    page.hidden = true;
    fire(page, 'visibilitychange');
    expect('-', 'the page out of sight');
    fire(button, 'pointerdown', { pointerId: 4, button: 0 });
    letGo();
    letGo();
    fire(button, 'pointerup', { pointerId: 4 });
    expect('+-', 'let go by the app');

    button.disabled = true;
    fire(button, 'pointerdown', { pointerId: 5, button: 0 });
    fire(button, 'keydown', { key: 'Enter' });
    fire(button, 'click', { detail: 0 });
    expect('', 'a button that is off');
    assert(fire(button, 'contextmenu'), 'no menu under a long press');
  } finally {
    delete globalThis.document;
    if (was) Object.defineProperty(globalThis, 'document', was);
  }
  console.log('PASS: a button that works while it is held (finger, keys, screen reader, all that ends it)');
}
