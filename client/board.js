/**
 * ATONASHI — The shared page: what is on it (Stage 52)
 *
 * A page that several devices write and draw on at once. Each holds all of it in memory and tells
 * the others what it changes. Nothing says which change came first, and nothing needs to: in
 * whatever order the same changes arrive, and however often, every device ends with the same page.
 *
 * - A line or a text has an id no other device makes, and `at`, a number above all its device had
 *   seen, which is the order they lie in.
 * - `n` counts how often it was taken off the page and put back. The higher count holds, and an odd
 *   one is off. Of what is off, a device keeps the id and the count alone; the one that took it off
 *   can put it back, and sends it anew.
 * - A line only grows, so the longer one holds.
 * - A text changes as a whole: the higher version `v` holds and, of two alike, the one whose
 *   writer `w` sorts last.
 * - There is one picture, under everything. The later one holds, and none is a picture too.
 *
 * Places are whole numbers, in tenths of a unit; a page is 800 units by 600, or 600 by 800.
 * The screen (board-view.js) and the connections (board-session.js) are not known here.
 */

export const INKS = 5;
export const LINE_POINTS = 1000;
export const TEXT_MOST = 1000;
const LONG_SIDE = 8000;
const SHORT_SIDE = 6000;
// What one device puts on a page, and what it takes from others who did so at the same moment.
const ITEMS_FULL = 4000;
const POINTS_FULL = 300_000;
const SLACK = 2;
export const PICTURE_MOST_BYTES = 4 * 1024 * 1024;
const PICTURE_MOST_PX = 4096;
const ORDER_MOST = 2 ** 40;

const ID = /^[a-z0-9]{8}\.[a-z0-9]{1,6}$/;
const WRITER = /^[a-z0-9]{8}$/;
const PAGE = /^[a-z0-9]{16}$/;
const LETTERS = 'abcdefghijklmnopqrstuvwxyz0123456789';

const whole = (value, least, most) => Number.isInteger(value) && value >= least && value <= most;

export const isPageId = (value) => typeof value === 'string' && PAGE.test(value);
export const isWriter = (value) => typeof value === 'string' && WRITER.test(value);
export const isItemId = (value) => typeof value === 'string' && ID.test(value);

// 252 is the most whole times 36 goes into a byte: each letter is as likely as the next.
export function randomName(length) {
  let name = '';
  while (name.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) if (byte < 252 && name.length < length) name += LETTERS[byte % 36];
  }
  return name;
}

/** The width and height a JPEG says it has, or null when it is none. */
export function jpegSize(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const two = (at) => bytes[at] * 256 + bytes[at + 1];
  for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff;) {
    const marker = bytes[at + 1];
    if (marker === 0xff) at += 1;
    // A frame's header: any of C0 to CF but the three that hold something else.
    else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: two(at + 7), height: two(at + 5) };
    else at += 2 + two(at + 2);
  }
  return null;
}

// How far a point is from the piece of a line between two others, squared.
function apart2(x, y, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const along = dx || dy ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return (x - ax - along * dx) ** 2 + (y - ay - along * dy) ** 2;
}

export class Board {
  constructor({ id = randomName(16), tall = false } = {}) {
    this.id = id;
    this.writer = randomName(8);
    this.items = new Map(); // id → a line { id, at, n, i, p } or a text { id, at, n, i, v, w, x, y, s, o }
    this.off = new Map(); // id → the count it is off with
    this.picture = null; // { id, at, bytes, width, height }, without bytes where it was taken away
    this.points = 0;
    this.seen = 0;
    this.made = 0;
    this.shape(tall);
  }

  shape(tall) {
    this.tall = tall;
    this.width = tall ? SHORT_SIDE : LONG_SIDE;
    this.height = tall ? LONG_SIDE : SHORT_SIDE;
  }

  /** Becomes the page another device opened at the same moment, with what is on this one. */
  become(id, tall) {
    this.id = id;
    this.shape(tall);
    for (const item of this.items.values()) this._fit(item);
  }

  // What lay beyond the edge of a page of another shape lies on it.
  _fit(item) {
    if (item.p) item.p = item.p.map((value, k) => Math.min(value, k % 2 ? this.height : this.width));
    else Object.assign(item, this.on(item.x, item.y));
    return item;
  }

  get empty() {
    return this.items.size === 0 && !(this.picture && this.picture.bytes);
  }

  /** No more goes on it until something is taken off, or the page is cleared. */
  get full() {
    return this.items.size + this.off.size >= ITEMS_FULL || this.points >= POINTS_FULL;
  }

  on(x, y) {
    return { x: Math.max(0, Math.min(this.width, Math.round(x))), y: Math.max(0, Math.min(this.height, Math.round(y))) };
  }

  /* ---------- Changes made here. Each returns what the others are told. ---------- */

  _next() {
    this.seen = Math.min(this.seen + 1, ORDER_MOST);
    this.made += 1;
    return { id: `${this.writer}.${this.made.toString(36)}`, at: this.seen, n: 0 };
  }

  line(ink, x, y) {
    const { x: px, y: py } = this.on(x, y);
    const item = { ...this._next(), i: ink, p: [px, py] };
    this.items.set(item.id, item);
    this.points += 1;
    return item;
  }

  /** Adds a place to a line, unless it is where the line ends already. */
  lead(item, x, y) {
    const place = this.on(x, y);
    if (item.p.at(-2) === place.x && item.p.at(-1) === place.y) return false;
    item.p.push(place.x, place.y);
    this.points += 1;
    return true;
  }

  text(ink, x, y) {
    const item = { ...this._next(), i: ink, v: 0, w: this.writer, ...this.on(x, y), s: '', o: 1 };
    this.items.set(item.id, item);
    return item;
  }

  rewrite(item, change) {
    return this._fit(Object.assign(item, change, { v: item.v + 1, w: this.writer }));
  }

  /** Takes these off the page; returns them, as putBack() wants them. */
  takeOff(ids) {
    const taken = [];
    for (const id of ids) {
      const item = this.items.get(id);
      if (!item) continue;
      this._forget(item, item.n + 1);
      taken.push(item);
    }
    return taken;
  }

  putBack(items) {
    return items.map((item) => {
      const back = this._fit({ ...item, n: (this.off.get(item.id) ?? item.n) + 1 });
      if (back.o) back.o = 0;
      this._place(back);
      return back;
    });
  }

  /** A JPEG, or null for none. */
  setPicture(bytes) {
    const { id, at } = this._next();
    return this.takePicture({ id, at }, bytes);
  }

  _place(item) {
    const old = this.items.get(item.id);
    if (old && old.p) this.points -= old.p.length / 2;
    if (item.p) this.points += item.p.length / 2;
    this.off.delete(item.id);
    this.items.set(item.id, item);
  }

  _forget(item, count) {
    if (item.p) this.points -= item.p.length / 2;
    this.items.delete(item.id);
    this.off.set(item.id, count);
  }

  /* ---------- What the others say ---------- */

  _count(id) {
    return this.items.get(id)?.n ?? this.off.get(id) ?? -1;
  }

  _roomFor(id, points) {
    return (this.items.has(id) || this.off.has(id) || this.items.size + this.off.size < ITEMS_FULL * SLACK)
      && this.points + points <= POINTS_FULL * SLACK;
  }

  // An item as this page keeps it, from one that came over the wire, or null when it is none.
  _read(raw) {
    if (!raw || !isItemId(raw.id) || !whole(raw.at, 1, ORDER_MOST) || !whole(raw.n, 0, ORDER_MOST) || raw.n % 2 || !whole(raw.i, 0, INKS - 1)) return null;
    const { id, at, n, i } = raw;
    if (raw.p !== undefined) {
      const p = this._places(raw.p, 0, 0);
      return p && p.length ? { id, at, n, i, p } : null;
    }
    const { v, w, x, y, s, o } = raw;
    if (!whole(v, 0, ORDER_MOST) || !isWriter(w) || !whole(x, 0, this.width) || !whole(y, 0, this.height)) return null;
    if (typeof s !== 'string' || s.length > TEXT_MOST || (o !== 0 && o !== 1)) return null;
    return { id, at, n, i, v, w, x, y, s: tidy(s), o };
  }

  // Places are sent as steps, each from the one before.
  _places(steps, x, y) {
    if (!Array.isArray(steps) || steps.length % 2 || steps.length > LINE_POINTS * 2 || !steps.every(Number.isInteger)) return null;
    const places = [];
    for (let k = 0; k < steps.length; k += 2) {
      x += steps[k];
      y += steps[k + 1];
      if (!whole(x, 0, this.width) || !whole(y, 0, this.height)) return null;
      places.push(x, y);
    }
    return places;
  }

  /** Items put on the page or changed; returns those that made a difference. */
  put(list) {
    const news = [];
    for (const raw of Array.isArray(list) ? list : []) {
      const item = this._read(raw);
      if (!item || !this._roomFor(item.id, item.p ? item.p.length / 2 : 0)) continue;
      this.seen = Math.max(this.seen, item.at);
      const count = this._count(item.id);
      const old = this.items.get(item.id);
      if (item.n < count || (item.n === count && old && !newer(item, old))) continue;
      this._place(item);
      news.push(item);
    }
    return news;
  }

  /** Steps added to a line that had `k` places; returns the line if it grew. */
  grow({ id, n, k: from, p: steps }) {
    const item = this.items.get(id);
    if (!item || !item.p || item.n !== n || !whole(from, 1, item.p.length / 2)) return null;
    const places = this._places(steps, item.p[from * 2 - 2], item.p[from * 2 - 1]);
    const known = item.p.length / 2 - from;
    if (!places || places.length / 2 <= known || from + places.length / 2 > LINE_POINTS || !this._roomFor(id, places.length / 2)) return null;
    for (let k = known * 2; k < places.length; k += 1) item.p.push(places[k]);
    this.points += places.length / 2 - known;
    return item;
  }

  /** `pairs`: [id, count] of what was taken off; returns those that were news here. */
  gone(pairs) {
    const news = [];
    for (const pair of Array.isArray(pairs) ? pairs : []) {
      if (!Array.isArray(pair) || !isItemId(pair[0]) || !whole(pair[1], 1, ORDER_MOST) || pair[1] % 2 === 0) continue;
      const [id, count] = pair;
      if (count <= this._count(id) || !this._roomFor(id, 0)) continue;
      const item = this.items.get(id);
      if (item) this._forget(item, count);
      else this.off.set(id, count);
      news.push([id, count]);
    }
    return news;
  }

  /** Whether a picture is a later one than this page has. */
  laterPicture({ id, at }) {
    const { picture } = this;
    return isItemId(id) && whole(at, 1, ORDER_MOST) && (!picture || at > picture.at || (at === picture.at && id > picture.id));
  }

  /** The whole of a picture another device announced, or null for none; returns whether it is one. */
  takePicture({ id, at }, bytes) {
    const size = bytes ? jpegSize(bytes) : { width: 0, height: 0 };
    if (!size || (bytes && !(whole(size.width, 1, PICTURE_MOST_PX) && whole(size.height, 1, PICTURE_MOST_PX)))) return false;
    this.seen = Math.max(this.seen, at);
    this.picture = { id, at, bytes, ...size };
    return true;
  }

  /* ---------- What is where ---------- */

  /** The ids of the lines within `reach` of the way from one place to another. */
  linesNear(ax, ay, bx, by, reach) {
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / reach));
    const ids = [];
    for (const { id, p } of this.items.values()) {
      if (!p) continue;
      search: for (let step = 0; step <= steps; step += 1) {
        const x = ax + (bx - ax) * (step / steps);
        const y = ay + (by - ay) * (step / steps);
        for (let k = 0; k < p.length; k += 2) {
          const next = k + 2 < p.length ? k + 2 : k;
          if (apart2(x, y, p[k], p[k + 1], p[next], p[next + 1]) > reach * reach) continue;
          ids.push(id);
          break search;
        }
      }
    }
    return ids;
  }
}

// Of two of one id and one count: the longer line, or the later version of a text.
function newer(item, old) {
  if (item.p) return !!old.p && item.p.length > old.p.length;
  return !old.p && (item.v > old.v || (item.v === old.v && item.w > old.w));
}

// Lines end as they do here, and nothing else in a text is a command to anything.
function tidy(text) {
  return text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
}

/** A line's places as steps, from the place numbered `from`: what goes over the wire. */
export function steps(places, from = 0) {
  const out = [];
  for (let k = from * 2; k < places.length; k += 1) out.push(places[k] - (k >= 2 ? places[k - 2] : 0));
  return out;
}

export const toWire = (item) => (item.p ? { ...item, p: steps(item.p) } : item);
