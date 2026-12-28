/**
 * ATONASHI — No howl between two devices in one room (Stage 52)
 *
 * With two devices of a call in one room, what one plays the other's microphone hears and sends
 * back: a voice comes round again and again, and in the end it howls. The browser takes away only
 * what its own device plays. But such a sound gives itself away with the first words. It comes
 * again after the same time, always, which nothing people say does; and a howl is steadier than any
 * voice or instrument. Then it is turned down, as far as it needs and no further, and up again once
 * the devices are apart.
 *
 * Each device listens to what it plays of another and turns that down. On an iPhone a page cannot,
 * and one from before this stage does not: then the device that sends listens to its microphone
 * and turns down what it sends (microphone.js). Nothing of it is kept but the last two seconds,
 * which the browser holds for the page.
 */

// Two seconds of sound, at a rate that is enough for a voice.
const RATE = 4000;
const SIZE = 8192;
const LOOK_MS = 500;
// As much as a browser gives at a time.
const EAR = 32768;
// How long a sound takes from one device to the other and back. Before the EARLIEST, any sound is
// still like itself.
const EARLIEST = 0.075 * RATE;
const SOONEST = 0.1 * RATE;
const LATEST = 0.9 * RATE;
// Before this much was heard nothing can be told, nor before so many times as long as it takes to
// come round: LONGER, or where one has to be CERTAIN.
const ENOUGH = 0.8 * RATE;
const LONGER = 1.6;
const CERTAIN = 2.5;
// It is evened out in pieces of 32 ms. Of their tones, 31 Hz apart, the LOWEST are left out: a
// small loudspeaker plays none of them. One this much softer than the whole says little.
const PIECE = 128;
const LOWEST = 8;
const FAINT = 0.6;
// The louder a sound comes round, the more alike it is to what it was so much earlier. A voice alone
// is no more alike than LEFT. What comes after the same time, to WITHIN, look after look, is ADDED
// up to so much.
const LEFT = 0.15;
const ADDED = 0.28;
const WITHIN = 0.005 * RATE;
// Walls send it back a little later as well, but nothing comes BEFORE it. A held note is alike there
// too, in more places than a FEW: that counts only from MUCH on, more than an instrument is for long.
const BEFORE = 0.1 * RATE;
const FEW = 3;
const MUCH = 0.45;
// How far ABOUT the time it is known to take it may still come.
const ABOUT = 0.025 * RATE;
// It is turned down until it is only as alike as LEFT, or to the LEAST. Up again it goes QUICKLY,
// but SLOWLY while a TRACE of it still comes round.
const LEAST = 0.002;
const QUICKLY = 1.3;
const SLOWLY = 1.03;
const TRACE = 0.08;
// The third time nothing is played for a moment: a howl is gone then, but a beat or a tone that
// repeats by itself is not. That is left alone from then on where it is NEARLY all there is, unless
// it gets so much LOUDER.
const NEARLY = 0.7;
const LOUDER = 2;
// Soft for so many looks: then it is said.
const SOFT = 0.6;
const LOOKS = 5;

const turns = Float64Array.from({ length: SIZE / 2 }, (_, i) => (2 * Math.PI * i) / SIZE);
const COS = turns.map(Math.cos);
const SIN = turns.map(Math.sin);
const RISE = Float64Array.from({ length: PIECE }, (_, i) => Math.sin((Math.PI * (i + 0.5)) / PIECE));

// The Fourier transform of these values, SIZE of them or fewer, in place.
function transform(re, im) {
  const size = re.length;
  for (let i = 1, j = 0; i < size; i += 1) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let half = 1; half < size; half *= 2) {
    for (let k = 0; k < half; k += 1) {
      const c = COS[(k * SIZE) / 2 / half];
      const s = SIN[(k * SIZE) / 2 / half];
      for (let a = k; a < size; a += 2 * half) {
        const b = a + half;
        const x = re[b] * c + im[b] * s;
        const y = im[b] * c - re[b] * s;
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
    }
  }
}

// The last `n` of these samples with every tone of every moment as loud as the next, so that in the
// pauses of a voice what comes back of it counts as much as the voice does.
function evened(sound, n, faint) {
  const out = new Float64Array(SIZE);
  for (let at = SIZE - n; at + PIECE <= SIZE; at += PIECE / 2) {
    const re = RISE.map((x, i) => x * sound[at + i]);
    const im = new Float64Array(PIECE);
    transform(re, im);
    for (let i = 0; i < PIECE; i += 1) {
      const loud = Math.min(i, PIECE - i) < LOWEST ? Infinity : Math.sqrt(re[i] * re[i] + im[i] * im[i]) + faint;
      re[i] /= loud;
      im[i] /= -loud;
    }
    transform(re, im);
    for (let i = 0; i < PIECE; i += 1) out[at + i] += re[i] * RISE[i];
  }
  return out;
}

/**
 * Whether the last `n` of these samples come round: how `alike` they are, up to 1, to what they were
 * some time earlier, where that is most; so many samples `after`; whether that stands `alone`, with
 * hardly anything before it; how `loud` they are; and how alike they are `about` any other time.
 * Null where hardly anything is heard.
 */
export function cameRound(sound, n = SIZE) {
  let power = 0;
  for (let i = SIZE - n; i < SIZE; i += 1) power += sound[i] * sound[i];
  if (power < n * 1e-6) return null;
  const re = evened(sound, n, Math.sqrt(power / n) * FAINT);
  const im = new Float64Array(SIZE);
  transform(re, im);
  for (let i = 0; i < SIZE; i += 1) {
    re[i] = re[i] * re[i] + im[i] * im[i];
    im[i] = 0;
  }
  transform(re, im);
  // The longer after, the less there is to compare.
  const alike = (after) => (after * LONGER <= n ? Math.min(1, ((re[after] / re[0]) * n) / (n - after)) : 0);
  const most = (from, to) => {
    let after = from;
    for (let i = from; i < to; i += 1) if (alike(i) > alike(after)) after = i;
    return after;
  };
  let after = most(SOONEST, LATEST);
  const top = alike(after);
  let before = 0;
  for (let i = Math.max(EARLIEST, after - BEFORE); i < after - WITHIN / 4; i += 1) if (alike(i) > top / 2) before += 1;
  const alone = before < FEW;
  // What comes round again and again is alike after twice the time as well, or three times.
  for (let part = 2, long = after; alone && long / part > SOONEST; part += 1) {
    const at = Math.round(long / part);
    const sooner = most(at - WITHIN / 2, at + WITHIN / 2);
    if (alike(sooner) > top / 2) after = sooner;
  }
  return {
    after,
    alike: top,
    alone,
    loud: Math.sqrt(power / n),
    about: (time) => alike(most(time - ABOUT, time + ABOUT)),
  };
}

const heard = new Float32Array(EAR);

export class Howl {
  /** `turn` is called with how loud the sound may go on, up to 1, each time that changes. */
  constructor(turn = () => {}) {
    this._turn = turn;
    this._ears = [];
    this.times = 1;
    /** Whether it has to stay soft: another device is near. */
    this.near = false;
    // It is known to come round so many samples after.
    this._after = 0;
    // So much speaks for that, or for the time seen last.
    this._added = 0;
    this._seen = 0;
    // Turned down so often since it was as loud as it is, and so often in a row; and so alike it was
    // the last time.
    this._downs = 0;
    this._row = 0;
    this._was = 0;
    // How loud it goes on after the moment in which nothing is played.
    this._then = 0;
    // It repeats by itself after so many samples, and is so loud then.
    this._self = 0;
    this._loud = 0;
    // Soft for so many looks.
    this._soft = 0;
  }

  /** Listens to `source` from here on, a node of the page's sound `ctx`. */
  listen(ctx, source) {
    this.stop();
    this._source = source;
    // An ear holds the last two thirds of a second or less: what came before reaches others late.
    let ears = 4;
    while ((SIZE / ears) * (ctx.sampleRate / RATE) > EAR) ears *= 2;
    for (let i = 0; i < ears; i += 1) {
      const late = (i * SIZE) / ears / RATE;
      const wait = new DelayNode(ctx, { maxDelayTime: late + 1, delayTime: late });
      const ear = new AnalyserNode(ctx, { fftSize: EAR });
      source.connect(wait).connect(ear);
      this._ears.push({ wait, ear });
    }
    this._since = ctx.currentTime;
    this._looks = setInterval(() => this._look(ctx), LOOK_MS);
  }

  stop() {
    clearInterval(this._looks);
    for (const { wait } of this._ears) this._source.disconnect(wait);
    this._ears = [];
  }

  /** The largest sample of the last moment. */
  get peak() {
    if (!this._ears.length) return 0;
    this._ears[0].ear.getFloatTimeDomainData(heard);
    return heard.subarray(EAR * 0.75).reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
  }

  /** So many samples have to be heard before a look says anything. */
  get needs() {
    return Math.min(SIZE, Math.max(ENOUGH, this._after * (this._then || this._loud ? CERTAIN : LONGER)));
  }

  _look(ctx) {
    const n = Math.min(SIZE, Math.floor((ctx.currentTime - this._since) * RATE));
    if (n < this.needs) return;
    const sound = new Float64Array(SIZE);
    const step = ctx.sampleRate / RATE;
    const part = SIZE / this._ears.length;
    this._ears.forEach(({ ear }, i) => {
      ear.getFloatTimeDomainData(heard);
      for (let ago = 1; ago <= part; ago += 1) {
        const from = Math.floor(EAR - ago * step);
        const to = Math.floor(EAR - (ago - 1) * step);
        let sum = 0;
        for (let j = from; j < to; j += 1) sum += heard[j];
        sound[SIZE - i * part - ago] = sum / (to - from);
      }
    });
    // What was played until it was turned down is on its way for as long as it takes: how it is
    // since is heard only after that.
    if (this.next(cameRound(sound, n))) this._since = ctx.currentTime + this._after / RATE;
  }

  /** Goes by what a look has found; true if what was heard so far says nothing any more. */
  next(found) {
    if (this._then) {
      const itself = !!found && found.alike > Math.max(LEFT, this._was / 2);
      if (itself) {
        this._after = found.after;
        this._self = found.after;
        this._loud = found.loud;
        this._downs = 0;
      }
      // Where another device was near a moment ago, it goes up bit by bit all the same.
      this._set(itself && !this.near ? 1 : this._then);
      this.near = !itself;
      this._then = 0;
      this._row = 0;
      return true;
    }
    if (!found) return false;
    const { after, alike, alone, loud, about } = found;
    // What repeats by itself is left alone, as long as it goes on.
    if (this._loud && about(this._self) < LEFT) this._loud = 0;
    const itself = loud < this._loud * LOUDER && about(this._self) > alike * NEARLY;
    // A return speaks for itself, and has to come after the same time each look. What is alike all
    // around only speaks as far as it goes above MUCH.
    const same = !alone || Math.abs(after - this._seen) <= WITHIN;
    const says = alone ? alike : alike - MUCH;
    this._added = !itself && says > (alone ? LEFT : 0) ? says + (same ? this._added : 0) : 0;
    this._seen = after;
    const comes = this._added > ADDED;
    const known = this.times < 1 && !itself ? about(this._after) : 0;
    if (comes || known > LEFT) {
      this._was = Math.max(comes ? alike : 0, known);
      if (comes) this._after = after;
      this._added = 0;
      this._downs += 1;
      this._row += 1;
      const times = Math.max(LEAST, this.times * (LEFT / this._was) ** this._row);
      if (this._downs === 3 || this._row === 3) this._then = times;
      this._set(this._then ? 0 : times);
      return true;
    }
    this._row = 0;
    this._set(Math.min(1, this.times * (known > TRACE ? SLOWLY : QUICKLY)));
    if (this.times === 1) this._downs = 0;
    this._soft = this.times < SOFT ? this._soft + 1 : 0;
    this.near = this.times < 1 && (this.near || this._soft > LOOKS);
    return false;
  }

  _set(times) {
    if (times === this.times) return;
    this.times = times;
    this._turn(times);
  }
}

// On an iPhone only the person sets how loud a page plays: what the page sets is taken back as soon
// as its code has run.
const player = typeof Audio === 'function' ? new Audio() : null;
if (player) player.volume = 0.5;

/** Whether this page can set how loud it plays. To be asked once the page is running, not before. */
export const canTurnDown = () => !!player && player.volume === 0.5;
