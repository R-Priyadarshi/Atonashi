/**
 * ATONASHI — The microphone (Stage 52)
 *
 * What a call and a recording take from this device's microphone: how the browser is asked for
 * it, how loud it goes on, whether anything comes from it at all, whether another voice is made of
 * it on the way (Stage 53, disguise.js), and what to tell the person when it, or the camera, cannot
 * be had.
 *
 * A browser asked to keep a voice at one loudness may do so by turning down the microphone of the
 * whole device: Chrome and those built on it do on a computer, never turn it up again, and leave
 * it so after the page is closed. The next call, in any app, is then hardly heard. Nothing done
 * here outlasts the page, so there the browser is not asked, and the page evens the voice out.
 */

import { Disguise } from './disguise.js';
import { Howl } from './howl.js';
import { holdSound } from './live-relay.js';
import { listen } from './thread.js';

const { userAgent = '', maxTouchPoints = 0 } = globalThis.navigator || {};
const ON_AN_IPHONE = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
const ON_A_PHONE = ON_AN_IPHONE || /Android|Mobile/.test(userAgent);
/** Whether a voice is listened to only so that it is seen. An iPhone's sound is left alone where nothing needs it. */
export const SHOWS_VOICE = !ON_AN_IPHONE;
const TURNS_DEVICE_DOWN = !ON_A_PHONE && /Chrome\//.test(userAgent);
const NOT_DISGUISED = 'Your voice cannot be changed in this browser, so none of it is sent.';

export const MICROPHONE = Object.freeze({ echoCancellation: true, noiseSuppression: true, autoGainControl: !TURNS_DEVICE_DOWN });

/** What to tell the person when the browser gives no `device`: 'camera', 'microphone' or both. */
export function whyNot(error, device) {
  const name = error && error.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return `The browser was not allowed to use the ${device}. Allow it in the site’s settings, then try again.`;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return `This device has no ${device} the browser can use.`;
  if (name === 'NotReadableError') return `The ${device} is in use by another app. Close it there, then try again.`;
  return `The ${device} could not be started.`;
}

/* ---------- How loud a voice goes on ---------- */

// The loudest of a voice is brought to LOUD, by MOST at most, and what is heard between its words
// to no more than HUSH. Loudness here is the largest sample of a look, one every LOOK_MS.
const LOUD = 0.3;
const MOST = 40;
const HUSH = 0.01;
const LOOK_MS = 100;
// Less than this is nothing: a voice in a microphone that is turned down all the way.
const HEARD = 0.001;
// A voice is taken to be this loud until it is heard, and is found out in its first FIRST_LOOKS.
const AT_FIRST = 0.1;
const FIRST_LOOKS = 10;
// It is as loud as the loudest of this many looks at it, for what comes after a word may be its echo:
// from the walls, or from the loudspeaker of the other device where both are in one room.
const LATELY = 25;
// The part of what this device plays that its microphone may still hear, with the echo taken away.
const LEFT_OVER = 0.1;

export class Loudness {
  /** `most`: how many times as loud at the most. */
  constructor(most = MOST) {
    this._most = most;
    this._voice = AT_FIRST;
    this._looks = 0;
    this._lately = [];
    this._played = 0;
    this._hush = Infinity;
  }

  /** How many times as loud the voice is to go on, after a look at it while `played` was heard. */
  next(peak, played = 0) {
    // The quietest of late, which a pause between two words is enough for: often nothing at all,
    // where the browser takes noise away.
    this._hush = Math.min(Math.max(peak, HUSH / this._most), this._hush * 1.03);
    // It is heard here a moment later than it is played, and dies away in the room.
    this._played = Math.max(played, this._played * 0.7);
    if (peak > HEARD && peak > this._hush * 4 && peak > this._played * LEFT_OVER) {
      this._looks += 1;
      // A cough or a door is over before it counts for much; a louder voice stays.
      this._lately = [...this._lately, Math.min(peak, this._voice * 1.6)].slice(-LATELY);
      this._voice = Math.max(...this._lately, this._voice * (this._looks > FIRST_LOOKS ? 0.96 : 0.8));
    }
    return Math.min(LOUD / this._voice, Math.max(1, HUSH / this._hush));
  }
}

/* ---------- Another voice ---------- */

// What disguises a voice on the browser's audio thread, where a busy page leaves no gaps in it, is a
// file that belongs to one sound of the page and so cannot be fetched ahead. It has this long to come.
const FILE_MS = 3000;
// Where it does not, as without internet, the page does the same, so many samples at a time.
const AT_ONCE = 2048;

/** A node that makes another voice of what goes into it; `failed` is called if it no longer can. */
async function disguiser({ ctx, load }, failed) {
  try {
    const late = new Promise((resolve, reject) => { setTimeout(reject, FILE_MS); });
    await Promise.race([load(new URL('./disguise-worklet.js', import.meta.url)), late]);
    const node = new AudioWorkletNode(ctx, 'atonashi-disguise', { channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1] });
    node.onprocessorerror = failed;
    return node;
  } catch {
    const voice = new Disguise(ctx.sampleRate);
    const node = ctx.createScriptProcessor(AT_ONCE, 1, 1);
    node.onaudioprocess = ({ inputBuffer, outputBuffer }) => voice.process(inputBuffer.getChannelData(0), outputBuffer.getChannelData(0));
    return node;
  }
}

/* ---------- The microphone ---------- */

export class Microphone {
  /**
   * To be called in a press, as browsers start a page's sound only from one. `ask` gets the
   * browser's stream, and what it throws is thrown here. `onchange` is called when the
   * microphone is muted or turned on again in the device's settings, once something has come from
   * it, when the device is gone, and when its voice was `disguised` or no longer is. `played` says
   * how loud what this device plays is at the moment, `most` how many times as loud a soft voice may
   * go on, and `seen` that the person is shown how loud it is (loudness()).
   */
  static async open(ask, options = {}) {
    const { disguised = false, seen = false } = options;
    // A phone has no volume for it that could be all the way down, and is only listened to where
    // the call needs it (guard, disguise) or it is seen; nor is it where the page can have no sound
    // of its own.
    let sound = null;
    try {
      if (!ON_A_PHONE || disguised || seen) sound = holdSound();
    } catch {}
    try {
      return new Microphone(await ask(), sound, options);
    } catch (error) {
      if (sound) sound.release();
      throw error;
    }
  }

  /** In place of one that cannot be had, and `why`: the person still hears and sees the others. */
  static none(why) {
    return Object.assign(new Microphone(new MediaStream()), { why });
  }

  constructor(stream, sound = null, { onchange = () => {}, played = () => 0, disguised = false, most, seen = false } = {}) {
    const [own] = stream.getAudioTracks();
    this.stream = stream;
    this._sound = sound;
    this._onchange = onchange;
    this._played = played;
    this._loudness = new Loudness(most);
    this._howl = null;
    // Whether what is sent goes through the page, which can make it louder or softer, or another.
    this._through = TURNS_DEVICE_DOWN || disguised;
    this._changer = null;
    this._seen = seen;
    this._level = null;
    /** Whether another voice is made of it. Then nothing of the own one leaves this device. */
    this.disguised = disguised;
    /**
     * What is sent or recorded of it, or null, and `why` nothing is. Another one once it goes
     * through the page, or its voice is disguised or no longer is.
     */
    this.track = disguised ? null : own || null;
    this.why = '';
    /** Whether anything has come from it yet. */
    this.heard = !sound;
    if (!own) return;
    this._take(own);
    if (sound) this._listen();
    else if (disguised) this.why = NOT_DISGUISED;
  }

  _take(track) {
    this._own = track;
    track.onmute = this._onchange;
    track.onunmute = this._onchange;
    track.onended = this._onchange;
  }

  /** Muted in the device's settings, where the browser tells. */
  get muted() {
    return !!this._own && this._own.muted;
  }

  /** Unplugged, or taken back by the browser. */
  get gone() {
    return !!this._own && this._own.readyState === 'ended';
  }

  /** How far it swings a line at this moment, 0 to 1 (thread.js); 0 where the page does not listen to it. */
  loudness() {
    if (!this._source) return 0;
    this._level ||= listen(this._sound.ctx, this._source);
    return this._level.now();
  }

  /** Whether it is turned down because it comes back from another device near this one. */
  get near() {
    return !!this._howl && this._howl.near;
  }

  /** Whether it is turned down here if it does (howl.js): another device in the call cannot. */
  guard(on) {
    if (on === !!this._howl || !this._own) return;
    if (this._howl) this._howl.stop();
    this._howl = null;
    if (!on) return;
    try {
      // The page may turn its sound on without a press while it has the microphone.
      this._sound ||= holdSound();
    } catch {
      return;
    }
    this._howl = new Howl();
    if (this._source) this._howl.listen(this._sound.ctx, this._source);
    else this._listen();
  }

  turn(on) {
    if (this._own) this._own.enabled = on;
  }

  /** Makes another voice of it from this moment on, or no longer does. */
  disguise(on) {
    if (on === this.disguised) return;
    this.disguised = on;
    if (!this._own) return;
    if (!this._through) {
      // It went out as it comes. Whoever has it hears no more of it: another takes its place.
      const own = this._own;
      this._take(own.clone());
      own.enabled = false;
      this._through = true;
    }
    try {
      this._sound ||= holdSound();
    } catch {}
    this._listen();
    this._onchange();
  }

  _listen() {
    this._letGo();
    this.why = '';
    try {
      const { ctx } = this._sound;
      const source = ctx.createMediaStreamSource(new MediaStream([this._own]));
      const ear = new AnalyserNode(ctx, { fftSize: 8192 });
      source.connect(ear);
      this._source = source;
      const louder = this._through ? new GainNode(ctx, { gain: this._howl ? this._howl.times : 1 }) : null;
      if (louder) {
        const out = ctx.createMediaStreamDestination();
        // What comes out too loud before the next look is held down.
        const held = source.connect(louder)
          .connect(new DynamicsCompressorNode(ctx, { threshold: -6, knee: 0, ratio: 20, attack: 0.002, release: 0.1 }));
        [this.track] = out.stream.getAudioTracks();
        if (this.disguised) this._change(ctx, held, out);
        else held.connect(out);
      }
      if (this._howl) this._howl.listen(ctx, source);
      this._looks = setInterval(() => this._look(ctx, ear, louder), LOOK_MS);
    } catch {
      // It goes on as it comes, or not at all.
      this.track = this.disguised ? null : this._own;
      if (this.disguised) this.why = NOT_DISGUISED;
      this.heard = true;
      this._stopListening();
    }
  }

  // What makes another voice of it stands between `held` and `out`. Until it is there, nothing goes.
  async _change(ctx, held, out) {
    const [track] = out.stream.getAudioTracks();
    const cannot = () => {
      if (this.track !== track) return;
      this.track = null;
      this.why = NOT_DISGUISED;
      this._onchange();
    };
    try {
      const changer = await disguiser(this._sound, cannot);
      if (this.track !== track) return;
      this._changer = changer;
      held.connect(changer).connect(out);
    } catch {
      cannot();
    }
  }

  _look(ctx, ear, louder) {
    const samples = new Float32Array(ear.fftSize);
    ear.getFloatTimeDomainData(samples);
    const peak = samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);
    let times = this._howl ? this._howl.times : 1;
    if (times < 1 && !louder) {
      // From here on it goes through the page, for only there it can be turned down.
      this._through = true;
      this._listen();
      this._onchange();
      return;
    }
    if (louder && this._own.enabled) {
      if (TURNS_DEVICE_DOWN) times *= this._loudness.next(peak, this._played());
      louder.gain.setTargetAtTime(times, ctx.currentTime, times < louder.gain.value ? 0.03 : 0.25);
    }
    if (!this.heard && peak >= HEARD) {
      this.heard = true;
      this._onchange();
    }
    if (this.heard && !louder && !this._howl && !this._seen) this._stopListening();
  }

  _letGo() {
    clearInterval(this._looks);
    if (this._howl) this._howl.stop();
    if (this._source) this._source.disconnect();
    this._source = null;
    this._level = null;
    if (this._changer) {
      this._changer.disconnect();
      this._changer.onaudioprocess = null;
      this._changer.port?.postMessage(0);
    }
    this._changer = null;
  }

  _stopListening() {
    if (!this._sound) return;
    this._letGo();
    this._howl = null;
    this._sound.release();
    this._sound = null;
  }

  close() {
    for (const track of [...this.stream.getTracks(), this._own, this.track]) if (track) track.stop();
    this.track = null;
    this._stopListening();
  }
}
