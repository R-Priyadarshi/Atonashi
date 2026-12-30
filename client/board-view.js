/**
 * ATONASHI — The shared page, on the screen (Stage 52)
 *
 * A sheet of paper, the same on every device whatever its theme, so that "the red line" is red for
 * everybody. Lines are drawn as shapes and stay sharp at every size; words are text, with a field
 * over them while they are written. The page is 800 by 600 or 600 by 800 and is made larger or
 * smaller as a whole; places are counted in tenths of that (board.js).
 *
 * One finger, the mouse or a pen does what the chosen tool does. Two fingers zoom and move the
 * page, and so does the wheel. Once a pen has touched the page, a finger only moves it.
 */

import { INKS, TEXT_MOST, isWriter } from './board.js';

const SVG = 'http://www.w3.org/2000/svg';
const ZOOM_MOST = 6;
// How near the eraser has to come, and how far a press may stray and still be one, in pixels.
const RUB_PX = 14;
const STRAY_PX = 5;
// What the stage leaves free around the whole page, for its edge.
const EDGE_PX = 8;
// A line this young was the first of two fingers.
const YOUNG_MS = 200;
// How wide a line is, its edge over a picture, and how high a line of words, in tenths of a unit.
const LINE = 45;
const EDGE = 85;
const WORDS = 380;
const TRAIL_MS = 700;
const PICTURE_PX = 1600;
const PICTURE_SMALL_BYTES = 1_200_000;
const SAVED_PX = 2;
const TEXT_LEAST = 1200;
const GROUND = 50;
const SURE_MS = 6000;
const HINTS = Object.freeze({
  draw: '',
  write: 'Press where the words should go. Press words to change them, drag them to move them.',
  point: 'The others see where you point. Nothing of it stays on the page.',
  rub: 'Drag over what should go.',
});
const FULL = 'The page is full: erase something, or clear it.';
const FINGERS = 'Two fingers make the page larger and move it.';

/** The shape of a line: smooth from one middle between two places to the next, or a dot. */
export function pathOf(p) {
  if (p.length === 2) return `M${p[0]} ${p[1]}h1`;
  let path = `M${p[0]} ${p[1]}`;
  for (let k = 2; k + 2 < p.length; k += 2) path += `Q${p[k]} ${p[k + 1]} ${(p[k] + p[k + 2]) / 2} ${(p[k + 1] + p[k + 3]) / 2}`;
  return `${path}L${p.at(-2)} ${p.at(-1)}`;
}

function shape(name, className, parent) {
  const el = document.createElementNS(SVG, name);
  el.setAttribute('class', className);
  parent.append(el);
  return el;
}

/** A photo, a pasted picture or a video's picture as a JPEG of a size to send: nothing else that was in the file is in it. */
async function asJpeg(source) {
  const bitmap = source instanceof Blob ? await createImageBitmap(source, { imageOrientation: 'from-image' }) : source;
  const width = bitmap.videoWidth || bitmap.width;
  const height = bitmap.videoHeight || bitmap.height;
  const scale = Math.min(1, PICTURE_PX / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  if (bitmap.close) bitmap.close();
  const write = (quality) => new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', quality); });
  let blob = await write(0.86);
  if (blob && blob.size > PICTURE_SMALL_BYTES) blob = await write(0.6);
  canvas.width = 0;
  if (!blob) throw new Error('The picture could not be written');
  return new Uint8Array(await blob.arrayBuffer());
}

/** How much of the foot of the page the keyboard of a phone lies over, which leaves the page its size. */
export function keyboardHeight() {
  const seen = window.visualViewport;
  const under = seen && seen.scale === 1 ? window.innerHeight - seen.height - seen.offsetTop : 0;
  return under > 120 ? Math.round(under) : 0;
}

export class BoardView {
  /**
   * `apart`: what stays in reach beside the page, as a call does. `save(blob)` hands over the page
   * as a picture; `pictures`: whether this browser gives back what is drawn (Tor Browser does not).
   */
  constructor(root, session, { apart = [], pictures = true, save, onShown = () => {} }) {
    const $ = (id) => root.querySelector(`#board-${id}`);
    Object.assign(this, { root, session, apart, onShown });
    this.stateEl = $('state');
    this.hintEl = $('hint');
    this.heardEl = $('heard');
    this.bringBtn = $('bring');
    this.closeBtn = $('close');
    this.questionEl = $('question');
    this.undoBtn = $('undo');
    this.clearBtn = $('clear');
    this.fitBtn = $('fit');
    this.saveBtn = $('save');
    this.addEl = $('add');
    this.pictureInput = $('picture');
    this.stage = $('stage');
    this.page = $('page');
    this.textsEl = $('texts');
    this.tools = [...root.querySelectorAll('input[name="board-tool"]')];
    this.inks = [...root.querySelectorAll('input[name="board-ink"]')];

    const svg = $('drawing');
    this.image = shape('image', 'board-picture', svg);
    this.image.setAttribute('width', '100%');
    this.image.setAttribute('height', '100%');
    svg.setAttribute('stroke-width', LINE);
    // Over a picture every line has an edge of paper, drawn under all of them.
    const edges = shape('use', 'board-edges', svg);
    edges.setAttribute('href', '#board-lines');
    edges.setAttribute('stroke-width', EDGE);
    this.linesEl = shape('g', 'board-lines', svg);
    this.linesEl.id = 'board-lines';
    this.trailsEl = shape('g', 'board-trails', svg);
    this.svg = svg;

    this.lines = new Map(); // id → its shape
    this.texts = new Map(); // id → its element
    this.grown = new Map(); // lines to be drawn anew with the next picture of the screen
    this.trails = new Map(); // writer → where they point
    this.fingers = new Map(); // what touches the page now
    this.view = { by: 1, x: 0, y: 0 };
    this.hand = null; // what the pointer that is down is doing
    this.editor = null;
    this.pen = false;
    this.opener = null;
    this.kept = true; // nothing on the page that is not saved or on another device's

    for (const input of this.tools) input.onchange = () => this.choose();
    for (const input of this.inks) input.onchange = () => { if (this.tool === 'rub') this.choose('draw'); };
    this.undoBtn.onclick = () => session.undo();
    this.clearBtn.onclick = () => session.clear();
    this.fitBtn.onclick = () => this.zoom(1, 0, 0);
    this.saveBtn.onclick = async () => {
      this.finish();
      // What is drawn while the picture is written is not on it, and sets this back.
      this.kept = true;
      const picture = await this.asPicture();
      if (picture) save(picture);
      else this.kept = false;
    };
    $('hide').onclick = () => this.hide();
    this.closeBtn.onclick = () => this.close();
    const more = $('more');
    more.onclick = () => {
      const open = more.getAttribute('aria-expanded') !== 'true';
      more.setAttribute('aria-expanded', String(open));
      root.classList.toggle('is-more', open);
    };
    this.pictureInput.onchange = () => {
      const [file] = this.pictureInput.files || [];
      this.pictureInput.value = '';
      if (file) this.addPicture(file);
    };
    this.addEl.hidden = !pictures;
    this.saveBtn.hidden = !pictures;
    this.pictures = pictures;

    const { stage } = this;
    stage.addEventListener('pointerdown', (event) => this.down(event));
    stage.addEventListener('pointermove', (event) => this.move(event));
    for (const type of ['pointerup', 'pointercancel']) stage.addEventListener(type, (event) => this.up(event));
    stage.addEventListener('pointerleave', () => { if (this.tool === 'point' && !this.fingers.size) this.point(null); });
    // A phone opens its keyboard for a click alone.
    stage.addEventListener('click', (event) => this.click(event));
    stage.addEventListener('wheel', (event) => this.wheel(event), { passive: false });
    stage.addEventListener('contextmenu', (event) => event.preventDefault());
    this.page.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.target !== this.page || this.tool !== 'write') return;
      event.preventDefault();
      this.write(this.board.width / 10, this.free());
    });
    root.addEventListener('keydown', (event) => {
      if ((event.key !== 'z' && event.key !== 'Z') || !(event.ctrlKey || event.metaKey) || event.shiftKey || this.editor) return;
      event.preventDefault();
      session.undo();
    });
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => this.arrange()).observe(stage);
    // The keyboard of a phone lies over the page: what is left of the screen is all there is.
    const seen = window.visualViewport;
    if (seen) for (const type of ['resize', 'scroll']) seen.addEventListener(type, () => this.fitScreen());
    this.choose();
  }

  get board() {
    return this.session.board;
  }

  get tool() {
    return this.tools.find((input) => input.checked)?.value || 'draw';
  }

  get ink() {
    return Number(this.inks.find((input) => input.checked)?.value || 0);
  }

  get visible() {
    return !this.root.hidden;
  }

  /** Whether what is on the page would be lost with it here. */
  get onlyHere() {
    return !!this.board && !this.session.others && !this.board.empty && !this.kept;
  }

  choose(tool) {
    if (tool) for (const input of this.tools) input.checked = input.value === tool;
    if (this.tool !== 'point') this.point(null);
    if (this.tool !== 'write') this.finish();
    this.root.dataset.tool = this.tool;
    this.say(HINTS[this.tool]);
  }

  chooseInk(ink) {
    for (const input of this.inks) input.checked = Number(input.value) === ink;
  }

  // A line over the page for a while, which moves nothing under it.
  say(text, ms = 5000) {
    this.saying?.cancel();
    this.hintEl.textContent = text;
    this.saying = text ? this.hintEl.animate([{ opacity: 0 }, { opacity: 1, offset: 0.05 }, { opacity: 1, offset: 0.92 }, { opacity: 0 }], ms) : null;
  }

  /* ---------- Open, hidden and closed ---------- */

  show(opener = null) {
    if (!this.board) return;
    if (!this.visible) this.opener = opener;
    this.root.hidden = false;
    this.away(true);
    this.fitScreen();
    this.arrange();
    if (!this.told && window.matchMedia('(pointer: coarse)').matches) this.say(FINGERS);
    this.told = true;
    this.page.focus({ preventScroll: true });
    this.onShown();
  }

  /** Back to the app; the page stays open. */
  hide() {
    if (!this.visible) return;
    this.finish();
    this.point(null);
    this.root.hidden = true;
    this.away(false);
    this.opener?.focus?.({ preventScroll: true });
    this.onShown();
  }

  // Under the page lies the app, out of reach of the keyboard and of a screen reader.
  away(on) {
    document.body.classList.toggle('board-open', on);
    for (let el = this.root; el !== document.body; el = el.parentElement) {
      for (const other of el.parentElement.children) if (other !== el && !this.apart.includes(other) && other.tagName !== 'DIALOG') other.inert = on;
    }
  }

  // The last one to close a page loses it: that takes a second press.
  close() {
    if (this.onlyHere && !this.sure) {
      this.sure = setTimeout(() => this.unsure(), SURE_MS);
      this.closeBtn.textContent = 'Close anyway';
      this.say('Nobody else has this page: closing it loses what is on it.', SURE_MS);
      return;
    }
    this.session.close();
  }

  unsure() {
    if (!this.sure) return;
    clearTimeout(this.sure);
    this.sure = null;
    this.closeBtn.textContent = 'Close';
    this.say('');
  }

  /** What the app says about it: `who` has it open, a device that asks, and who can be brought in. */
  render({ who, question, bring }) {
    this.stateEl.textContent = who;
    this.questionEl.hidden = !question;
    if (question) {
      const [text, answers] = this.questionEl.children;
      const [yes, no] = answers.children;
      // Written once, as a screen reader reads out whatever is written here.
      if (question.text !== this.asked) {
        text.textContent = question.text;
        yes.textContent = question.yes;
        no.textContent = question.no;
      }
      yes.onclick = question.onYes;
      no.onclick = question.onNo;
    }
    this.asked = question ? question.text : '';
    this.bringBtn.hidden = !bring;
    if (bring) {
      this.bringBtn.textContent = bring.text;
      this.bringBtn.onclick = bring.onClick;
    }
    this.renderTools();
    if (!this.session.others) for (const writer of this.trails.keys()) if (writer !== this.board?.writer) this.endTrail(writer);
    // Whom a text was held for may have gone.
    for (const [id, el] of this.texts) {
      const item = this.board?.items.get(id);
      if (item) el.classList.toggle('is-held', this.session.busy(item));
    }
  }

  renderTools() {
    const { board } = this;
    this.undoBtn.disabled = !this.session.undos.length;
    this.clearBtn.disabled = !board || board.empty;
    this.saveBtn.disabled = !board || board.empty;
  }

  /* ---------- What is on it ---------- */

  paint(change) {
    if (change.all) this.redraw();
    for (const item of change.put || []) this.place(item);
    for (const id of change.off || []) this.remove(id);
    if (change.grew) this.draw(change.grew);
    if (change.picture) this.showPicture();
    if (change.point) this.trail(change.point);
    if (change.point || change.all) return;
    this.kept = false;
    this.unsure();
    this.renderTools();
  }

  redraw() {
    this.finish();
    this.hand = null;
    this.linesEl.replaceChildren();
    this.textsEl.replaceChildren();
    this.trailsEl.replaceChildren();
    for (const map of [this.lines, this.texts, this.trails, this.grown]) map.clear();
    const { board } = this;
    this.kept = true;
    this.unsure();
    this.showPicture();
    this.heardEl.textContent = '';
    if (!board) {
      this.view = { by: 1, x: 0, y: 0 };
      this.pen = false;
      if (this.visible) this.hide();
      return;
    }
    this.svg.setAttribute('viewBox', `0 0 ${board.width} ${board.height}`);
    this.page.style.width = `${board.width / 10}px`;
    this.page.style.height = `${board.height / 10}px`;
    for (const item of board.items.values()) this.place(item);
    if (!board.empty) this.kept = false;
    this.arrange();
  }

  place(item) {
    if (item.p) this.placeLine(item);
    else this.placeText(item);
  }

  placeLine(item) {
    let el = this.lines.get(item.id);
    if (!el) {
      el = document.createElementNS(SVG, 'path');
      el.order = item;
      // In the order they lie in: nearly always the last.
      let next = null;
      for (let last = this.linesEl.lastElementChild; last && under(item, last.order); last = last.previousElementSibling) next = last;
      this.linesEl.insertBefore(el, next);
      this.lines.set(item.id, el);
    }
    el.setAttribute('class', `board-line board-ink-${item.i}`);
    el.setAttribute('d', pathOf(item.p));
  }

  // However fast a line grows, it is drawn once for each picture of the screen.
  draw(item) {
    if (!this.grown.size) {
      requestAnimationFrame(() => {
        for (const line of this.grown.values()) this.lines.get(line.id)?.setAttribute('d', pathOf(line.p));
        this.grown.clear();
      });
    }
    this.grown.set(item.id, item);
  }

  placeText(item) {
    let el = this.texts.get(item.id);
    if (!el) {
      el = document.createElement('div');
      el.append(document.createElement('span'));
      this.textsEl.append(el);
      this.texts.set(item.id, el);
    }
    // Somebody else changed it at the same moment, and theirs holds.
    if (this.editor && this.editor.item.id === item.id && this.editor.item !== item) this.finish();
    const mine = this.editor?.item === item;
    const held = this.session.busy(item);
    const wasHeld = el.classList.contains('is-held');
    el.className = `board-text board-ink-${item.i}${mine ? ' is-written' : ''}${held ? ' is-held' : ''}`;
    el.dataset.id = item.id;
    el.style.left = `${item.x / 10}px`;
    el.style.top = `${item.y / 10}px`;
    el.style.maxWidth = `${(this.board.width - item.x) / 10}px`;
    // A last empty line has its height too.
    el.firstChild.textContent = mine || item.s.endsWith('\n') ? `${item.s}\u200b` : item.s;
    if (wasHeld && !held && this.visible) this.heardEl.textContent = item.s;
  }

  remove(id) {
    if (this.editor?.item.id === id) this.leave();
    if (this.hand?.item?.id === id) this.hand = { does: 'nothing' };
    for (const map of [this.lines, this.texts]) {
      map.get(id)?.remove();
      map.delete(id);
    }
    this.grown.delete(id);
  }

  showPicture() {
    const picture = this.board?.picture;
    if (this.pictureUrl) URL.revokeObjectURL(this.pictureUrl);
    this.pictureUrl = picture?.bytes ? URL.createObjectURL(new Blob([picture.bytes], { type: 'image/jpeg' })) : null;
    if (this.pictureUrl) this.image.setAttribute('href', this.pictureUrl);
    else this.image.removeAttribute('href');
    this.page.classList.toggle('has-picture', !!this.pictureUrl);
  }

  // `anew`: what was drawn over the picture before goes with it.
  async addPicture(source, { anew = false } = {}) {
    const { board } = this;
    let bytes = null;
    try { bytes = this.pictures && await asJpeg(source); } catch {}
    if (!board || this.board !== board) return false;
    if (!bytes) {
      this.say('This browser cannot open that picture.');
      return false;
    }
    if (anew && board.picture?.bytes) this.session.clear();
    this.session.setPicture(bytes);
    return true;
  }

  /* ---------- Its place on the screen ---------- */

  // The page as large as fits, times what it is zoomed by; what is larger than the stage is moved
  // within it, and what is smaller lies in the middle.
  arrange() {
    const { board, stage, view } = this;
    if (!board || !this.visible) return;
    const { clientWidth: w, clientHeight: h } = stage;
    const scale = Math.min((w - EDGE_PX * 2) / board.width, (h - EDGE_PX * 2) / board.height) * 10 * view.by;
    const within = (at, size, room) => (size <= room ? (room - size) / 2 : Math.max(room - size, Math.min(0, at)));
    view.scale = scale;
    if (this.editor) this.keepInSight(w, h);
    view.x = within(view.x, (board.width / 10) * scale, w);
    view.y = within(view.y, (board.height / 10) * scale, h);
    this.page.style.transform = `translate(${view.x}px, ${view.y}px) scale(${scale})`;
    this.page.style.setProperty('--px', 1 / scale);
    this.fitBtn.hidden = view.by === 1;
  }

  // What is being written, as it grows and when a phone's keyboard comes.
  keepInSight(w, h) {
    const { view } = this;
    const { item } = this.editor;
    const el = this.texts.get(item.id);
    const shown = (at, from, size, room) => Math.max(-from, Math.min(at, room - from - size));
    view.x = shown(view.x, (item.x / 10) * view.scale, el.offsetWidth * view.scale, w);
    view.y = shown(view.y, (item.y / 10) * view.scale, el.offsetHeight * view.scale, h);
  }

  // Larger or smaller by `by` in all, with what lies under a place of the stage staying there.
  zoom(by, x, y) {
    const { view } = this;
    const next = Math.max(1, Math.min(ZOOM_MOST, by));
    const ratio = next / view.by;
    view.x = x - (x - view.x) * ratio;
    view.y = y - (y - view.y) * ratio;
    view.by = next;
    this.arrange();
  }

  fitScreen() {
    if (!this.visible) return;
    const under = keyboardHeight();
    this.root.style.top = under ? `${window.visualViewport.offsetTop}px` : '';
    this.root.style.bottom = under ? `${under}px` : '';
    this.root.classList.toggle('is-lifted', under > 0);
  }

  wheel(event) {
    if (!this.board || event.target.closest('.board-field')) return;
    if (event.ctrlKey || event.metaKey) {
      const box = this.stage.getBoundingClientRect();
      this.zoom(this.view.by * Math.exp(-event.deltaY * (event.deltaMode ? 0.05 : 0.01)), event.clientX - box.left, event.clientY - box.top);
    } else if (this.view.by > 1) {
      const step = event.deltaMode ? 24 : 1;
      this.view.x -= event.deltaX * step;
      this.view.y -= event.deltaY * step;
      this.arrange();
    } else {
      return;
    }
    event.preventDefault();
  }

  at({ clientX, clientY }) {
    const box = this.page.getBoundingClientRect();
    return this.board.on(((clientX - box.left) / box.width) * this.board.width, ((clientY - box.top) / box.height) * this.board.height);
  }

  /* ---------- The hand ---------- */

  down(event) {
    if (!this.board || event.button !== 0 || event.target.closest('.board-field')) return;
    if (event.pointerType === 'pen') this.pen = true;
    this.fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    try { this.stage.setPointerCapture(event.pointerId); } catch {}
    if (this.fingers.size === 2) {
      this.pinch();
      return;
    }
    if (this.fingers.size > 1) return;
    // Whoever goes on has read what was said, or needs what lies under it.
    this.unsure();
    this.say('');
    this.pressed = null;
    const hand = { does: 'nothing', id: event.pointerId, from: { x: event.clientX, y: event.clientY }, began: performance.now() };
    this.hand = hand;
    if (this.editor) {
      // A press beside the words ends them, and is for nothing else.
      event.preventDefault();
      this.finish();
      return;
    }
    if (this.pen && event.pointerType === 'touch') {
      Object.assign(hand, { does: 'move', x: this.view.x, y: this.view.y });
      return;
    }
    const place = this.at(event);
    const onPage = !!event.target.closest('.board-page');
    const { tool } = this;
    if (tool === 'write') {
      const text = event.target.closest('.board-text');
      const item = text && this.board.items.get(text.dataset.id);
      Object.assign(hand, { does: 'write', item: item && !this.session.busy(item) ? item : null, place });
      // Its click is aimed at the stage, as the pointer is held there: what was pressed is known here.
      if (hand.item || (!text && onPage)) this.pressed = hand;
      return;
    }
    // Neither a drag of the page nor the choice of a text.
    event.preventDefault();
    this.page.focus({ preventScroll: true });
    if (tool === 'point') {
      hand.does = 'point';
      this.point(place);
    } else if (tool === 'rub') {
      Object.assign(hand, { does: 'rub', place });
      this.rub(place, place);
    } else if (onPage) {
      const line = this.session.draw(this.ink, place.x, place.y);
      if (!line) {
        this.say(FULL);
        return;
      }
      Object.assign(hand, { does: 'draw', item: line, first: line });
      this.paint({ put: [line] });
    }
  }

  move(event) {
    const finger = this.fingers.get(event.pointerId);
    if (!finger) {
      if (this.tool === 'point' && this.board && !this.fingers.size && event.pointerType !== 'touch') this.point(this.at(event));
      return;
    }
    finger.x = event.clientX;
    finger.y = event.clientY;
    const { hand } = this;
    if (hand?.does === 'pinch') {
      this.pinched();
      return;
    }
    if (!hand || hand.id !== event.pointerId) return;
    if (hand.does === 'move') {
      this.view.x = hand.x + event.clientX - hand.from.x;
      this.view.y = hand.y + event.clientY - hand.from.y;
      this.arrange();
    } else if (hand.does === 'point') {
      this.point(this.at(event));
    } else if (hand.does === 'rub') {
      const place = this.at(event);
      this.rub(hand.place, place);
      hand.place = place;
    } else if (hand.does === 'draw') {
      const places = [];
      // Every place the pointer was at since, not only where it is now.
      const all = event.getCoalescedEvents?.() || [];
      for (const each of all.length ? all : [event]) {
        const { x, y } = this.at(each);
        places.push(x, y);
      }
      const line = this.session.drawOn(hand.item, places);
      if (line) {
        hand.item = line;
      } else {
        if (this.board.full) this.say(FULL);
        this.session.drawn();
        hand.does = 'nothing';
      }
    } else if (hand.does === 'write' && hand.item && (hand.was || Math.hypot(event.clientX - hand.from.x, event.clientY - hand.from.y) > STRAY_PX)) {
      this.drag(hand, this.at(event));
    }
  }

  up(event) {
    if (!this.fingers.delete(event.pointerId)) return;
    const { hand } = this;
    if (!hand || (hand.does === 'pinch' ? this.fingers.size > 1 : hand.id !== event.pointerId)) return;
    if (hand.does === 'draw') this.session.drawn();
    else if (hand.does === 'rub') this.session.rubbedOut();
    else if (hand.does === 'point') this.point(null);
    else if (hand.was) this.session.written(hand.item, hand.was);
    // Of two fingers the one still down does nothing more.
    this.hand = hand.does === 'pinch' && this.fingers.size ? { does: 'nothing' } : null;
  }

  // The second of two fingers. What the first had only just begun was not meant.
  pinch() {
    const { hand } = this;
    if (hand?.does === 'draw') {
      this.session.drawn();
      if (performance.now() - hand.began < YOUNG_MS && hand.item === hand.first) this.session.undo();
    } else if (hand?.does === 'point') {
      this.point(null);
    } else if (hand?.does === 'rub') {
      this.session.rubbedOut();
    } else if (hand?.was) {
      this.session.written(hand.item, hand.was);
    }
    this.pressed = null;
    const { across, x, y } = this.span();
    this.hand = { does: 'pinch', across, by: this.view.by, x, y };
  }

  span() {
    const box = this.stage.getBoundingClientRect();
    const [a, b] = [...this.fingers.values()];
    return { across: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), x: (a.x + b.x) / 2 - box.left, y: (a.y + b.y) / 2 - box.top };
  }

  pinched() {
    const { hand } = this;
    const { across, x, y } = this.span();
    this.view.x += x - hand.x;
    this.view.y += y - hand.y;
    Object.assign(hand, { x, y });
    this.zoom((hand.by * across) / hand.across, x, y);
  }

  /* ---------- Its tools ---------- */

  rub(from, to) {
    const reach = (RUB_PX / this.view.scale) * 10;
    const ids = this.board.linesNear(from.x, from.y, to.x, to.y, reach);
    for (const [id, el] of this.texts) {
      const item = this.board.items.get(id);
      if (!item || this.session.busy(item)) continue;
      const box = { x: item.x, y: item.y, right: item.x + el.offsetWidth * 10, bottom: item.y + el.offsetHeight * 10 };
      if (to.x >= box.x && to.x <= box.right && to.y >= box.y && to.y <= box.bottom) ids.push(id);
    }
    if (ids.length) this.session.rub(ids);
  }

  point(place) {
    if (!this.board || (!place && !this.pointing)) return;
    this.pointing = !!place;
    this.session.point(this.ink, place);
    this.trail({ w: this.board.writer, i: this.ink, ...place });
  }

  click(event) {
    const { pressed } = this;
    this.pressed = null;
    if (!pressed || pressed.was || !this.board || Math.hypot(event.clientX - pressed.from.x, event.clientY - pressed.from.y) > STRAY_PX * 2) return;
    if (pressed.item) this.edit(pressed.item);
    else this.write(pressed.place.x, pressed.place.y - WORDS / 2);
  }

  // New words, so far within the page that a few fit on their line.
  write(x, y) {
    const { board } = this;
    const item = this.session.write(this.ink, Math.min(x, board.width - TEXT_LEAST), Math.max(0, Math.min(y, board.height - WORDS)));
    if (!item) {
      this.say(FULL);
      return;
    }
    this.place(item);
    this.edit(item, true);
  }

  // Where words written without a pointer go: under the lowest there are.
  free() {
    let y = this.board.height / 10;
    for (const el of this.texts.values()) y = Math.max(y, (el.offsetTop + el.offsetHeight) * 10);
    return y;
  }

  edit(item, isNew = false) {
    const el = this.texts.get(item.id);
    if (!el || this.session.busy(item)) return;
    this.say('');
    const was = isNew ? null : { s: item.s, x: item.x, y: item.y, i: item.i };
    const field = document.createElement('textarea');
    Object.assign(field, { className: 'board-field', value: item.s, maxLength: TEXT_MOST, rows: 1, autocomplete: 'off', spellcheck: false });
    field.setAttribute('form', 'alone-board-field');
    field.setAttribute('aria-label', 'Words on the page');
    this.editor = { item, was, field };
    el.append(field);
    if (was) this.session.change(item, { o: 1 });
    else this.placeText(item);
    this.root.classList.add('is-typing');
    field.oninput = () => {
      this.session.change(item, { s: field.value });
      if (this.view.by > 1) this.arrange();
    };
    field.onblur = () => this.finish();
    field.onkeydown = (event) => {
      if (event.key !== 'Escape' && !(event.key === 'Enter' && (event.ctrlKey || event.metaKey))) return;
      // This Esc was for the words, not for a quick exit.
      event.preventDefault();
      this.finish();
      this.page.focus({ preventScroll: true });
    };
    field.focus({ preventScroll: true });
    field.setSelectionRange(item.s.length, item.s.length);
  }

  // The words are done; the field over them goes.
  finish() {
    const { editor } = this;
    if (!editor) return;
    this.leave();
    if (this.board?.items.get(editor.item.id) === editor.item) this.session.written(editor.item, editor.was);
  }

  leave() {
    const { field } = this.editor;
    this.editor = null;
    field.onblur = null;
    field.remove();
    this.root.classList.remove('is-typing');
  }

  drag(hand, place) {
    const { item } = hand;
    const { board } = this;
    if (!hand.was) {
      hand.was = { s: item.s, x: item.x, y: item.y, i: item.i };
      hand.off = { x: hand.place.x - item.x, y: hand.place.y - item.y };
    }
    const moved = this.session.change(item, {
      x: Math.max(0, Math.min(board.width - TEXT_LEAST, place.x - hand.off.x)),
      y: Math.max(0, Math.min(board.height - WORDS, place.y - hand.off.y)),
      o: 1,
    });
    if (!moved) this.hand = { does: 'nothing' };
  }

  /** Words or a picture from elsewhere: pasted, or dropped here. */
  paste(text) {
    const words = text.trim().slice(0, TEXT_MOST);
    const item = words && this.session.write(this.ink, this.board.width / 10, this.free());
    if (!item) return;
    this.session.change(item, { s: words });
    this.session.written(item, null);
  }

  /* ---------- Where somebody points ---------- */

  trail({ w, i, x, y }) {
    if (!isWriter(w)) return;
    let trail = this.trails.get(w);
    if (x === undefined && !trail) return;
    if (!trail) {
      const el = shape('g', '', this.trailsEl);
      trail = { el, way: shape('path', 'board-way', el), dot: shape('circle', 'board-dot', el), places: [] };
      this.trails.set(w, trail);
    }
    if (x === undefined) {
      trail.over = performance.now();
    } else {
      trail.over = 0;
      trail.el.setAttribute('class', `board-trail board-ink-${Math.min(i, INKS - 1)}`);
      trail.places.push([x, y, performance.now()]);
    }
    if (!this.trailing) this.trailing = requestAnimationFrame(() => this.moveTrails());
  }

  // The way fades behind the point; the point stays until its hand is lifted.
  moveTrails() {
    this.trailing = 0;
    const now = performance.now();
    let moving = false;
    for (const [writer, trail] of this.trails) {
      while (trail.places.length > 1 && now - trail.places[0][2] > TRAIL_MS) trail.places.shift();
      const [x, y] = trail.places.at(-1);
      trail.way.setAttribute('d', pathOf(trail.places.flatMap(([px, py]) => [px, py])));
      for (const [name, value] of [['cx', x], ['cy', y], ['r', 80 / this.view.scale]]) trail.dot.setAttribute(name, value);
      trail.way.setAttribute('stroke-width', 60 / this.view.scale);
      trail.dot.setAttribute('stroke-width', 20 / this.view.scale);
      if (trail.over && now - trail.over > TRAIL_MS / 2) this.endTrail(writer);
      else if (trail.over || trail.places.length > 1) moving = true;
    }
    if (moving) this.trailing = requestAnimationFrame(() => this.moveTrails());
  }

  endTrail(writer) {
    this.trails.get(writer)?.el.remove();
    this.trails.delete(writer);
  }

  /* ---------- As a picture ---------- */

  /** The page as it is seen here, as a PNG. */
  async asPicture() {
    const { board, page } = this;
    const scale = SAVED_PX / 10;
    const canvas = document.createElement('canvas');
    canvas.width = board.width * scale;
    canvas.height = board.height * scale;
    const ctx = canvas.getContext('2d');
    const look = getComputedStyle(page);
    const paper = look.getPropertyValue('--paper');
    const inks = Array.from({ length: INKS }, (_, i) => look.getPropertyValue(`--ink-${i}`));
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    // One that is damaged is not seen here either.
    const { picture } = board;
    const bitmap = picture?.bytes && await createImageBitmap(new Blob([picture.bytes], { type: 'image/jpeg' })).catch(() => null);
    if (bitmap) {
      const by = Math.min(board.width / bitmap.width, board.height / bitmap.height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, (board.width - bitmap.width * by) / 2, (board.height - bitmap.height * by) / 2, bitmap.width * by, bitmap.height * by);
      bitmap.close();
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const lines = [...board.items.values()].filter((item) => item.p).sort((a, b) => (under(a, b) ? -1 : 1));
    for (const edge of picture?.bytes ? [true, false] : [false]) {
      ctx.lineWidth = edge ? EDGE : LINE;
      for (const { i, p } of lines) {
        ctx.strokeStyle = edge ? paper : inks[i];
        ctx.stroke(new Path2D(pathOf(p)));
      }
    }
    const box = page.getBoundingClientRect();
    const by = board.width / box.width;
    for (const [id, el] of this.texts) this.writeText(ctx, el, board.items.get(id), box, by, picture?.bytes ? paper : null, inks);
    const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/png'); });
    canvas.width = 0;
    return blob;
  }

  // The words line by line, broken where this screen breaks them.
  writeText(ctx, el, item, box, by, ground, inks) {
    if (!item || !item.s.trim()) return;
    const node = el.firstChild.firstChild;
    const style = getComputedStyle(el);
    ctx.font = `${style.fontWeight} ${parseFloat(style.fontSize) * 10}px ${style.fontFamily}`;
    if (ground) {
      ctx.globalAlpha = 0.86;
      ctx.fillStyle = ground;
      ctx.fillRect(item.x - GROUND, item.y - GROUND, el.offsetWidth * 10 + GROUND * 2, el.offsetHeight * 10 + GROUND * 2);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = inks[item.i];
    for (const { text, left, top, height } of linesOf(node)) {
      const { fontBoundingBoxAscent: above, fontBoundingBoxDescent: below } = ctx.measureText(text);
      ctx.fillText(text, (left - box.left) * by, (top - box.top + (height * above) / (above + below)) * by);
    }
  }
}

const under = (a, b) => a.at < b.at || (a.at === b.at && a.id < b.id);

function linesOf(node) {
  const range = document.createRange();
  const lines = [];
  let line = null;
  const text = node.data;
  for (let k = 0; k < text.length; k += 1) {
    range.setStart(node, k);
    range.setEnd(node, k + 1);
    const box = range.getBoundingClientRect();
    if (!box.height || text[k] === '\n' || text[k] === '\u200b') continue;
    if (!line || Math.abs(box.top - line.top) > box.height / 2) {
      line = { text: '', left: box.left, top: box.top, height: box.height };
      lines.push(line);
    }
    line.text += text[k];
    line.left = Math.min(line.left, box.left);
  }
  return lines;
}
