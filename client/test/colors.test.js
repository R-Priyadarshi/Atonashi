/**
 * ATONASHI — Colours Test (Stage 48)
 *
 * GOAL:
 * Every colour the app writes text in can be read on every surface it is written on, in the
 * dark theme and in the light one: at least 4.5:1, what WCAG asks of ordinary text.
 *
 * - text, its softer and dimmer kinds, the accent and the colours of a state, on the page, a
 *   card, an inset, a card under the pointer and every tinted panel;
 * - the ink of a filled button, on its colour and on the colour it turns under a pointer;
 * - the inks of the shared page on its paper, which are the same in both themes (Stage 52);
 * - the note on the black screen of a device that watches a room (Stage 53).
 *
 * What cannot be used at the moment is grey, and still at least 3.5:1: what a button would do is
 * worth knowing before it can be pressed.
 *
 * The colours are read from app.css itself, so the test follows any change made to them.
 */

import fs from 'node:fs';
import { INKS as INKS_ON_PAPER } from '../board.js';

const CSS = fs.readFileSync(new URL('../app.css', import.meta.url), 'utf8');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// The custom properties of the first `selector { ... }` at or after `from`.
function rootAfter(from, selector = ':root') {
  const at = CSS.indexOf(from);
  assert(at >= 0, `app.css has no ${from}`);
  const open = CSS.indexOf('{', CSS.indexOf(selector, at));
  const body = CSS.slice(open + 1, CSS.indexOf('}', open));
  const props = {};
  for (const [, name, value] of body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) props[name] = value.trim();
  return props;
}

function colour(value) {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1);
  const rgba = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(value);
  assert(rgba, `Not a colour this test reads: ${value}`);
  return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
}

// A see-through colour as it shows over an opaque one.
function over([r, g, b, a], [R, G, B]) {
  return [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1];
}

function luminance([r, g, b]) {
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// `a` as it shows over `b` with so much of it left, as `opacity` does it.
function left(a, b, share) {
  return over([a[0], a[1], a[2], share], b);
}

const TEXTS = ['text', 'text-soft', 'text-dim', 'accent', 'accent-bright', 'mint', 'ok', 'warn', 'danger'];
const INKS = [['accent-ink', 'accent'], ['accent-ink', 'accent-bright'], ['ok-ink', 'ok']];

function testTheme(name, props) {
  const get = (key) => {
    assert(props[key], `${name}: no --${key}`);
    return colour(props[key]);
  };
  const card = get('surface');
  assert(card[3] === 1, `${name}: a card must be opaque`);
  const surfaces = {
    page: get('bg'),
    card,
    'card top': get('surface-top'),
    inset: get('inset'),
    'card under the pointer': over(get('hover'), card),
  };
  for (const wash of ['ok-wash', 'warn-wash', 'danger-wash', 'accent-wash']) surfaces[wash] = over(get(wash), card);
  let lowest = Infinity;
  for (const text of TEXTS) {
    for (const [where, surface] of Object.entries(surfaces)) {
      const r = ratio(get(text), surface);
      lowest = Math.min(lowest, r);
      assert(r >= 4.5, `${name}: --${text} on the ${where} is ${r.toFixed(2)}:1`);
    }
  }
  for (const [ink, fill] of INKS) {
    const r = ratio(get(ink), get(fill));
    assert(r >= 4.5, `${name}: --${ink} on --${fill} is ${r.toFixed(2)}:1`);
  }
  // The softer colour of a quiet button and the red one would be too faint once they are greyed.
  for (const off of [/:is\(\.btn-quiet, \.btn-danger\):disabled \{([^}]*)\}/, /\.segmented input:disabled \+ span \{([^}]*)\}/]) {
    assert(/\bcolor: var\(--text\);/.test((off.exec(CSS) || [])[1]), `what cannot be used is written in --text: ${off}`);
  }
  let faintest = Infinity;
  const [, fill, word] = /\.btn-primary:disabled \{[^}]*var\(--accent\) (\d+)%[^}]*var\(--text\) (\d+)%/.exec(CSS);
  for (const where of ['page', 'card', 'card top', 'inset']) {
    const under = surfaces[where];
    const button = over([...get('wash').slice(0, 3), 0.045], under);
    const off = Number(props.off);
    faintest = Math.min(faintest, ratio(left(get('text'), under, off), left(button, under, off)));
    const main = left(get('accent'), under, fill / 100);
    faintest = Math.min(faintest, ratio(left(get('text'), main, word / 100), main));
  }
  assert(faintest >= 3.5, `${name}: a button that cannot be used is ${faintest.toFixed(2)}:1`);
  console.log(`   ${name}: every text colour at least ${lowest.toFixed(2)}:1, on what cannot be used ${faintest.toFixed(2)}:1`);
}

// The device in the room is black in the light theme too, so its note has colours of its own.
function testRoom() {
  const props = rootAfter('\n.room-view {', '.room-view');
  const black = [0, 0, 0, 1];
  const grounds = [black, over([...colour(props.wash).slice(0, 3), 0.045], black), over(colour(props.hover), black), over(colour(props['danger-wash']), black)];
  const lowest = Math.min(...['text', 'text-dim', 'danger'].flatMap((name) => grounds.map((ground) => ratio(colour(props[name]), ground))));
  assert(lowest >= 4.5, `the device in the room: ${lowest.toFixed(2)}:1`);
  console.log(`   the device in the room: every text colour at least ${lowest.toFixed(2)}:1`);
}

// What is written on the shared page is read on its paper, and saved so.
function testPaper() {
  const { paper, ...props } = rootAfter('\n.board-view {', '.board-view');
  const inks = Object.keys(props).filter((name) => /^ink-\d$/.test(name));
  assert(inks.length === INKS_ON_PAPER, `the shared page has ${inks.length} inks, not ${INKS_ON_PAPER}`);
  const ratios = inks.map((name) => ratio(colour(props[name]), colour(paper)));
  ratios.forEach((r, i) => assert(r >= 4.5, `the shared page: --${inks[i]} on its paper is ${r.toFixed(2)}:1`));
  console.log(`   the shared page: every ink at least ${Math.min(...ratios).toFixed(2)}:1`);
}

export async function runColoursTest() {
  console.log('--- STARTING COLOURS TEST (STAGE 48) ---');

  const dark = rootAfter(':root {');
  testTheme('dark', dark);
  testTheme('light', { ...dark, ...rootAfter('@media (prefers-color-scheme: light) {') });
  // The light page is the warm alabaster under pure white cards.
  const light = rootAfter('@media (prefers-color-scheme: light) {');
  assert(light.bg === '#faf9f6' && light.surface === '#ffffff', `light: page ${light.bg}, cards ${light.surface}`);
  testPaper();
  testRoom();

  console.log('--- COLOURS TEST (STAGE 48) PASSED ---');
}
