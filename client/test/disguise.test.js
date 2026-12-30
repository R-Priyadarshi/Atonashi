/**
 * ATONASHI — A voice that is not known again (Stage 53, client/disguise.js)
 *
 * COVERS:
 * 1. Whoever speaks, high or low, comes out at the pitch that was drawn, and at that alone. Another
 *    call has another one.
 * 2. The melody of a voice is gone: it does not even show in how loud the ranges of tones are,
 *    where the tones of a high voice would pass through them one after the other.
 * 3. The tones of a mouth are moved, by what was drawn: all up or all down, those of the later part
 *    of a vowel by something else than those of the first.
 * 4. A hiss stays a hiss, a hum a hum, silence silence; each as loud as it came in, and never more
 *    than a sample can say.
 * 5. Nothing of the wave that came in is in what goes out.
 * 6. It comes a fiftieth of a second later, in pieces of whatever size the browser asks for, and
 *    for a microphone that gives nothing at all.
 */

import { Disguise } from '../disguise.js';
import { transform } from '../fourier.js';

const RATE = 48000;

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

// The same numbers each time.
function dice(seed) {
  let at = seed * 1_000_003;
  return () => {
    at = (Math.imul(at, 1664525) + 1013904223) >>> 0;
    return at / 2 ** 32;
  };
}

// A vowel: a hum of `pitch(t)` hertz, and the tones a mouth makes the loudest.
function vowel(seconds, pitch, mouth, rate = RATE) {
  const out = new Float32Array(seconds * rate);
  const phases = new Float64Array(60);
  for (let i = 0; i < out.length; i += 1) {
    const f = pitch(i / rate);
    for (let k = 1; k * f < 5000 && k < 60; k += 1) {
      phases[k] += (2 * Math.PI * k * f) / rate;
      const loud = mouth.reduce((sum, tone, n) => sum + 1 / (n + 1) / (1 + ((k * f - tone) / 90) ** 2), 0.01);
      out[i] += 0.12 * loud * Math.sin(phases[k] + k * k);
    }
  }
  return out;
}

function hiss(seconds, seed) {
  const next = dice(seed);
  return Float32Array.from({ length: seconds * RATE }, () => 0.2 * (next() - 0.5));
}

function through(disguise, input, piece = 128) {
  const out = new Float32Array(input.length);
  for (let i = 0; i + piece <= input.length; i += piece) disguise.process(input.subarray(i, i + piece), out.subarray(i, i + piece));
  return out;
}

const loudness = (x) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length);
const decibels = (a, b) => 20 * Math.log10(loudness(a) / loudness(b));

// How alike a sound is to itself so many samples later, and where the most.
function pitchOf(x, rate = RATE) {
  const from = x.subarray(x.length / 2, x.length / 2 + 4096);
  let best = { alike: 0, pitch: 0 };
  for (let lag = Math.floor(rate / 420); lag < rate / 60; lag += 1) {
    let [sum, a, b] = [0, 0, 0];
    for (let i = 0; i + lag < from.length; i += 1) {
      sum += from[i] * from[i + lag];
      a += from[i] ** 2;
      b += from[i + lag] ** 2;
    }
    const alike = sum / Math.sqrt(a * b || 1);
    // A sound is as alike two swings later: the first counts.
    if (alike > best.alike * 1.08) best = { alike, pitch: rate / lag };
  }
  return best;
}

// The loudest tone between `from` and `to`, without the comb of its hum.
function loudestTone(x, from, to) {
  const size = 1024;
  const sum = new Float64Array(size);
  for (let at = x.length / 4; at + size < x.length; at += size / 2) {
    const re = Float64Array.from({ length: size }, (_, i) => x[at + i] * Math.sin((Math.PI * (i + 0.5)) / size) ** 2);
    const im = new Float64Array(size);
    transform(re, im);
    for (let i = 0; i < size / 2; i += 1) sum[i] += re[i] * re[i] + im[i] * im[i];
  }
  const wide = RATE / size;
  const smooth = (i) => [-3, -2, -1, 0, 1, 2, 3].reduce((all, k) => all + (sum[i + k] || 0) * (4 - Math.abs(k)), 0);
  let best = 0;
  for (let i = Math.ceil(from / wide); i * wide < to; i += 1) if (smooth(i) > smooth(best || Math.ceil(from / wide))) best = i;
  return best * wide;
}

const MOUTH = [600, 2300];

function testPitch() {
  const pitches = new Set();
  for (const [seed, own] of [[1, 95], [2, 140], [3, 230], [4, 310]]) {
    const disguise = new Disguise(RATE, dice(seed));
    const { pitch, alike } = pitchOf(through(disguise, vowel(1, () => own, MOUTH)));
    assert(Math.abs(pitch / disguise.pitch - 1) < 0.03, `a voice of ${own} Hz comes out at ${pitch.toFixed(1)}, not at the ${disguise.pitch.toFixed(1)} that was drawn`);
    assert(alike > 0.7, `and hums (${alike.toFixed(2)})`);
    pitches.add(Math.round(disguise.pitch));
  }
  assert(pitches.size === 4, 'each call has a pitch of its own');

  const voices = Array.from({ length: 200 }, (_, seed) => new Disguise(RATE, dice(seed * 7919 + 1)));
  assert(voices.every((one) => one.pitch >= 92 && one.pitch <= 168), 'a pitch a person can have');
  const away = voices.flatMap((one) => one.moves).map((move) => Math.max(move, 1 / move));
  assert(Math.min(...away) >= 1.12 && Math.max(...away) <= 1.24, 'never moved by little, nor by so much that words are lost');
  assert(voices.every(({ moves: [first, later] }) => first !== later && first > 1 === later > 1), 'the parts of a vowel each by something else, and the same way');
  const up = voices.filter(({ moves: [first] }) => first > 1).length;
  assert(up > 70 && up < 130, `up as often as down (${up} of 200)`);
}

// By how many decibels the loudness of any range below 3000 hertz goes up and down while a voice of
// which all tones are as loud sings upwards.
function shown(disguise) {
  const input = vowel(2, (t) => 240 + 60 * t, []).map((v) => 20 * v);
  const piece = new Float32Array(256);
  const [least, most] = [new Float64Array(disguise.loud.length).fill(1e9), new Float64Array(disguise.loud.length)];
  for (let i = 0; i + 256 <= input.length; i += 256) {
    disguise.process(input.subarray(i, i + 256), piece);
    if (i > 9600) disguise.loud.forEach((v, k) => { least[k] = Math.min(least[k], v); most[k] = Math.max(most[k], v); });
  }
  const swing = [...most].map((v, k) => (v && disguise.places[k] < 3000 ? 20 * Math.log10(v / least[k]) : 0));
  return Math.max(...swing);
}

function testMelody() {
  // A question goes up at the end: what comes out does not.
  const disguise = new Disguise(RATE, dice(9));
  const sung = through(disguise, vowel(2, (t) => 110 + 90 * t, MOUTH));
  const [early, late] = [sung.subarray(0, RATE), sung.subarray(RATE)].map((part) => pitchOf(part).pitch);
  assert(Math.abs(early / late - 1) < 0.04, `the pitch stays: ${early.toFixed(1)} and ${late.toFixed(1)}`);

  const open = new Disguise(RATE, dice(5));
  const { swings } = open;
  open.swings = function without() { return [swings.call(this)[0], 0]; };
  const [hidden, told] = [shown(new Disguise(RATE, dice(5))), shown(open)];
  assert(told > 10, `the measure sees a melody where it shows (${told.toFixed(1)} dB)`);
  assert(hidden < 4, `it does not show in what is kept (${hidden.toFixed(1)} dB)`);
}

function testMouth() {
  for (const moves of [[1.12, 1.24], [1.24, 1.12], [0.81, 0.89], [0.89, 0.81]]) {
    const disguise = new Disguise(RATE, dice(6));
    disguise.moves = moves;
    const out = through(disguise, vowel(2, () => 120, MOUTH));
    const [first, later] = [loudestTone(out, 350, 1100), loudestTone(out, 1500, 3400)];
    // As near as the ranges are wide, and as it drifts.
    assert(Math.abs(first / (MOUTH[0] * moves[0]) - 1) < 0.13, `the first tone of a vowel at ${first.toFixed(0)}, moved by ${moves[0]}`);
    assert(Math.abs(later / (MOUTH[1] * moves[1]) - 1) < 0.07, `the later one at ${later.toFixed(0)}, moved by ${moves[1]}`);
  }
  // How far the tones of a hum are apart is known: never less than they are, or they would show.
  for (const own of [96, 130, 210, 320]) {
    const disguise = new Disguise(RATE, dice(6));
    through(disguise, vowel(0.3, () => own, MOUTH));
    disguise.re.set(disguise.last.map((v, i) => v * disguise.window[i]));
    disguise.look();
    const [hums, apart] = disguise.swings();
    assert(hums > 0.5 && apart > own * 0.97 && apart < own * 1.22, `a hum of ${own} hertz: ${apart.toFixed(0)} apart (${hums.toFixed(2)})`);
  }
}

function testKinds() {
  const spoken = vowel(1, () => 130, MOUTH);
  const sharp = hiss(1, 5);
  const after = (x) => x.subarray(4800);
  const hum = through(new Disguise(RATE, dice(3)), spoken);
  assert(Math.abs(decibels(after(hum), after(spoken))) < 1.5, `a vowel is as loud as it was (${decibels(after(hum), after(spoken)).toFixed(1)} dB)`);
  const s = through(new Disguise(RATE, dice(3)), sharp);
  assert(pitchOf(s).alike < 0.35, `a hiss does not hum (${pitchOf(s).alike.toFixed(2)})`);
  // What is above the tones that are kept is let go.
  assert(decibels(after(s), after(sharp)) > -9 && decibels(after(s), after(sharp)) < 1, `a hiss is about as loud (${decibels(after(s), after(sharp)).toFixed(1)} dB)`);
  const still = through(new Disguise(RATE, dice(3)), new Float32Array(RATE));
  assert(loudness(still) < 1e-6, 'silence stays silence');
  const shouted = through(new Disguise(RATE, dice(3)), spoken.map((v) => Math.sign(v)));
  assert(shouted.every((v) => Math.abs(v) <= 1 && Number.isFinite(v)), 'a shout stays within what a sample can say');
}

function testNothingPassedOn() {
  // The most any piece of what goes out is like any piece of what came in.
  const alike = (input, out) => {
    const size = 8192;
    const [re, im, other, zero] = Array.from({ length: 4 }, () => new Float64Array(size));
    for (let i = 0; i < size / 2; i += 1) {
      re[i] = out[RATE / 2 + i];
      other[i] = input[RATE / 2 - 1024 + i];
    }
    const whole = Math.sqrt(re.reduce((s, v) => s + v * v, 0) * other.reduce((s, v) => s + v * v, 0));
    transform(re, im);
    transform(other, zero);
    for (let i = 0; i < size; i += 1) [re[i], im[i]] = [re[i] * other[i] + im[i] * zero[i], im[i] * other[i] - re[i] * zero[i]];
    transform(re, im);
    return re.reduce((most, v) => Math.max(most, Math.abs(v)), 0) / size / whole;
  };
  const sharp = hiss(1, 8);
  const spoken = vowel(1, (t) => 118 + 25 * Math.sin(9 * t), MOUTH);
  assert(alike(sharp, sharp) > 0.6, 'the measure knows a wave again');
  assert(alike(sharp, through(new Disguise(RATE, dice(2)), sharp)) < 0.1, 'nothing of the wave of a hiss');
  assert(alike(spoken, through(new Disguise(RATE, dice(2)), spoken)) < 0.3, 'nor of a vowel');
}

function testTime() {
  const input = new Float32Array(RATE);
  input.set(hiss(0.05, 3), 12000);
  const out = through(new Disguise(RATE, dice(1)), input);
  let [sum, weight] = [0, 0];
  out.forEach((v, i) => {
    sum += v * v * i;
    weight += v * v;
  });
  const late = sum / weight - 12000 - 0.025 * RATE;
  assert(Math.abs(late - 1024) < 200, `it comes ${late.toFixed(0)} samples later`);
  const [a, b] = [128, 480].map((piece) => through(new Disguise(RATE, dice(1)), input, piece).subarray(0, 40000));
  assert(a.every((v, i) => v === b[i]), 'the same in pieces of any size');
  const disguise = new Disguise(RATE, dice(1));
  const none = new Float32Array(128).fill(1);
  for (let i = 0; i < 20; i += 1) disguise.process(undefined, none);
  assert(none.every((v) => v === 0), 'silence of a microphone that gives nothing');
  for (const rate of [16000, 44100]) {
    const one = new Disguise(rate, dice(5));
    const { pitch } = pitchOf(through(one, vowel(2, () => 200, [500], rate)), rate);
    assert(Math.abs(pitch / one.pitch - 1) < 0.04, `the pitch that was drawn at ${rate} samples a second too: ${pitch.toFixed(1)} for ${one.pitch.toFixed(1)}`);
  }
}

export async function runDisguiseTest() {
  testPitch();
  testMelody();
  testMouth();
  testKinds();
  testNothingPassedOn();
  testTime();
  console.log('PASS: a voice that is not known again (the pitch drawn, the mouth moved, nothing of the own wave)');
}
