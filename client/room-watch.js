/**
 * ATONASHI — Watch a room (Stage 53)
 *
 * A device left in a room shows it to another one, live: a baby asleep, a pet, the door. It is a
 * call (app.js) that goes one way, and always begun on the device that stays there, so that nobody
 * turns on a camera from afar. Here is what belongs to it alone: the sheet in which the camera is
 * pointed, the dark screen while it watches, and, for the one who watches, an ear that tells when it
 * gets loud. Nothing of it is recorded on either device.
 */

import { englishText } from './i18n.js';
import { whyNot } from './microphone.js';
import { beat, unbeat } from './live-relay.js';

// How long the dark screen shows its note after a touch.
const LIT_MS = 12 * 1000;

/** The dialog in index.html (#room-sheet), on the device that is to stay in the room. */
export class RoomSheet {
  /** `camera(facing)` asks for one; `start(track, facing)` begins, with the camera's track or null. */
  constructor(root, { camera, start, onState = () => {} }) {
    const $ = (id) => root.querySelector(`#${id}`);
    this.root = root;
    this.ask = camera;
    this.onState = onState;
    this.preview = $('room-preview');
    this.stage = $('room-stage');
    this.status = $('room-status');
    this.withPicture = $('room-picture');
    this.flipBtn = $('room-flip');
    this.startBtn = $('room-start');
    this.facing = 'environment';
    this.track = null;
    this.off = false;
    this.turn = 0;
    this.opener = null;

    this.withPicture.onchange = () => this.look();
    this.flipBtn.onclick = () => {
      this.facing = this.facing === 'user' ? 'environment' : 'user';
      this.look();
    };
    this.startBtn.onclick = () => {
      if (this.off) {
        this.look();
        return;
      }
      const { track, facing } = this;
      this.track = null;
      this.close();
      start(track, facing);
    };
    $('room-close').onclick = () => this.close();
    root.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      // This Esc closes the sheet; it is not a quick exit.
      event.preventDefault();
      this.close();
    });
    root.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.close();
    });
  }

  get isOpen() {
    return this.root.open;
  }

  show(opener) {
    if (this.isOpen) return;
    this.opener = opener || null;
    this.root.showModal();
    this.look();
  }

  close() {
    if (!this.isOpen) return;
    this.turn += 1;
    this.letGo();
    this.root.close();
    this.onState('closed');
    if (this.opener && this.opener.isConnected) this.opener.focus();
  }

  // The camera as it will see the room, or none.
  async look() {
    this.turn += 1;
    const { turn } = this;
    this.letGo();
    const wanted = this.withPicture.checked;
    this.stage.hidden = !wanted;
    this.stage.dataset.state = 'starts';
    this.flipBtn.hidden = true;
    this.off = false;
    this.startBtn.textContent = 'Start';
    this.startBtn.disabled = wanted;
    this.say(wanted ? 'Starting the camera…' : '');
    if (!wanted) {
      this.onState('ready');
      return;
    }
    try {
      const [track, ...rest] = (await this.ask(this.facing)).getTracks();
      for (const one of rest) one.stop();
      if (turn !== this.turn) {
        track.stop();
        return;
      }
      this.track = track;
      track.onended = () => {
        if (this.track === track) this.without('The camera was turned off.');
      };
      this.preview.srcObject = new MediaStream([track]);
      this.preview.classList.toggle('capture-mirrored', track.getSettings().facingMode === 'user');
      this.preview.play().then(() => { this.stage.dataset.state = 'on'; }, () => {});
      this.say('Point it at what you want to see.');
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (turn === this.turn) this.flipBtn.hidden = devices.filter(({ kind }) => kind === 'videoinput').length < 2;
    } catch (error) {
      if (turn === this.turn) this.without(whyNot(error, 'camera'));
      return;
    }
    this.startBtn.disabled = false;
    this.onState('ready');
  }

  // With the camera off, the button that starts turns it on again.
  without(why) {
    this.letGo();
    this.off = true;
    this.stage.dataset.state = 'off';
    this.say(`${why} It can still listen: untick the picture.`, 'warn');
    this.flipBtn.hidden = true;
    this.startBtn.textContent = 'Try again';
    this.startBtn.disabled = false;
    this.startBtn.focus();
    this.onState('refused');
  }

  say(text, tone = '') {
    this.status.textContent = text;
    this.status.classList.toggle('seal-state-warn', tone === 'warn');
  }

  letGo() {
    this.preview.srcObject = null;
    if (this.track) this.track.stop();
    this.track = null;
  }
}

/** The dark screen in index.html (#room-view) while this device watches the room. */
export class RoomView {
  constructor(root) {
    this.root = root;
    this.state = root.querySelector('#room-view-state');
    this.lit = 0;
    for (const name of ['pointerdown', 'pointermove', 'keydown']) root.ownerDocument.addEventListener(name, () => this.light());
    root.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  /** Dark from here on, or no longer; `state` says how it goes. */
  show(on, state = '') {
    if (englishText(this.state) !== state) {
      this.state.textContent = state;
      if (on) this.light();
    }
    if (on !== this.root.hidden) return;
    this.root.hidden = !on;
    if (on) {
      this.light();
      if (this.root.requestFullscreen) this.root.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
      this.root.querySelector('#room-view-stop').focus();
    } else if (document.fullscreenElement === this.root) document.exitFullscreen().catch(() => {});
  }

  light() {
    if (this.root.hidden) return;
    this.root.classList.add('is-lit');
    clearTimeout(this.lit);
    this.lit = setTimeout(() => this.root.classList.remove('is-lit'), LIT_MS);
  }
}

/* ---------- When it gets loud ---------- */

// Loudness from 0 to 100: the largest sample of a moment, from QUIET decibels below the largest
// there is.
const QUIET = -60;
// Above the mark for LOUD_MS within WITHIN_MS is loud: a cough or a door is not. It is over once
// nothing was above it for OVER_MS.
const LOUD_MS = 400;
const WITHIN_MS = 1500;
const OVER_MS = 8000;

export function loudness(peak) {
  return Math.min(100, Math.max(0, 100 * (1 - (20 * Math.log10(Math.max(peak, 1e-6))) / QUIET)));
}

/** From how loud it is at each moment, whether it is loud in the room. */
export class LoudTimes {
  constructor() {
    this.loud = false;
    this._above = 0;
    this._times = [];
    this._last = 0;
  }

  /** So loud from `since` until `now`, in milliseconds, against the `mark`. Returns whether that changed anything. */
  hear(level, mark, since, now) {
    if (level >= mark) {
      this._times.push([since, now]);
      this._last = now;
    }
    this._times = this._times.filter(([, end]) => now - end < WITHIN_MS);
    const above = this._times.reduce((sum, [start, end]) => sum + end - start, 0);
    const loud = this.loud ? now - this._last < OVER_MS : above >= LOUD_MS;
    if (loud === this.loud) return false;
    this.loud = loud;
    return true;
  }
}

/** Listens to `source`, a node of the page's sound `ctx`, for the one who watches. */
export class LoudEar {
  /**
   * `mark()` is what counts as loud. `heard(level, changed)` is told twenty times a second; the first
   * time, from which on it `listens`, is a change too.
   */
  constructor(ctx, source, { mark, heard }) {
    this.listens = false;
    this._times = new LoudTimes();
    const ear = new AnalyserNode(ctx, { fftSize: 4096 });
    source.connect(ear);
    const samples = new Float32Array(ear.fftSize);
    let last = performance.now();
    this._beat = () => {
      ear.getFloatTimeDomainData(samples);
      const now = performance.now();
      const level = loudness(samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0));
      // A page that was held up heard only the end of it.
      const changed = this._times.hear(level, mark(), Math.max(last, now - 100), now) || !this.listens;
      this.listens = true;
      heard(level, changed);
      last = now;
    };
    this._letGo = () => source.disconnect(ear);
    beat(this._beat);
  }

  get loud() {
    return this._times.loud;
  }

  close() {
    unbeat(this._beat);
    this._letGo();
  }
}
