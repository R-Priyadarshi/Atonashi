/**
 * ATONASHI — Send by light (Stage 53).
 *
 * One device shows codes that change several times a second, the other reads them with its camera
 * (light.js, light-code.js, light-reader.js). Nothing goes over a network of any kind, so it works
 * where there is none, and between devices that are never to be connected. The sender is told
 * nothing back: it shows codes until somebody stops it.
 *
 * What is sent and what arrives lives in this page only, and is gone when the sheet closes.
 */

import { copyFrom } from './button-answer.js';
import { captureSupported } from './capture.js';
import { Helper } from './helper.js';
import { englishText } from './i18n.js';
import { CodeKind } from './light-code.js';
import { work } from './light-work.js';
import { Catcher, Lamp, MOST, SIZES, pack, unpack } from './light.js';
import { whyNot } from './microphone.js';
import { canvasReadsBack, editable, renderPhoto } from './photo-edit.js';
import { looksSealed } from './sealed.js';
import { describeTimeLeft } from './tally.js';
import { makeZip, zipName } from './zip.js';

// Codes a second for each size, and for eyes that quick changes trouble: three flashes a second is
// the most that WCAG 2.3.1 allows.
const PACES = Object.freeze({ small: 8, medium: 10, large: 12 });
const CALM_PACE = 3;
const QUIET = 4; // white modules round a code
// A photo made smaller has at most this many pixels a side; one below this size is left as it is.
const PHOTO_SIDE = 1600;
const PHOTO_BYTES = 200 * 1024;
// The longer side of what is looked at, in pixels, and how many of them a module needs at most.
const LOOK_SIDE = 1080;
const MODULE = 8;
// This many looks without the code, and all that the camera sees is looked at again.
const LOST = 4;
const QUIET_MS = 3000;
const ROUNDS = 6;
const TELL_MS = 250;
const RATE_MS = 4000;

const open = (blob) => createImageBitmap(blob, { imageOrientation: 'from-image' });

export class LightSheet {
  /**
   * The dialog in index.html (#light-view). `clean(files)` takes hidden details out of files,
   * `openSealed(file)` opens a sealed one, `arrived()` tells that all is there; the others are what
   * the page already does, as for sealed files. `onState` is told what happens, for the tests.
   */
  constructor(root, { clean, formatBytes, safeName, warnFor, download, openSealed, arrived, onState = () => {} }) {
    const $ = (id) => root.querySelector(`#light-${id}`);
    this.root = root;
    this.deps = { clean, formatBytes, safeName, warnFor, download, openSealed, arrived };
    this.onState = onState;
    this.steps = Array.from(root.querySelectorAll('[data-light-step]'));
    this.modes = Array.from(root.querySelectorAll('input[name="light-mode"]'));
    this.sizes = Array.from(root.querySelectorAll('input[name="light-size"]'));
    this.textEl = $('text');
    this.filesInput = $('files');
    this.chosenEl = $('chosen');
    this.smallerRow = $('smaller-row');
    this.smallerInput = $('smaller');
    this.calmInput = $('calm');
    this.stage = $('stage');
    this.code = $('code');
    this.video = $('video');
    this.outline = $('outline');
    this.square = this.outline.querySelector('polygon');
    this.progress = $('progress');
    this.fill = $('progress-fill');
    this.status = $('status');
    this.said = $('said');
    this.got = $('got');
    this.warn = $('warn');
    this.buttons = Object.fromEntries(['close', 'start', 'stop', 'flip', 'retry', 'again', 'copy', 'save', 'open'].map((id) => [id, $(id)]));
    this.small = document.createElement('canvas');
    this.look = document.createElement('canvas');
    this.catcher = new Catcher();
    this.facing = 'environment';
    this.run = 0;
    this.shows = false;
    this.readAt = 0;
    this.reset();

    const { buttons } = this;
    buttons.close.onclick = () => this.close();
    buttons.start.onclick = () => this.flash();
    buttons.stop.onclick = () => this.pick(this.mode);
    buttons.flip.onclick = () => {
      this.facing = this.facing === 'environment' ? 'user' : 'environment';
      this.receive();
    };
    buttons.retry.onclick = () => this.receive();
    buttons.again.onclick = () => this.pick('receive');
    buttons.copy.onclick = () => copyFrom(buttons.copy, this.said.textContent);
    buttons.save.onclick = () => this.save();
    buttons.open.onclick = () => {
      const { file } = this;
      this.close();
      openSealed(file);
    };
    for (const input of this.modes) input.onchange = () => { if (input.checked) this.pick(input.value); };
    for (const input of this.sizes) {
      input.onchange = () => {
        if (this.step === 'show') this.flash();
        else this.tellSize();
      };
    }
    this.calmInput.onchange = () => { if (this.step !== 'show') this.tellSize(); };
    this.textEl.oninput = () => this.prepare();
    this.filesInput.onchange = () => {
      this.files = Array.from(this.filesInput.files);
      this.filesInput.value = '';
      this.prepare();
    };
    this.smallerInput.onchange = () => this.prepare();
    const back = (event) => {
      // This Esc closes the sheet; it is not a quick exit.
      event.preventDefault();
      this.close();
    };
    root.addEventListener('keydown', (event) => { if (event.key === 'Escape') back(event); });
    root.addEventListener('cancel', back);
  }

  get isOpen() {
    return this.root.open;
  }

  /** Whether the screen must stay on: another device looks at it, or this one looks at another. */
  get awake() {
    return this.isOpen && (this.shows || !!this.stream);
  }

  /** Whether something is on its way: codes nobody has stopped for a while no longer count. */
  get busy() {
    if (!this.awake) return false;
    return this.step === 'show' ? this.lamp.number < ROUNDS * this.lamp.pieces : performance.now() - this.readAt < 10 * QUIET_MS;
  }

  /** Whether closing the page would lose something. */
  get holds() {
    return this.busy || this.step === 'got' || this.catcher.have > 0;
  }

  get mode() {
    return this.modes.find((input) => input.checked).value;
  }

  get size() {
    return this.sizes.find((input) => input.checked).value;
  }

  get pace() {
    return this.calmInput.checked ? CALM_PACE : PACES[this.size];
  }

  /** Starts what reads the codes while there is a network: later there may be none to fetch it. */
  warm() {
    this.helper ||= new Helper(() => new Worker(new URL('./light-worker.js', import.meta.url), { type: 'module' }), work);
  }

  show(opener, mode = 'text') {
    if (this.isOpen) return;
    this.opener = opener || null;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) this.calmInput.checked = true;
    this.warm();
    this.root.showModal();
    this.pick(mode);
    this.onState('open');
  }

  close() {
    if (!this.isOpen) return;
    this.reset();
    this.root.close();
    this.onState('closed');
    if (this.opener && this.opener.isConnected) this.opener.focus();
  }

  // Everything the sheet holds goes: what was to be sent, what was read, and every picture of it.
  reset() {
    this.stop();
    this.textEl.value = '';
    this.files = [];
    this.all = null;
    this.lamp = null;
    this.calmInput.checked = false;
    this.letGo();
    this.to('text');
  }

  letGo() {
    this.catcher.clear();
    if (this.helper) this.helper.do({}).catch(() => {});
    this.said.textContent = '';
    this.got.textContent = '';
    this.warn.textContent = '';
    this.file = null;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = '';
  }

  // Whatever runs, codes or camera, stops; what is still under way for it is dropped later.
  stop() {
    this.run += 1;
    const { stream } = this;
    this.stream = null;
    this.shows = false;
    this.video.srcObject = null;
    if (stream) stream.getTracks().forEach((track) => track.stop());
    this.trace(null);
    for (const canvas of [this.code, this.small, this.look]) canvas.width = canvas.height = 1;
    if (this.isOpen) this.onState('stopped');
    return this.run;
  }

  /** Shows one step: 'text', 'files', 'show' (the codes), 'receive' (the camera) or 'got'. */
  to(step) {
    this.step = step;
    this.root.dataset.step = step;
    // Whether there is a picture in it: a camera 'starts', is 'on' or is 'off' (app.css).
    this.stage.dataset.state = step === 'receive' ? 'starts' : 'on';
    for (const el of this.steps) el.toggleAttribute('hidden', !el.dataset.lightStep.split(' ').includes(step));
    this.bar(-1);
  }

  say(text, tone = '') {
    if (englishText(this.status) !== text) this.status.textContent = text;
    this.status.classList.toggle('seal-state-warn', tone === 'warn');
    this.status.classList.toggle('seal-state-ok', tone === 'ok');
  }

  bar(share) {
    this.progress.hidden = !(share >= 0);
    const percent = Math.min(100, Math.floor(Math.max(0, share) * 100));
    this.progress.setAttribute('aria-valuenow', String(percent));
    this.fill.style.width = `${percent}%`;
  }

  pick(mode) {
    this.stop();
    for (const input of this.modes) input.checked = input.value === mode;
    this.letGo();
    if (mode === 'receive') this.receive();
    else {
      this.to(mode);
      this.prepare();
    }
  }

  /* ---------- Sending ---------- */

  // Packs what is chosen at once, so that how long it takes is known before it starts.
  async prepare() {
    this.run += 1;
    const { run, step } = this;
    this.all = null;
    this.buttons.start.disabled = true;
    this.smallerRow.hidden = true;
    this.chosenEl.textContent = '';
    const { formatBytes } = this.deps;
    try {
      let bytes;
      let about;
      if (step === 'text') {
        bytes = new TextEncoder().encode(this.textEl.value);
        about = { text: true };
        if (!bytes.length) {
          this.say('');
          return;
        }
      } else {
        if (!this.files.length) {
          this.chosenEl.textContent = 'No files chosen yet.';
          this.say('');
          return;
        }
        this.say('Getting it ready…');
        const files = await this.made(run);
        if (run !== this.run) return;
        const size = files.reduce((sum, file) => sum + file.size, 0);
        this.chosenEl.textContent = `${files.length === 1 ? '1 file' : `${files.length} files`}, ${formatBytes(size)}${files.length > 1 ? ': sent together, as one zip.' : '.'}`;
        if (size > MOST) {
          this.say(`Too much for light: at most ${formatBytes(MOST)}. Connect the devices for larger files.`, 'warn');
          return;
        }
        const names = files.map((file) => file.name || 'file');
        const one = files.length === 1 ? files[0] : await makeZip(files.map((blob, i) => ({ path: names[i], blob })));
        bytes = new Uint8Array(await one.arrayBuffer());
        about = { name: files.length === 1 ? names[0] : zipName(names) };
      }
      const all = bytes.length > MOST ? null : await pack(bytes, about);
      if (run !== this.run) return;
      if (!all) {
        this.say(`Too much for light: at most ${formatBytes(MOST)}. Connect the devices for larger files.`, 'warn');
        return;
      }
      this.all = all;
      this.buttons.start.disabled = false;
      this.tellSize();
      this.onState('ready');
    } catch {
      if (run === this.run) this.say('This could not be read. Choose it again.', 'warn');
    }
  }

  // The chosen files as they go: without hidden details, and large photos smaller if wished.
  async made(run) {
    const large = canvasReadsBack() ? this.files.filter((file) => editable(file) && file.size > PHOTO_BYTES) : [];
    this.smallerRow.hidden = !large.length;
    const files = [];
    for (const file of this.files) {
      if (run !== this.run) return [];
      let next = file;
      if (large.includes(file) && this.smallerInput.checked) {
        const bitmap = await open(file).catch(() => null);
        const smaller = bitmap && await renderPhoto(bitmap, { maxSide: PHOTO_SIDE, name: file.name });
        if (bitmap) bitmap.close();
        if (smaller && smaller.size < file.size) next = smaller;
      }
      files.push(next);
    }
    return this.deps.clean(files);
  }

  tellSize() {
    if (!this.all) return;
    const seconds = Math.ceil(this.all.length / SIZES[this.size].piece) / this.pace;
    if (seconds < 10) this.say('It takes a few seconds.');
    else if (seconds < 60) this.say(`It takes about ${Math.ceil(seconds / 5) * 5} seconds.`);
    else this.say(`It takes about ${Math.ceil(seconds / 60)} min.`);
  }

  flash() {
    const { all } = this;
    if (!all) return;
    const run = this.stop();
    const { version, piece } = SIZES[this.size];
    const kind = new CodeKind(version);
    const lamp = new Lamp(all, piece);
    this.lamp = lamp;
    this.shows = true;
    this.to('show');
    this.buttons.stop.focus();
    this.say('Point the other device’s camera at this code, so that the code fills its picture.');
    let last = -Infinity;
    const next = (now) => {
      if (run !== this.run) return;
      // A little early is on time: the screen changes only sixty times a second.
      if (now - last > 1000 / this.pace - 5) {
        last = now;
        this.draw(kind.draw(lamp.next()));
        this.bar(lamp.number / lamp.pieces);
        if (lamp.number === lamp.pieces + 1) this.say('All of it was shown once. Go on until the other device has everything.');
        this.onState('shown');
      }
      requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  }

  draw({ cells, size }) {
    const { small, code } = this;
    const wide = size + 2 * QUIET;
    small.width = small.height = wide;
    const ink = small.getContext('2d');
    const picture = ink.createImageData(wide, wide);
    const dots = new Uint32Array(picture.data.buffer).fill(0xffffffff);
    for (let i = 0; i < cells.length; i += 1) if (cells[i]) dots[(Math.floor(i / size) + QUIET) * wide + i % size + QUIET] = 0xff000000;
    ink.putImageData(picture, 0, 0);
    // Every module takes the same number of the screen's own pixels, in the room the page gives it.
    const room = Math.min(this.stage.clientWidth, parseFloat(getComputedStyle(code).maxHeight)) * devicePixelRatio;
    const side = Math.max(1, Math.floor(room / wide)) * wide;
    if (code.width !== side) {
      code.width = code.height = side;
      code.style.width = `${side / devicePixelRatio}px`;
    }
    const ctx = code.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, side, side);
  }

  /* ---------- Receiving ---------- */

  // What was read before stays, for a camera that is turned on again or changed.
  async receive() {
    const run = this.stop();
    this.to('receive');
    this.buttons.flip.hidden = true;
    this.buttons.retry.hidden = true;
    if (!canvasReadsBack()) {
      this.without('This browser gives web pages a blank picture for what the camera sees, so nothing can be read here.', false);
      return;
    }
    if (!captureSupported()) {
      this.without('This browser gives no camera to web pages.', false);
      return;
    }
    this.say('Starting the camera…');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: this.facing }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
      });
    } catch (error) {
      if (run !== this.run) return;
      this.without(whyNot(error, 'camera'));
      return;
    }
    if (run !== this.run) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    this.stream = stream;
    const [track] = stream.getVideoTracks();
    track.onended = () => {
      if (this.stream !== stream) return;
      this.stop();
      this.without('The camera was turned off.');
    };
    // A camera that looks at the person is seen as in a mirror; what it reads is not.
    const { facingMode } = track.getSettings ? track.getSettings() : {};
    this.stage.classList.toggle('light-mirror', facingMode !== 'environment');
    this.video.srcObject = stream;
    this.video.play().then(() => { this.stage.dataset.state = 'on'; }, () => {});
    this.say('Point the camera at the codes on the other screen, so that they fill the square.');
    this.onState('live');
    this.watch(run);
    const cameras = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    if (run === this.run) this.buttons.flip.hidden = cameras.filter((d) => d.kind === 'videoinput').length < 2;
  }

  // With the camera off, a button turns it on `again`, where that can help.
  without(why, again = true) {
    this.stage.dataset.state = 'off';
    this.say(why, 'warn');
    this.buttons.flip.hidden = true;
    this.buttons.retry.hidden = !again;
    this.buttons.retry.focus();
    this.onState('refused');
  }

  // Looks at the camera's picture again and again, each time when the last look has its answer.
  async watch(run) {
    const { video, catcher } = this;
    let at = null; // where the code was last seen, and how many modules a side it has
    let missed = 0;
    let told = 0;
    let seen = 0; // when a code was last seen, though it may not have been read
    this.readAt = performance.now();
    const rate = [];
    while (run === this.run) {
      await new Promise((resolve) => {
        if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(resolve);
        else requestAnimationFrame(resolve);
      });
      if (run !== this.run) return;
      const picture = this.part(at);
      if (!picture) continue;
      let found = null;
      try {
        found = await this.helper.do({ picture });
      } catch {}
      if (run !== this.run) return;
      const now = performance.now();
      missed = found ? 0 : missed + 1;
      if (found) {
        at = found;
        seen = now;
      } else if (missed > LOST) at = null;
      if (found || !at) this.trace(at && at.corners);
      const took = found && found.letters ? catcher.take(found.letters) : '';
      if (took) this.readAt = now;
      if (took === 'new') rate.push([now, catcher.have]);
      while (rate.length && now - rate[0][0] > RATE_MS) rate.shift();
      if (took === 'done') {
        this.finish(run);
        return;
      }
      if (took) this.onState('read');
      if (now - told < TELL_MS) continue;
      told = now;
      this.tellReading(rate, now - this.readAt > QUIET_MS, now - seen < QUIET_MS);
    }
  }

  // The part of the camera's picture to look at: the square that is shown or, once the code has
  // been seen, what lies round it.
  part(at) {
    const { video, look } = this;
    const [w, h] = [video.videoWidth, video.videoHeight];
    if (!w || !h) return null;
    const side = Math.min(w, h);
    const [left, top] = [(w - side) / 2, (h - side) / 2];
    let box = [left, top, left + side, top + side];
    let most = LOOK_SIDE / side;
    if (at) {
      const xs = at.corners.map((p) => p.x);
      const ys = at.corners.map((p) => p.y);
      const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      const round = span * 0.15;
      box = [Math.max(left, Math.min(...xs) - round), Math.max(top, Math.min(...ys) - round), Math.min(left + side, Math.max(...xs) + round), Math.min(top + side, Math.max(...ys) + round)];
      most = Math.min(LOOK_SIDE / (span + 2 * round), MODULE * at.size / span);
    }
    const [x, y] = [Math.floor(box[0]), Math.floor(box[1])];
    const [wide, high] = [Math.floor(box[2]) - x, Math.floor(box[3]) - y];
    if (wide < 40 || high < 40) return null;
    const scale = Math.min(1, most);
    look.width = Math.round(wide * scale);
    look.height = Math.round(high * scale);
    const ctx = look.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(video, x, y, wide, high, 0, 0, look.width, look.height);
    const { data, width, height } = ctx.getImageData(0, 0, look.width, look.height);
    return { data, width, height, x, y, scale };
  }

  trace(corners) {
    const { videoWidth: w, videoHeight: h } = this.video;
    const side = Math.min(w, h);
    this.square.setAttribute('points', corners ? corners.map((p) => `${(p.x - (w - side) / 2) / side},${(p.y - (h - side) / 2) / side}`).join(' ') : '');
  }

  tellReading(rate, quiet, seen) {
    const { catcher } = this;
    const { have, pieces } = catcher;
    if (pieces) this.bar(have / pieces);
    if (quiet && seen) this.say('The code is seen but cannot be read. Come closer and hold still, or choose “Easy to read” on the other device.', 'warn');
    else if (!pieces) this.say('Point the camera at the codes on the other screen, so that they fill the square.');
    else if (quiet) this.say('Point the camera at the codes again: what was read is still here.', 'warn');
    else {
      const [first, last] = [rate[0], rate.at(-1)];
      const left = first && last[0] - first[0] > 1000 ? describeTimeLeft((pieces - have) / ((last[1] - first[1]) / (last[0] - first[0]) * 1000)) : '';
      const { about } = catcher;
      const what = about ? this.deps.formatBytes(about.size) : '';
      this.say(['Reading', what, left].filter(Boolean).join(' · '));
    }
  }

  async finish(run) {
    this.bar(1);
    let made = null;
    let old = false;
    try {
      made = await unpack(this.catcher.all);
    } catch {
      old = typeof DecompressionStream !== 'function';
    }
    if (run !== this.run) return;
    if (!made) {
      this.catcher.clear();
      if (old) {
        this.stop();
        this.say('This browser is too old to unpack what arrived: update it and try again.', 'warn');
      } else this.watch(run);
      return;
    }
    this.stop();
    this.catcher.clear();
    this.to('got');
    const { about, content } = made;
    const { formatBytes, safeName, warnFor, arrived } = this.deps;
    this.said.hidden = !about.text;
    this.buttons.copy.hidden = !about.text;
    this.got.hidden = !!about.text;
    this.buttons.save.hidden = !!about.text;
    this.buttons.open.hidden = true;
    let main = this.buttons.copy;
    if (about.text) this.said.textContent = new TextDecoder().decode(content);
    else {
      const name = safeName(about.name) || 'file';
      this.file = new File([content], name);
      // The file's own name stays as it is in every language.
      const named = document.createElement('span');
      named.translate = false;
      named.textContent = name;
      this.got.replaceChildren(named, `, ${formatBytes(content.length)}`);
      const head = content.subarray(0, 1024);
      const warning = warnFor(name, head);
      this.warn.textContent = warning;
      // Its only quotation marks are around the name the file really has.
      this.warn.classList.toggle('notranslate', warning.includes('“'));
      const sealed = looksSealed(head.subarray(0, 32));
      this.buttons.open.hidden = !sealed;
      main = sealed ? this.buttons.open : this.buttons.save;
    }
    for (const button of [this.buttons.copy, this.buttons.save, this.buttons.open]) button.classList.toggle('btn-primary', button === main);
    this.say('All of it is here. The other device can stop.', 'ok');
    main.focus();
    arrived();
    this.onState('got');
  }

  save() {
    if (!this.file) return;
    this.url ||= URL.createObjectURL(this.file);
    this.deps.download(this.url, this.file.name);
    this.onState('saved');
  }
}
