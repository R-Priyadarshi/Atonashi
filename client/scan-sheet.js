/**
 * ATONASHI — Scan a paper (Stage 53).
 *
 * The camera shows where it sees the paper and takes the page by itself once it is held still.
 * The page is laid flat and cleaned (scan.js, in a worker), and all of them go into one PDF for
 * the send list (scan-pdf.js). Nothing is saved on the device: the photos live in this page only,
 * and are gone when the scan is added or closed.
 *
 * What is blacked out is painted black into the photo itself, at once, so that no later change of
 * the look or the corners brings it back.
 */

import { captureSupported } from './capture.js';
import { Helper } from './helper.js';
import { whyNot } from './microphone.js';
import { canvasReadsBack } from './photo-edit.js';
import { areaOf, inOrder, onPhoto } from './scan.js';
import { packInk, pictureOf, writePdf } from './scan-pdf.js';
import { work } from './scan-work.js';

// The longer side, in pixels, of a photo that is worked on, of what a look at the paper takes, of
// a page on screen and of one in the strip.
const PHOTO_SIDE = 4096;
const LOOK_SIDE = 640;
const VIEW_SIDE = 1600;
const STRIP_SIDE = 180;
// A camera whose picture is this large is not asked for a photo of its own; one that is asked has
// this long.
const SHARP_ENOUGH = 3000;
const PHOTO_MS = 4000;
const LOOK_EVERY_MS = 100;
// So long without a page to take, and the person is told what to do.
const HINT_MS = 2500;
// Held still: no corner moves by more than this share of the picture from look to look, for as
// long as this, and the paper fills this much of the picture.
const STILL = 0.012;
const STILL_MS = 900;
const LEAST_AREA = 0.12;
// The next page: the paper was gone, or its corners moved this far.
const MOVED = 0.09;
const MOST_PAGES = 50;
const PHOTO_QUALITY = 0.95;
const PAGE_QUALITY = 0.86;
const SHAPES = Object.freeze({ a4: 'A4', letter: 'Letter', legal: 'Legal', card: 'Card, in its real size' });

// A picture, a camera's frame or a canvas, drawn no larger than `side`.
function drawn(source, side, canvas = document.createElement('canvas')) {
  const width = source.videoWidth || source.width;
  const height = source.videoHeight || source.height;
  const scale = Math.min(1, side / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function pixelsOf(canvas) {
  const { data, width, height } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  return { data, width, height };
}

async function jpegOf(canvas, quality) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('The browser could not write the picture');
  return blob;
}

const open = (blob) => createImageBitmap(blob, { imageOrientation: 'from-image' });

// Paints `boxes`, drawn on the finished page, black into the photo the page is made from.
function blacken(canvas, { corners, turn, width, height }, boxes) {
  const ctx = canvas.getContext('2d');
  // The line round each covers what a pixel at its rim takes from its neighbours.
  Object.assign(ctx, { fillStyle: '#000', strokeStyle: '#000', lineWidth: 4, lineJoin: 'round' });
  for (const { x, y, w, h } of boxes) {
    ctx.beginPath();
    for (const [px, py] of [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]) {
      let [u, v] = [px / width, py / height];
      for (let i = 0; i < turn; i += 1) [u, v] = [v, 1 - u];
      const at = onPhoto(corners, u, v);
      ctx.lineTo(at.x, at.y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}

/** Words written across a page, again and again, so that no part of it goes without them. */
function writeAcross(canvas, words) {
  if (!words) return;
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  const size = Math.max(width, height) / 36;
  const reach = Math.hypot(width, height) / 2;
  ctx.save();
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(28, 38, 58, 0.3)';
  ctx.translate(width / 2, height / 2);
  ctx.rotate(-Math.PI / 6);
  const step = ctx.measureText(words).width + size * 3;
  for (let y = -reach, line = 0; y <= reach; y += size * 5, line += 1) {
    for (let x = -reach - (line % 2) * (step / 2); x <= reach; x += step) ctx.fillText(words, x, y);
  }
  ctx.restore();
}

/**
 * The dialog in index.html (#scan-view). `onFile(file)` receives the finished PDF, `editor` is the
 * page's PhotoEditor, and `onState` is told what happens, for the tests.
 */
export class ScanSheet {
  constructor(root, { editor, onFile, onState = () => {} }) {
    const $ = (id) => root.querySelector(`#scan-${id}`);
    this.root = root;
    this.editor = editor;
    this.onFile = onFile;
    this.onState = onState;
    // It says whether there is a picture in it: a camera 'starts', is 'on' or is 'off' (app.css).
    this.stage = root.querySelector('.sheet-stage');
    this.video = $('video');
    this.canvas = $('canvas');
    this.outline = $('outline');
    this.paper = this.outline.querySelector('polygon');
    this.loupe = $('loupe');
    this.status = $('status');
    this.strip = $('strip');
    this.markInput = $('mark');
    this.autoInput = $('auto');
    this.photosInput = $('photos');
    this.looks = Array.from(root.querySelectorAll('input[name="scan-look"]'));
    this.corners = Array.from(root.querySelectorAll('.scan-corner'));
    this.buttons = Object.fromEntries(['close', 'light', 'flip', 'shoot', 'turn', 'fit', 'black', 'drop', 'more', 'use', 'fit-cancel', 'fit-done'].map((id) => [id, $(id)]));
    // What is seen in each step.
    this.steps = Array.from(root.querySelectorAll('[data-scan-step]'));
    this.small = document.createElement('canvas');
    this.facing = 'environment';
    this.off = false;
    this.look = 'colour';
    this.pages = [];
    this.at = 0;
    this.scans = 0;
    // Every start, close and change of step begins a new run; what is still under way for an
    // older one is dropped when it comes back.
    this.run = 0;

    const { buttons } = this;
    buttons.close.onclick = () => this.leave();
    buttons.shoot.onclick = () => this.take();
    buttons.flip.onclick = () => {
      this.facing = this.facing === 'environment' ? 'user' : 'environment';
      this.live();
    };
    buttons.light.onclick = () => this.setLight(buttons.light.getAttribute('aria-pressed') !== 'true');
    buttons.more.onclick = () => this.live();
    buttons.use.onclick = () => this.use();
    buttons.turn.onclick = () => this.change((page) => { page.turn = (page.turn + 1) % 4; });
    buttons.fit.onclick = () => this.fit();
    buttons.black.onclick = () => this.blackOut();
    buttons.drop.onclick = () => this.drop();
    buttons['fit-cancel'].onclick = () => this.review();
    buttons['fit-done'].onclick = () => this.fitted();
    for (const input of this.looks) {
      input.onchange = () => {
        this.look = input.value;
        this.change((page) => { page.look = input.value; });
      };
    }
    this.markInput.oninput = () => this.showPage();
    this.photosInput.onchange = () => {
      const files = Array.from(this.photosInput.files);
      this.photosInput.value = '';
      this.addPhotos(files);
    };
    this.corners.forEach((corner, i) => this.follows(corner, i));
    const back = (event) => {
      // This Esc is the sheet's own; it is not a quick exit.
      event.preventDefault();
      if (this.step === 'fit') this.review();
      else this.leave();
    };
    root.addEventListener('keydown', (event) => { if (event.key === 'Escape') back(event); });
    root.addEventListener('cancel', back);
  }

  get isOpen() {
    return this.root.open;
  }

  get page() {
    return this.pages[this.at];
  }

  /** Starts what lays the pages flat while there is a network: later there may be none to fetch it. */
  warm() {
    this.helper ||= new Helper(() => new Worker(new URL('./scan-worker.js', import.meta.url), { type: 'module' }), work);
  }

  open(opener) {
    if (this.isOpen) return;
    this.opener = opener || null;
    this.warm();
    this.root.showModal();
    this.live();
  }

  // From the camera it is back to the pages there are, where one that is being made is shown by itself. They are lost
  // for good: closed at the second asking.
  leave() {
    const n = this.pages.length;
    if (n && this.step === 'live') {
      if (!this.working) this.review();
      return;
    }
    if (!n || this.sure) {
      this.close();
      return;
    }
    this.sure = true;
    this.say(n === 1 ? 'Close once more and this page is gone.' : `Close once more and these ${n} pages are gone.`);
  }

  close() {
    if (!this.isOpen) return;
    this.run += 1;
    this.stopCamera();
    this.pages = [];
    this.at = 0;
    this.taken = null;
    this.sure = false;
    this.markInput.value = '';
    this.strip.replaceChildren();
    if (this.photo) this.photo.close();
    this.photo = null;
    for (const canvas of [this.canvas, this.small, this.loupe]) canvas.width = canvas.height = 1;
    this.root.close();
    this.onState('closed');
    if (this.opener && this.opener.isConnected) this.opener.focus();
  }

  /** Shows one step: 'live' (the camera), 'review' (the pages) or 'fit' (the corners by hand). */
  show(step) {
    this.step = step;
    this.root.dataset.step = step;
    this.stage.dataset.state = step === 'live' ? 'starts' : 'on';
    this.buttons.close.textContent = step === 'live' && this.pages.length ? 'Back' : 'Close';
    this.sure = false;
    this.trace(null);
    for (const el of this.steps) el.toggleAttribute('hidden', !el.dataset.scanStep.split(' ').includes(step));
    this.strip.hidden = step !== 'review' || this.pages.length < 2;
  }

  say(text, tone = '') {
    this.status.textContent = text;
    this.status.classList.toggle('seal-state-warn', tone === 'warn');
  }

  // While a page is made nothing else is begun.
  busy(on) {
    this.working = on;
    for (const [name, button] of Object.entries(this.buttons)) if (name !== 'close') button.disabled = on;
    for (const input of [...this.looks, this.photosInput]) input.disabled = on;
    if (!on) {
      this.buttons.shoot.disabled = !this.stream && !this.off;
      this.buttons.shoot.textContent = this.off ? 'Try again' : 'Take the page';
      this.buttons.more.disabled = this.pages.length >= MOST_PAGES;
      this.photosInput.disabled = this.pages.length >= MOST_PAGES || !this.reads;
    }
  }

  /* ---------- The camera ---------- */

  /** The camera, with `note` in place of what is said once it is on, or cannot be. */
  async live(note = '') {
    this.run += 1;
    const { run } = this;
    this.stopCamera();
    this.show('live');
    this.off = false;
    this.reads = canvasReadsBack();
    this.busy(false);
    this.buttons.light.hidden = true;
    this.buttons.flip.hidden = true;
    // The page that lies there still is not taken twice.
    this.fresh = !this.taken;
    if (!this.reads) {
      this.without('This browser gives web pages a blank picture for what they draw, so no paper can be scanned here.', false);
      return;
    }
    if (!captureSupported()) {
      this.without(note || 'This browser gives no camera to web pages. Photos you have can be scanned.', false);
      return;
    }
    this.say('Starting the camera…');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: this.facing }, width: { ideal: 3840 }, height: { ideal: 2160 } },
      });
    } catch (error) {
      if (run === this.run) this.without(note || `${whyNot(error, 'camera')} Photos you have can be scanned.`);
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
      this.stopCamera();
      this.without('The camera was turned off. Photos you have can be scanned.');
    };
    this.video.srcObject = stream;
    this.video.play().then(() => { this.stage.dataset.state = 'on'; }, () => {});
    this.buttons.light.hidden = !(track.getCapabilities && track.getCapabilities().torch);
    this.busy(false);
    this.buttons.shoot.focus();
    this.say(note || (this.pages.length ? 'Lay down the next page.' : 'Point the camera at the paper.'));
    this.onState('live');
    this.watch(run);
    const cameras = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    if (run === this.run) this.buttons.flip.hidden = cameras.filter((d) => d.kind === 'videoinput').length < 2;
  }

  // With the camera off, the button that takes the page turns it on `again`, where that can help.
  without(why, again = true) {
    this.off = again;
    this.stage.dataset.state = 'off';
    this.trace(null);
    this.busy(false);
    this.buttons.light.hidden = true;
    this.buttons.flip.hidden = true;
    this.buttons.shoot.focus();
    this.say(why, 'warn');
    this.onState('refused');
  }

  stopCamera() {
    const { stream } = this;
    this.stream = null;
    this.video.srcObject = null;
    this.buttons.light.setAttribute('aria-pressed', 'false');
    if (stream) stream.getTracks().forEach((track) => track.stop());
  }

  async setLight(on) {
    try {
      await this.stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on }] });
      this.buttons.light.setAttribute('aria-pressed', String(on));
    } catch {}
  }

  // Looks for the paper again and again, each time when the last look has its answer.
  async watch(run) {
    let before = null;
    let since = 0;
    const began = performance.now();
    let lost = began;
    while (run === this.run && this.stream) {
      const { video } = this;
      const canvas = video.videoWidth ? drawn(video, LOOK_SIDE, this.small) : null;
      let seen = null;
      if (canvas) {
        const { width, height } = canvas;
        try {
          seen = await this.helper.do({ kind: 'find', picture: pixelsOf(canvas), quick: true });
        } catch {}
        if (run !== this.run || this.working) return;
        const now = performance.now();
        const far = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y))) / Math.max(width, height);
        const corners = seen && seen.corners;
        if (!corners || (this.taken && far(corners, this.taken) > MOVED)) this.fresh = true;
        if (!corners || !before || far(corners, before) > STILL) since = now;
        before = corners;
        const large = corners && areaOf(corners) > LEAST_AREA * width * height;
        const holds = this.autoInput.checked && this.fresh && large;
        this.trace(corners, width, height, holds && now > since);
        if (corners) {
          lost = now;
          if (this.fresh) this.say(holds ? 'Hold still' : '');
          else if (now - began > HINT_MS) this.say('This page is taken. Lay down the next one, or press Take the page.');
          if (holds && now - since > STILL_MS) {
            this.take();
            return;
          }
        } else if (now - lost > HINT_MS) this.say('No paper seen yet. Lay it on something darker or of another colour, all of it in the picture.');
        this.onState(corners ? 'seen' : 'searching');
      }
      await new Promise((resolve) => { setTimeout(resolve, LOOK_EVERY_MS); });
    }
  }

  // The outline glides to where the paper is, since a look comes only a few times a second.
  trace(corners, width = 1, height = 1, still = false) {
    this.outline.classList.toggle('scan-still', still);
    this.goal = corners;
    if (!corners) {
      this.shown = null;
      this.paper.setAttribute('points', '');
      return;
    }
    this.outline.setAttribute('viewBox', `0 0 ${width} ${height}`);
    if (this.gliding) return;
    const glide = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 0.3;
    const move = () => {
      this.gliding = !!this.goal;
      if (!this.goal) return;
      const from = this.shown || this.goal;
      this.shown = this.goal.map((p, i) => ({ x: from[i].x + (p.x - from[i].x) * glide, y: from[i].y + (p.y - from[i].y) * glide }));
      this.paper.setAttribute('points', this.shown.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
      this.gliding = this.shown.some((p, i) => Math.abs(p.x - this.goal[i].x) + Math.abs(p.y - this.goal[i].y) > 0.4);
      if (this.gliding) requestAnimationFrame(move);
    };
    move();
  }

  // The frame on screen; or a photo of its own, where the camera has a larger one to give.
  async photograph() {
    const frame = drawn(this.video, PHOTO_SIDE);
    if (Math.max(frame.width, frame.height) >= SHARP_ENOUGH || typeof ImageCapture !== 'function') return [frame];
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, PHOTO_MS); });
    try {
      const blob = await Promise.race([new ImageCapture(this.stream.getVideoTracks()[0]).takePhoto(), late]);
      const photo = blob && await open(blob);
      if (photo && photo.width * photo.height > frame.width * frame.height) return [photo, frame];
    } catch {} finally {
      clearTimeout(timer);
    }
    return [frame];
  }

  async take() {
    if (this.off) {
      this.live();
      return;
    }
    if (!this.stream || this.working) return;
    if (!this.video.videoWidth) {
      this.say('No picture from the camera yet.');
      return;
    }
    const { run } = this;
    // Where it lies now, so that it is not taken once more for the next page.
    const seen = this.goal;
    this.busy(true);
    this.trace(null);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) this.video.animate([{ opacity: 0.2 }, { opacity: 1 }], 280);
    this.say('Laying the page flat…');
    try {
      let page;
      for (const photo of await this.photograph()) {
        if (run !== this.run) return;
        page = await this.make(photo);
        if (photo.close) photo.close();
        if (page.found || !seen) break;
      }
      if (run !== this.run) return;
      this.taken = seen;
      this.add(page);
      this.review();
      this.onState('taken');
    } catch {
      if (run === this.run) this.live();
    }
  }

  async addPhotos(files) {
    if (!files.length || this.working) return;
    this.run += 1;
    const { run } = this;
    this.stopCamera();
    this.trace(null);
    this.busy(true);
    const failed = [];
    for (const [i, file] of files.entries()) {
      if (this.pages.length >= MOST_PAGES) break;
      this.say(files.length > 1 ? `Laying photo ${i + 1} of ${files.length} flat…` : 'Laying the page flat…');
      try {
        const photo = await open(file);
        const page = await this.make(photo);
        photo.close();
        if (run !== this.run) return;
        this.add(page);
      } catch {
        if (run !== this.run) return;
        failed.push(file);
      }
    }
    this.busy(false);
    let note = '';
    if (failed.length) note = failed.length === 1 ? 'One photo could not be opened in this browser.' : `${failed.length} photos could not be opened in this browser.`;
    if (this.pages.length) this.review();
    else this.live(note);
    if (note) this.say(note);
    this.onState('added');
  }

  // A page: the photo as it was taken, what is wanted of it, and what came of it.
  async make(source) {
    const canvas = drawn(source, PHOTO_SIDE);
    const page = { photo: await jpegOf(canvas, PHOTO_QUALITY), corners: null, turn: 0, look: this.look };
    const made = await this.finish(page, pixelsOf(canvas));
    canvas.width = 0;
    return made;
  }

  async finish(page, picture = null) {
    if (!picture) {
      const photo = await open(page.photo);
      const canvas = drawn(photo, PHOTO_SIDE);
      photo.close();
      picture = pixelsOf(canvas);
      canvas.width = 0;
    }
    const { corners, turn, look } = page;
    const made = await this.helper.do({ kind: 'page', picture, corners, turn, look });
    const { data, width, height, shape, ink, found } = made;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
    const jpeg = ink ? null : new Uint8Array(await (await jpegOf(canvas, PAGE_QUALITY)).arrayBuffer());
    const small = drawn(canvas, STRIP_SIDE);
    canvas.width = 0;
    return Object.assign(page, { width, height, shape, ink, jpeg, small, corners: made.corners, found: corners ? page.found : found });
  }

  /* ---------- The pages ---------- */

  // A new page comes after the one that was looked at.
  add(page) {
    this.at = this.pages.length ? this.at + 1 : 0;
    this.pages.splice(this.at, 0, page);
  }

  review() {
    const first = this.step !== 'review';
    this.run += 1;
    this.stopCamera();
    if (this.photo) this.photo.close();
    this.photo = null;
    this.show('review');
    this.busy(false);
    this.strip.replaceChildren(...this.pages.map((page, i) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', `Page ${i + 1}`);
      if (i === this.at) button.setAttribute('aria-current', 'true');
      button.append(page.small);
      button.onclick = () => {
        if (this.working) return;
        this.at = i;
        this.review();
      };
      item.append(button);
      return item;
    }));
    this.showPage();
    if (first) this.buttons.use.focus();
  }

  async showPage() {
    const { page, run } = this;
    if (this.step !== 'review' || !page) return;
    for (const input of this.looks) input.checked = input.value === page.look;
    const n = this.pages.length;
    const about = [`Page ${this.at + 1} of ${n}`, SHAPES[page.shape.name]].filter(Boolean).join(' · ');
    const alone = page.shape.name === 'card' && n === 1;
    this.say(!page.found ? `${about}. No paper’s edge was seen, so the whole photo is the page. Corners sets it by hand.`
      : `${about}${alone ? '. Add its other side: both go on one page.' : ''}`);
    this.shows = page;
    const picture = await open(pictureOf(page));
    if (run === this.run && this.shows === page) {
      drawn(picture, VIEW_SIDE, this.canvas);
      writeAcross(this.canvas, this.words);
      this.onState('shown');
    }
    picture.close();
  }

  get words() {
    return this.markInput.value.trim();
  }

  // Changes the page that is shown, and makes it again from its photo.
  async change(how) {
    const { page, run } = this;
    if (!page || this.working) return;
    const before = { ...page };
    const button = document.activeElement;
    let failed = false;
    this.busy(true);
    try {
      await how(page);
      await this.finish(page);
    } catch {
      failed = true;
      Object.assign(page, before);
    }
    if (run !== this.run) return;
    this.review();
    if (button.isConnected) button.focus();
    if (failed) this.say('That could not be done. The page is as it was.');
    this.onState('changed');
  }

  drop() {
    this.pages.splice(this.at, 1);
    this.at = Math.max(0, Math.min(this.at, this.pages.length - 1));
    this.taken = null;
    if (this.pages.length) this.review();
    else this.live();
  }

  async blackOut() {
    const { page } = this;
    const picture = pictureOf(page);
    const file = new File([picture], `Page ${this.at + 1}`, { type: picture.type });
    const boxes = (await this.editor.edit([file], this.buttons.black, { boxesOnly: true })).get(file);
    if (!boxes || this.page !== page) return;
    await this.change(async () => {
      const photo = await open(page.photo);
      const canvas = drawn(photo, PHOTO_SIDE);
      photo.close();
      blacken(canvas, page, boxes);
      page.photo = await jpegOf(canvas, PHOTO_QUALITY);
      canvas.width = 0;
    });
  }

  /* ---------- The corners by hand ---------- */

  async fit() {
    const { page } = this;
    this.run += 1;
    const { run } = this;
    this.show('fit');
    this.say('');
    const photo = await open(page.photo);
    if (run !== this.run) {
      photo.close();
      return;
    }
    this.photo = photo;
    drawn(photo, VIEW_SIDE, this.canvas);
    this.draft = page.corners.map((p) => ({ ...p }));
    this.outline.setAttribute('viewBox', `0 0 ${photo.width} ${photo.height}`);
    this.fits = null;
    this.placeCorners();
    this.corners[0].focus();
    this.onState('fit');
  }

  placeCorners() {
    const { width, height } = this.photo;
    this.paper.setAttribute('points', this.draft.map((p) => `${p.x},${p.y}`).join(' '));
    this.corners.forEach((corner, i) => {
      corner.style.left = `${(this.draft[i].x / width) * 100}%`;
      corner.style.top = `${(this.draft[i].y / height) * 100}%`;
    });
    const fits = !!inOrder(this.draft);
    if (fits === this.fits) return;
    this.fits = fits;
    this.buttons['fit-done'].disabled = !fits;
    if (fits) this.say('Drag each corner to where the paper has it.');
    else this.say('These corners do not make a page. Pull them further apart.', 'warn');
  }

  moveCorner(i, x, y) {
    this.draft[i] = { x: Math.max(0, Math.min(this.photo.width, x)), y: Math.max(0, Math.min(this.photo.height, y)) };
    this.placeCorners();
  }

  // A corner follows the finger that took it, or the arrow keys; what is under it is seen larger.
  follows(corner, i) {
    let hold = null;
    corner.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !this.photo) return;
      event.preventDefault();
      corner.focus();
      corner.setPointerCapture(event.pointerId);
      const box = this.canvas.getBoundingClientRect();
      const k = this.photo.width / box.width;
      hold = { k, x: this.draft[i].x - event.clientX * k, y: this.draft[i].y - event.clientY * k };
      this.magnify(i);
    });
    corner.addEventListener('pointermove', (event) => {
      if (!hold) return;
      this.moveCorner(i, event.clientX * hold.k + hold.x, event.clientY * hold.k + hold.y);
      this.magnify(i);
    });
    for (const name of ['pointerup', 'pointercancel']) {
      corner.addEventListener(name, () => {
        hold = null;
        this.loupe.hidden = true;
      });
    }
    corner.addEventListener('keydown', (event) => {
      const [x, y] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key] || [0, 0];
      if (!x && !y) return;
      event.preventDefault();
      const by = (Math.max(this.photo.width, this.photo.height) / 1000) * (event.shiftKey ? 10 : 1);
      this.moveCorner(i, this.draft[i].x + x * by, this.draft[i].y + y * by);
      this.magnify(i);
    });
    corner.addEventListener('blur', () => { this.loupe.hidden = true; });
  }

  magnify(i) {
    const { loupe, photo, draft } = this;
    const side = 240;
    const span = Math.max(photo.width, photo.height) / 11;
    const at = (p) => [((p.x - draft[i].x) / span + 0.5) * side, ((p.y - draft[i].y) / span + 0.5) * side];
    loupe.width = side;
    loupe.height = side;
    const ctx = loupe.getContext('2d');
    ctx.drawImage(photo, draft[i].x - span / 2, draft[i].y - span / 2, span, span, 0, 0, side, side);
    ctx.strokeStyle = getComputedStyle(this.paper).stroke;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(...at(draft[(i + 3) % 4]));
    ctx.lineTo(side / 2, side / 2);
    ctx.lineTo(...at(draft[(i + 1) % 4]));
    ctx.stroke();
    // Away from the finger.
    loupe.classList.toggle('scan-loupe-right', draft[i].x < photo.width / 2);
    loupe.hidden = false;
  }

  async fitted() {
    const corners = inOrder(this.draft);
    if (!corners) return;
    this.say('Laying the page flat…');
    await this.change((page) => {
      page.corners = corners;
      page.found = true;
    });
  }

  /* ---------- One PDF of them all ---------- */

  async use() {
    if (!this.pages.length || this.working) return;
    const { run } = this;
    this.busy(true);
    this.say('Putting the pages together…');
    let pdf;
    try {
      const pages = await this.written();
      if (run !== this.run) return;
      pdf = writePdf(pages);
    } catch {
      if (run !== this.run) return;
      this.busy(false);
      this.say('This device could not put the pages together. Remove some of them, or scan them in two parts.');
      return;
    }
    this.scans += 1;
    this.onFile(new File([pdf], `scan-${this.scans}.pdf`, { type: 'application/pdf' }));
    this.onState('used');
    this.close();
  }

  // The pages as they go into it: with the words across each, where there are any.
  async written() {
    const { run, words } = this;
    if (!words) return this.pages;
    const pages = [];
    for (const page of this.pages) {
      const picture = await open(pictureOf(page));
      const canvas = drawn(picture, Infinity);
      picture.close();
      writeAcross(canvas, words);
      const packed = page.ink ? { ink: await packInk(pixelsOf(canvas)) } : { jpeg: new Uint8Array(await (await jpegOf(canvas, PAGE_QUALITY)).arrayBuffer()) };
      canvas.width = 0;
      if (run !== this.run) return [];
      pages.push({ ...page, ...packed });
    }
    return pages;
  }
}
