/**
 * ATONASHI — A voice that is not known again (Stage 53).
 *
 * People know a voice by its pitch and melody, and by the sound of the throat and mouth it comes
 * from. This keeps only what the words need: how loud each range of tones is, moment by moment. The
 * voice is then made anew from a hum and a hiss that belong to nobody: always the same pitch, and
 * ranges moved to where another mouth would have them, a little differently all the time. Pitch and
 * ranges are drawn by lot for each call. Nothing of the sound that came in is passed on.
 *
 * It makes a voice hard to recognise, not impossible: how somebody speaks, their accent and their
 * words, is still theirs. Tried on recordings of 40 people (December 2026), a program that knows
 * voices found the right one 98 times in 100 before and 15 times after, and about 40 times when it
 * was told how far the ranges had been moved.
 */

import { transform } from './fourier.js';

// A moment, in samples at 48 kHz, and how far it is to the next.
const SIZE = 1024;
const STEP = SIZE / 4;
// Ranges of tones, evenly by the ear, from LOW to HIGH hertz. Fewer of them hide more of who it is,
// and more words are misheard.
const RANGES = 20;
const LOW = 80;
const HIGH = 9000;
// The hum, in hertz, and how far it wavers.
const PITCH = [92, 168];
const WAVER = 0.012;
// By how much the ranges of the first tones of a vowel and those of the later ones are moved, both up
// or both down, or one vowel becomes another; and how much that changes while somebody speaks.
const MOVED = [1.12, 1.24];
const DRIFT = 0.03;
// Below the first the hum carries the voice, above the second the hiss.
const HUM_TO = 2800;
const HISS_FROM = 5200;
// So alike a voice is to itself one swing of the throat later, where it hums and not where it hisses.
const HISSES = 0.32;
const HUMS = 0.6;
const PITCHES = [70, 400];

const heard = (f) => 21.4 * Math.log10(1 + 0.00437 * f);
const tone = (e) => (10 ** (e / 21.4) - 1) / 0.00437;
const between = (v, from, to) => Math.min(1, Math.max(0, (v - from) / (to - from)));

export class Disguise {
  /** For sound at `rate` samples a second. `random` as Math.random. */
  constructor(rate, random = Math.random) {
    this.rate = rate;
    this.random = random;
    const lot = ([from, to]) => from + (to - from) * random();
    this.pitch = lot(PITCH);
    const way = random() < 0.5 ? 1 : -1;
    this.moves = [lot(MOVED) ** way, lot(MOVED) ** way];
    this.sways = Array.from({ length: 3 }, () => ({ at: random() * 6.28, by: (0.15 + 0.35 * random()) * 6.28 * STEP / rate }));
    this.window = Float64Array.from({ length: SIZE }, (_, i) => Math.sin(Math.PI * (i + 0.5) / SIZE) ** 2);
    // What a hum or a hiss of loudness 1 comes to in each tone, through the window.
    this.even = Math.sqrt(this.window.reduce((sum, w) => sum + w * w, 0));
    this.last = new Float64Array(SIZE);
    this.hum = new Float64Array(SIZE);
    this.hiss = new Float64Array(SIZE);
    this.out = new Float64Array(SIZE);
    this.fresh = new Float32Array(STEP);
    this.ready = new Float32Array(STEP);
    this.at = 0;
    this.swing = 0;
    const top = Math.min(HIGH, rate / 2);
    this.places = Float64Array.from({ length: RANGES + 2 }, (_, i) => tone(heard(LOW) + (heard(top) - heard(LOW)) * i / (RANGES + 1)));
    this.loud = new Float64Array(RANGES + 2);
    // Room to work in, made once: the audio thread has no time to tidy up.
    [this.re, this.im, this.power, this.voiceRe, this.voiceIm] = Array.from({ length: 5 }, () => new Float64Array(SIZE));
    // The window takes away some of a voice's likeness to itself, the later the more.
    this.re.set(this.window);
    this.look();
    this.fair = this.re.map((v) => this.re[0] / v);
  }

  // Of the sound in `re`: how loud each tone is, in `power`, and then, in `re`, how alike it is to
  // itself so many samples later.
  look() {
    const { re, im, power } = this;
    im.fill(0);
    transform(re, im);
    for (let i = 0; i < SIZE; i += 1) {
      re[i] = re[i] * re[i] + im[i] * im[i];
      im[i] = 0;
    }
    power.set(re);
    transform(re, im);
  }

  // Of a sound just looked at: whether it hums (1) or hisses (0), and how far apart the tones of the
  // hum are, in hertz.
  swings() {
    const { rate, re, fair } = this;
    const soonest = Math.floor(rate / PITCHES[1]);
    const latest = Math.min(SIZE / 2, rate / PITCHES[0]);
    let most = 0;
    for (let i = soonest; i < latest; i += 1) most = Math.max(most, re[i] * fair[i]);
    const hums = re[0] > 1e-9 ? between(most / re[0], HISSES, HUMS) : 0;
    if (!hums) return [0, 0];
    // It is as alike after two swings as after one.
    let i = soonest;
    while (re[i] * fair[i] < 0.85 * most) i += 1;
    while (re[i + 1] * fair[i + 1] > re[i] * fair[i]) i += 1;
    return [hums, rate / i];
  }

  /** Takes `input` and fills `output`, as many samples, with what came SIZE samples before it. */
  process(input, output) {
    for (let i = 0; i < output.length; i += 1) {
      this.fresh[this.at] = input ? input[i] : 0;
      output[i] = this.ready[this.at];
      this.at += 1;
      if (this.at === STEP) {
        this.at = 0;
        this.next();
      }
    }
  }

  next() {
    const { rate, window, last, hum, hiss, out, places, loud, power, re, im, voiceRe, voiceIm } = this;
    last.copyWithin(0, STEP);
    last.set(this.fresh, SIZE - STEP);
    for (const sway of this.sways) sway.at += sway.by;
    const swayed = (i, by) => 1 + by * Math.sin(this.sways[i].at);

    for (let i = 0; i < SIZE; i += 1) re[i] = last[i] * window[i];
    this.look();
    const [hums, apart] = this.swings();

    // How loud each range is: its tones, those near its middle counting most. It reaches as far as
    // the tones of the hum are apart, or they would stand out one by one, and with them the melody.
    const wide = rate / SIZE;
    for (let k = 1; k <= RANGES; k += 1) {
      const below = Math.max(places[k] - places[k - 1], apart, wide);
      const above = Math.max(places[k + 1] - places[k], apart, wide);
      let sum = 0;
      let weight = 0;
      for (let i = Math.max(1, Math.ceil((places[k] - below) / wide)); i * wide < places[k] + above; i += 1) {
        const off = i * wide - places[k];
        const w = 1 - (off < 0 ? -off / below : off / above);
        sum += w * power[i];
        weight += w;
      }
      loud[k] = Math.sqrt(sum / weight);
    }

    // A hum and a hiss of its own, both of loudness 1.
    hum.copyWithin(0, STEP);
    hiss.copyWithin(0, STEP);
    const pitch = this.pitch * swayed(0, WAVER);
    for (let i = SIZE - STEP; i < SIZE; i += 1) {
      this.swing += pitch / rate;
      hum[i] = 0;
      if (this.swing >= 1) {
        this.swing -= 1;
        hum[i] = Math.sqrt(rate / pitch);
      }
      hiss[i] = (this.random() - 0.5) * Math.sqrt(12);
    }
    // Both at once: the hum is the real part, the hiss the other.
    for (let i = 0; i < SIZE; i += 1) {
      re[i] = hum[i] * window[i];
      im[i] = hiss[i] * window[i];
    }
    transform(re, im);
    const [first, later] = [this.moves[0] * swayed(1, DRIFT), this.moves[1] * swayed(2, DRIFT)];
    voiceRe.fill(0);
    voiceIm.fill(0);
    for (let i = 1, k = 0; i < SIZE / 2; i += 1) {
      const f = i * wide;
      // Where in the voice that came in this tone's loudness is found.
      const moved = f / (first + (later - first) * between(f, 700, 1800));
      if (moved > places[RANGES] || moved < places[0]) continue;
      while (places[k + 1] < moved) k += 1;
      while (places[k] > moved) k -= 1;
      const how = loud[k] + (loud[k + 1] - loud[k]) * between(moved, places[k], places[k + 1]);
      const share = hums * (1 - 0.85 * between(f, HUM_TO, HISS_FROM));
      const [a, b] = [how / this.even * Math.sqrt(share), how / this.even * Math.sqrt(1 - share)];
      // The two are taken apart again by what is alike on both sides of the middle, and what is not.
      const [r, s, u, v] = [re[i], im[i], re[SIZE - i], im[SIZE - i]];
      const x = a * (r + u) / 2 + b * (s + v) / 2;
      const y = a * (s - v) / 2 - b * (r - u) / 2;
      // Back into sound by the same transform, which turns round the other way.
      voiceRe[i] = x;
      voiceIm[i] = -y;
      voiceRe[SIZE - i] = x;
      voiceIm[SIZE - i] = y;
    }
    transform(voiceRe, voiceIm);
    out.copyWithin(0, STEP);
    out.fill(0, SIZE - STEP);
    // Four windows lie over each other everywhere, and their squares come to one and a half.
    for (let i = 0; i < SIZE; i += 1) out[i] += voiceRe[i] * window[i] / SIZE / 1.5;
    for (let i = 0; i < STEP; i += 1) this.ready[i] = Math.max(-1, Math.min(1, out[i]));
  }
}
