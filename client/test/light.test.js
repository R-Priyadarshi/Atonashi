/**
 * Unit test — sending by light (Stage 53)
 *
 * client/light-code.js draws the codes, client/light.js decides what they say and puts it together
 * again, client/light-reader.js reads them in a camera's picture. The camera here is made up: the
 * code lies tilted on a dark ground, seen through a bent lens, soft, grainy and in uneven light.
 *
 * COVERS: the same codes as the well-known writer in vendor/, module for module, in every size and
 * at every length; base 45 as RFC 9285 gives it; everything put together from codes that were
 * missed, shown before the camera looked, or read out of order, with at most a few more than there
 * are pieces; nothing left of one thing when another begins; a damaged code and a damaged whole
 * refused; what unpacks to more than it says refused; the reader in each size, afresh and following
 * a hand that moves, and saying nothing where there is no code or two in one picture.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

import { CodeKind } from '../light-code.js';
import { CodeReader } from '../light-reader.js';
import { Catcher, Lamp, MOST, SIZES, fromLetters, pack, toLetters, unpack } from '../light.js';

const LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const textOf = (letters) => letters.map((i) => LETTERS[i]).join('');
const lettersOf = (text) => Array.from(text, (letter) => LETTERS.indexOf(letter));

// Always the same numbers, so that a failure can be looked at again.
function numbers(seed) {
  let state = seed;
  return () => {
    state = state * 1664525 + 1013904223 >>> 0;
    return state / 2 ** 32;
  };
}
const some = (random, n, below) => Array.from({ length: n }, () => Math.floor(random() * below));

/* ---------- The codes ---------- */

// The writer in vendor/, made to use mask 3 as ours always does: the best mask is the one with the
// fewest points against it, and they are counted for each of the eight in turn.
function vendorWriter() {
  const source = readFileSync(new URL('../vendor/qrcode-generator.js', import.meta.url), 'utf8');
  const forced = source.replace(/_this\.getLostPoint = function\(qrcode\) \{/, 'let asked = 0; _this.getLostPoint = function(qrcode) { return asked++ % 8 === 3 ? -1 : 1;');
  assert.notEqual(forced, source, 'the vendor writer can be told which mask to use');
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${forced}; this.write = qrcode;`, context);
  return context.write;
}

function codesTest() {
  const write = vendorWriter();
  const random = numbers(1);
  for (const { version, piece } of Object.values(SIZES)) {
    const kind = new CodeKind(version);
    const full = toLetters(new Uint8Array(piece + 15)).length;
    for (const n of [full, full - 1, full - 2, 47, 1]) {
      const letters = some(random, n, 45);
      const { cells, size } = kind.draw(letters);
      const theirs = write(version, 'L');
      theirs.addData(textOf(letters), 'Alphanumeric');
      theirs.make();
      assert.equal(size, theirs.getModuleCount());
      const other = cells.findIndex((cell, i) => !!cell !== theirs.isDark(Math.floor(i / size), i % size));
      assert.equal(other, -1, `version ${version}, ${n} letters: the same code as the vendor writer's`);
    }
    assert.throws(() => kind.draw(some(random, full + 8, 45)), RangeError);
  }
}

function lettersTest() {
  const bytes = (text) => new TextEncoder().encode(text);
  // The examples in RFC 9285.
  for (const [plain, coded] of [['AB', 'BB8'], ['Hello!!', '%69 VD92EX0'], ['base-45', 'UJCLQE7W581'], ['ietf!', 'QED8WEX0']]) {
    assert.equal(textOf(toLetters(bytes(plain))), coded);
    assert.deepEqual(fromLetters(lettersOf(coded)), bytes(plain));
  }
  // Too much for two bytes, too much for one, and a letter left over.
  for (const bad of ['GGW', 'ZZ', 'A', 'BB8A']) assert.equal(fromLetters(lettersOf(bad)), null, bad);
}

/* ---------- What they say ---------- */

async function piecesTest() {
  const random = numbers(2);
  let extra = 0;
  let runs = 0;
  for (const [n, size, lost, late] of [[0, 'medium', 0, 0], [900, 'small', 0, 0], [20000, 'small', 0.3, 0], [90000, 'medium', 0.5, 0.6], [150000, 'large', 0.2, 1.5]]) {
    const content = Uint8Array.from(some(random, n, 256));
    const all = await pack(content, { name: 'यात्रा.bin' });
    const lamp = new Lamp(all, SIZES[size].piece);
    for (let i = 0; i < lamp.pieces * late; i += 1) lamp.next();
    const catcher = new Catcher();
    let read = 0;
    let got = '';
    const kept = [];
    while (got !== 'done') {
      // A few at a time come in another order than they were shown.
      kept.push(lamp.next());
      if (kept.length < 5) continue;
      for (const letters of kept.splice(0).reverse()) {
        if (got === 'done' || random() < lost) continue;
        read += 1;
        got = catcher.take(letters);
        assert.notEqual(got, '');
        if (got !== 'done') assert.equal(catcher.take(letters), 'known', 'the same code again adds nothing');
      }
      assert.ok(read < lamp.pieces + 40, 'it ends');
    }
    extra += read - lamp.pieces;
    runs += 1;
    const { about, content: back } = await unpack(catcher.all);
    assert.deepEqual(about, { name: 'यात्रा.bin', size: n });
    assert.deepEqual(back, content);
  }
  assert.ok(extra / runs < 6, `${extra} more codes than pieces in ${runs} runs`);

  // Another thing begins: nothing of the first one is left.
  const one = new Lamp(await pack(Uint8Array.from(some(random, 5000, 256)), { name: 'one' }), SIZES.small.piece);
  const text = new TextEncoder().encode('चाबी गमले के नीचे है\n'.repeat(300));
  const all = await pack(text, { text: true });
  assert.ok(all.length < text.length / 4, 'text is made smaller first');
  const two = new Lamp(all, SIZES.small.piece);
  const catcher = new Catcher();
  for (let i = 0; i < 9; i += 1) catcher.take(one.next());
  assert.equal(catcher.have, 9);
  assert.deepEqual(catcher.about, { name: 'one', size: 5000 }, 'what is coming is known from its beginning');
  let got = '';
  while (got !== 'done') got = catcher.take(two.next());
  assert.equal(two.number, two.pieces);
  assert.deepEqual(catcher.about, { text: true, size: text.length });
  assert.deepEqual((await unpack(catcher.all)).content, text);
  catcher.clear();
  assert.equal(catcher.have + catcher.pieces, 0);

  // A code with one letter wrong, and one that is somebody else's.
  const letters = two.next();
  letters[100] = (letters[100] + 1) % 45;
  assert.equal(catcher.take(letters), '');
  assert.equal(catcher.take(lettersOf('HTTPS://EXAMPLE.ORG/')), '');
  assert.equal(catcher.take([]), '');

  // A whole that is not what was sent, and one that would unpack to more than it says.
  const bent = all.slice();
  bent[all.length - 1] ^= 1;
  assert.equal(await unpack(bent), null);
  const zeros = await pack(new Uint8Array(MOST), { name: 'zeros' });
  assert.ok(zeros.length < 4000);
  const lie = new TextEncoder().encode(JSON.stringify({ name: 'zeros', size: 999, packed: true }));
  const start = 34 + (zeros[32] << 8 | zeros[33]);
  const made = new Uint8Array([...new Uint8Array(32), lie.length >> 8, lie.length, ...lie, ...zeros.subarray(start)]);
  made.set(new Uint8Array(await crypto.subtle.digest('SHA-256', made.subarray(32))));
  assert.equal(await unpack(made), null);
}

/* ---------- The reader ---------- */

// What a camera with `side` pixels a side makes of a code: it fills `share` of the picture, tilted
// by `tilt` (sideways, up, round, in degrees), `soft` pixels out of focus, with `grain`, off the
// middle by `move` pixels, and through a lens that bends it by `bend`.
function seen({ cells, size }, { side = 480, share = 0.85, tilt = [0, 0, 0], soft = 0.7, grain = 5, move = [0, 0], bend = 0, random = numbers(3) } = {}) {
  const [a, b, c] = tilt.map((degrees) => degrees * Math.PI / 180);
  const across = [Math.cos(c) * Math.cos(a), Math.sin(c) * Math.cos(b), Math.sin(a)];
  const down = [-Math.sin(c) * Math.cos(a), Math.cos(c) * Math.cos(b), Math.sin(b)];
  const far = 1.2;
  const wide = share * side;
  let light = new Float32Array(side * side);
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      // The way back from a pixel to the screen: out of the lens, then along the line of sight.
      let px = x + 0.5 - side / 2 - move[0];
      let py = y + 0.5 - side / 2 - move[1];
      const out = 1 + bend * (px * px + py * py) / (side * side / 4);
      px *= out / wide;
      py *= out / wide;
      const m = [across[0] - px * across[2] / far, down[0] - px * down[2] / far, across[1] - py * across[2] / far, down[1] - py * down[2] / far];
      const whole = m[0] * m[3] - m[1] * m[2];
      const u = ((px * m[3] - py * m[1]) / whole + 0.5) * size;
      const v = ((py * m[0] - px * m[2]) / whole + 0.5) * size;
      const paper = u > -4 && v > -4 && u < size + 4 && v < size + 4;
      const dark = u >= 0 && v >= 0 && u < size && v < size && cells[Math.floor(v) * size + Math.floor(u)];
      light[y * side + x] = (paper ? dark ? 35 : 185 : 70) * (0.85 + 0.3 * x / side);
    }
  }
  // Out of focus: the mean of three by three, as often as it takes.
  for (let pass = 0; pass < Math.round(soft * soft * 1.5); pass += 1) {
    const next = light.slice();
    for (let y = 1; y < side - 1; y += 1) {
      for (let x = 1, at = y * side + 1; x < side - 1; x += 1, at += 1) {
        next[at] = (light[at - side - 1] + light[at - side] + light[at - side + 1] + light[at - 1] + light[at] + light[at + 1] + light[at + side - 1] + light[at + side] + light[at + side + 1]) / 9;
      }
    }
    light = next;
  }
  const data = new Uint8ClampedArray(side * side * 4);
  light.forEach((value, i) => data.fill(value + (random() + random() + random() - 1.5) * 2 * grain, i * 4, i * 4 + 3));
  return { data, width: side, height: side };
}

function readerTest() {
  const random = numbers(4);
  const versions = Object.values(SIZES).map(({ version }) => version);
  for (const { version, piece } of Object.values(SIZES)) {
    const kind = new CodeKind(version);
    const code = (letters = some(random, toLetters(new Uint8Array(piece + 15)).length, 45)) => ({ letters, ...kind.draw(letters) });
    const side = version > 20 ? 640 : 480;
    const views = [
      {},
      { tilt: [14, -9, 5], soft: 1, share: 0.65 },
      { tilt: [-12, 12, -8], grain: 9, share: 0.7 },
      { tilt: [0, 6, 92], bend: 0.03 },
      { tilt: [8, 0, 181], bend: -0.03, move: [18, -14], share: 0.7 },
      { tilt: [-18, 0, -30], share: 0.6 },
    ];
    for (const view of views) {
      const one = code();
      const found = new CodeReader(versions).read(seen(one, { side, ...view }));
      assert.deepEqual(found?.letters, one.letters, `version ${version} read in ${JSON.stringify(view)}`);
      assert.equal(found.size, kind.size);
    }

    // A hand that moves: each picture is a little further on, and only a part of it is looked at.
    const reader = new CodeReader(versions);
    for (let i = 0; i < 4; i += 1) {
      const one = code();
      const picture = seen(one, { side, tilt: [6 + 2 * i, -4, 3 * i], share: 0.7, move: [9 * i, 5 * i] });
      const from = i ? Math.floor(side * 0.06) : 0;
      const rest = side - from;
      const part = new Uint8ClampedArray(rest * rest * 4);
      for (let y = 0; y < rest; y += 1) part.set(picture.data.subarray(((y + from) * side + from) * 4, ((y + from) * side + side) * 4), y * rest * 4);
      const found = reader.read({ data: part, width: rest, height: rest, x: from, y: from, scale: 1 });
      assert.deepEqual(found?.letters, one.letters, `version ${version}, moved ${i} times`);
      // Where the lines between opposite corners cross is the middle of the code, however it is tilted.
      const [p, q, r, t] = found.corners;
      const along = ((q.x - p.x) * (t.y - q.y) - (q.y - p.y) * (t.x - q.x)) / ((r.x - p.x) * (t.y - q.y) - (r.y - p.y) * (t.x - q.x));
      const off = Math.hypot(p.x + along * (r.x - p.x) - side / 2 - 9 * i, p.y + along * (r.y - p.y) - side / 2 - 5 * i);
      assert.ok(off < 1.5, `where it lies in the whole picture: ${off.toFixed(2)} pixels off`);
    }

    // Taken while the code changed: it is seen where it is, and not read.
    const [old, next] = [code(), code()];
    const both = { size: old.size, cells: old.cells.map((cell, i) => (i < old.cells.length / 2 ? next.cells[i] : cell)) };
    const found = new CodeReader(versions).read(seen(both, { side }));
    assert.ok(found, 'it is seen');
    assert.equal(found.letters, null);
  }
  const wall = { size: 57, cells: new Uint8Array(57 * 57) };
  assert.equal(new CodeReader(versions).read(seen(wall)), null, 'a blank sheet is no code');
  const noise = { size: 57, cells: Uint8Array.from(some(random, 57 * 57, 2)) };
  assert.equal(new CodeReader(versions).read(seen(noise)), null, 'nor are dots without its corners');
}

export async function runLightTest() {
  codesTest();
  lettersTest();
  await piecesTest();
  readerTest();
  console.log('light ok');
}
