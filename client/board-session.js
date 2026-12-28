/**
 * ATONASHI — The shared page: who has it open, and what they are told (Stage 52)
 *
 * One page at a time. The device that opens it asks another, which sees nothing and sends nothing
 * until the person there opens it too; from then on each tells the other what it changes, sealed
 * with keys of their connection (app.js). The page is in the memory of the devices that have it
 * open and nowhere else: closing it wipes it here, and the last one to close it ends it.
 *
 * The devices in a room are connected to the one that made it, which passes on what each of them
 * changes to the others, and tells each how many others see the page. After a connection broke, two
 * devices that still have the same page open tell each other all of it: what both know already
 * changes nothing (board.js).
 *
 * `io` is what the page and its connections do for it:
 *   send(l, bytes)        gives a device these, after those it was given before
 *   room(l, size)         resolves when so many bytes of a picture may go, as beside a call
 *   maker()               whether this device made the room
 *   token(l)              what the device on a connection is known by
 *   relayed(l)            whether that connection goes through the relay
 *   asked(l, ask)         a device asks this one to open its page: { others }, or null: it no longer does
 *   opened(l)             the page is open on both now
 *   ended(l, why)         it no longer is, or was not opened there: 'no', 'left', 'gone' or 'closed' here
 *   paint(change)         something on the page changed: { put }, { grew }, { off }, { picture }, { all }, { point }
 *   render()              who has the page open changed
 */

import {
  Board, LINE_POINTS, PICTURE_MOST_BYTES, INKS, isItemId, isPageId, isWriter, steps, toWire,
} from './board.js';

// How often a device tells what it does: through the relay less, which counts messages.
const GAP_MS = 33;
const RELAY_GAP_MS = 100;
const MESSAGE_BYTES = 12_000;
// Each message is as long as this or a whole number of times as long, so that what goes over the
// wire does not tell how long the words are that somebody writes.
const EVEN_BYTES = 256;
// A picture goes in pieces, and of those on their way there are never more than this, so that a line
// drawn meanwhile does not wait behind the whole of it. The other device says how far it has come.
const PIECE = 1;
const PIECE_BYTES = 16_000;
const AHEAD_BYTES = 128_000;
const GOT_BYTES = 64_000;
const UNDO_MOST = 500;
const SHUT_KEPT = 16;
const OTHERS_MOST = 64;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class BoardSession {
  constructor(io, clock = globalThis) {
    this.io = io;
    this.clock = clock;
    this.board = null;
    // connection → { state: 'asked' | 'in' | 'away', token, back, and the pictures `coming` and `going` }
    this.peers = new Map();
    this.asks = new Map(); // connection → what it asks, until the person here answers
    this.shut = []; // pages closed here, in case a device that did not hear it asks again
    this.further = 0; // on a guest: how many more see the page, as the maker of the room says
    this._reset();
  }

  _reset() {
    this.undos = [];
    this.met = false; // whether another device has had this page open
    this.writers = new Map(); // writer of a text → the connection it came over
    this.pending = new Set(); // ids of what changed here and was not told yet
    this.toldPlaces = new Map(); // id of a line being drawn → how many of its places were told
    this.pointer = undefined;
    this.rubbed = null;
    this.clock.clearTimeout(this.timer);
    this.timer = null;
  }

  /* ---------- Who has it open ---------- */

  with(state) {
    return [...this.peers].filter(([, peer]) => peer.state === state).map(([l]) => l);
  }

  /** How many other devices see this page now. */
  get others() {
    const here = this.with('in').length;
    return here && !this.io.maker() ? here + this.further : here;
  }

  open(tall) {
    if (this.board) return;
    this.board = new Board({ tall });
    this._reset();
    this.io.paint({ all: true });
  }

  ask(l) {
    if (!this.board) return;
    const before = this.peers.get(l);
    this.peers.set(l, { state: 'asked', token: this.io.token(l), back: !!before && before.back, coming: null });
    this._question(l);
    this.io.render();
  }

  // `again`: the device had this page open when the connection broke.
  _question(l) {
    const { id, tall } = this.board;
    this._say(l, { t: 'ask', page: id, tall, again: this.peers.get(l).back, others: this.with('in').length, has: this._has() });
  }

  /** The person here answers a device that asked. */
  answer(l, yes) {
    const ask = this.asks.get(l);
    if (!ask) return;
    this.asks.delete(l);
    if (!yes) {
      this._say(l, { t: 'no' });
      this.io.render();
      return;
    }
    // Others have a page open with this device: the one that asked is brought onto that.
    if (this.board && this.io.maker() && this.with('in').length) {
      this.ask(l);
      return;
    }
    this._take(ask);
    this._join(l, ask.has, true);
  }

  // The page another device asked this one to. What was put on one of this device's own, while
  // nobody had opened it, goes along; one that others have seen stays between them, and closes.
  _take({ page, tall }) {
    this.shut = this.shut.filter((id) => id !== page);
    if (this.board && !this.met) {
      this.board.become(page, tall);
    } else {
      if (this.board) this._shut();
      this.board = new Board({ id: page, tall });
      this._reset();
    }
    this.io.paint({ all: true });
  }

  _join(l, has, say) {
    const token = this.io.token(l);
    this.met = true;
    if (say) this._say(l, { t: 'in', page: this.board.id, has: this._has() });
    this.peers.set(l, { state: 'in', token, back: true, coming: null });
    // The others hear of it before anything of theirs reaches it.
    this._count();
    this._tellAll(l, has);
    this.io.opened(l);
    this.io.render();
  }

  // Each device hears how many others see the page, and one that is still asked before it opens it.
  _count() {
    if (!this.io.maker()) return;
    const here = this.with('in');
    for (const l of here) this._say(l, { t: 'who', others: here.length - 1 });
    for (const l of this.with('asked')) this._question(l);
  }

  /** Closes the page here, for good. */
  close() {
    if (!this.board) return;
    for (const [l, { state }] of this.peers) if (state !== 'away') this._say(l, { t: 'left', page: this.board.id });
    const were = [...this.peers.keys()];
    this._shut();
    for (const l of were) this.io.ended(l, 'closed');
    this.io.paint({ all: true });
    this.io.render();
  }

  _shut() {
    this.shut = [...this.shut, this.board.id].slice(-SHUT_KEPT);
    this.board = null;
    this.peers.clear();
    this.further = 0;
    this._reset();
  }

  // A device that had the page open, or was asked to, is no longer there.
  _without(l, why) {
    this.peers.delete(l);
    if (!this.io.maker()) this.further = 0;
    else if (this.board) this._release();
    this._count();
    this.io.ended(l, why);
    this.io.render();
  }

  // Nobody goes on with a text whose writer has left: the maker of the room says so to the others.
  _release() {
    const here = new Set(this.with('in'));
    const left = [];
    for (const item of this.board.items.values()) {
      if (item.o && item.w !== this.board.writer && !here.has(this.writers.get(item.w)) && !this._away(item.w)) left.push(this.board.rewrite(item, { o: 0 }));
    }
    this._changed(left);
  }

  _away(writer) {
    const peer = this.peers.get(this.writers.get(writer));
    return !!peer && peer.state === 'away';
  }

  /** A text somebody else is writing just now. */
  busy(item) {
    if (!item.o || item.w === this.board.writer) return false;
    return this.io.maker() ? this.with('in').includes(this.writers.get(item.w)) : this.with('in').length > 0;
  }

  /* ---------- Connections come and go ---------- */

  /** The connection is there and checked: a device it broke with goes on where it was. */
  linkReady(l) {
    const peer = this.peers.get(l);
    if (!peer || peer.state !== 'away') return;
    if (peer.token === this.io.token(l)) this.ask(l);
    else this._without(l, 'gone');
  }

  linkGone(l) {
    if (this.asks.delete(l)) this.io.asked(l, null);
    const peer = this.peers.get(l);
    if (!peer || peer.state === 'away') return;
    Object.assign(peer, { state: 'away', coming: null });
    this._count();
    this.io.render();
  }

  /** Only these connections are left: the session ended, or a device was let go. */
  keep(links) {
    for (const l of this.asks.keys()) if (!links.includes(l)) this.linkGone(l);
    for (const l of this.peers.keys()) if (!links.includes(l)) this._without(l, 'gone');
  }

  /* ---------- What the others say ---------- */

  /** What came from a device, opened: text, or a piece of a picture. */
  take(l, bytes) {
    if (bytes[0] === PIECE) {
      this._takePiece(l, bytes);
      return;
    }
    let message = null;
    try { message = JSON.parse(decoder.decode(bytes)); } catch {}
    if (!message || typeof message !== 'object') return;
    const peer = this.peers.get(l);
    const here = !!peer && !!this.board && peer.state === 'in';
    switch (message.t) {
      case 'ask':
        this._takeAsk(l, message);
        break;
      case 'in':
        if (peer && this.board && message.page === this.board.id && !here) this._join(l, message.has, false);
        break;
      case 'no':
        if (peer && peer.state === 'asked') this._without(l, 'no');
        break;
      case 'left':
        if (this.asks.get(l)?.page === message.page && this.asks.delete(l)) this.io.asked(l, null);
        if (peer && this.board && message.page === this.board.id) this._without(l, 'left');
        break;
      case 'who':
        if (!here || this.io.maker() || !(Number.isInteger(message.others) && message.others >= 0 && message.others <= OTHERS_MOST)) break;
        this.further = message.others;
        this.io.render();
        break;
      default:
        if (here) this._takeChange(l, peer, message);
        break;
    }
  }

  _takeAsk(l, { page, tall, again, others, has }) {
    if (!isPageId(page)) return;
    const ask = { page, tall: tall === true, others: Number.isInteger(others) && others > 0 && others <= OTHERS_MOST ? others : 0, has };
    const peer = this.peers.get(l);
    if (again === true && this.shut.includes(page)) {
      this._say(l, { t: 'left', page });
    } else if (this.board && this.board.id === page) {
      // The page both have: the connection is back, or both asked at once.
      this._join(l, has, true);
    } else if (peer && peer.state === 'asked' && this.io.maker()) {
      // Both opened a page at once: the one of the device that made the room holds.
      this.ask(l);
    } else if (peer && peer.state === 'asked' && !ask.others) {
      this._take(ask);
      this._join(l, has, true);
    } else {
      // Asked from here before, it answers with this, and waits for nothing else.
      if (peer && peer.state === 'asked') this.peers.delete(l);
      this.asks.set(l, ask);
      this.io.asked(l, ask);
      this.io.render();
    }
  }

  _takeChange(l, peer, message) {
    const { board } = this;
    if (message.t === 'put') {
      const news = board.put(message.items);
      if (!news.length) return;
      for (const { w } of news) if (w && !this.writers.has(w)) this.writers.set(w, l);
      this.io.paint({ put: news });
      this._put(news, l);
    } else if (message.t === 'grow') {
      const item = board.grow(message);
      if (!item) return;
      this.io.paint({ grew: item });
      this._tell({ t: 'grow', id: item.id, n: item.n, k: message.k, p: steps(item.p, message.k) }, l);
    } else if (message.t === 'gone') {
      const news = board.gone(message.ids);
      if (!news.length) return;
      this.io.paint({ off: news.map(([id]) => id) });
      this._gone(news, l);
    } else if (message.t === 'point') {
      const { w, i, x, y } = message;
      if (!isWriter(w) || w === board.writer) return;
      const at = Number.isInteger(x) && Number.isInteger(y) ? board.on(x, y) : null;
      const point = { w, i: Number.isInteger(i) && i >= 0 && i < INKS ? i : 0, ...at };
      this.io.paint({ point });
      this._tell({ t: 'point', ...point }, l);
    } else if (message.t === 'picture') {
      // The pieces that follow are of this one, wanted or not. The same one told twice goes on.
      const { id, at, size } = message;
      if (peer.coming && peer.coming.id === id) return;
      const wanted = board.laterPicture({ id, at }) && Number.isInteger(size) && size >= 0 && size <= PICTURE_MOST_BYTES;
      peer.coming = wanted && size ? { id, at, size, got: 0, bytes: new Uint8Array(size) } : null;
      if (wanted && !size) this._picture({ id, at }, null, l);
      // One that a later picture has replaced here need not come.
      if (!wanted && isItemId(id)) this._say(l, { t: 'got', id, got: PICTURE_MOST_BYTES });
      this.io.render();
    } else if (message.t === 'got') {
      const { going } = peer;
      if (!going || going.id !== message.id || !Number.isInteger(message.got) || message.got <= going.got) return;
      going.got = message.got;
      if (going.wake) going.wake();
    }
  }

  _takePiece(l, bytes) {
    const peer = this.peers.get(l);
    const coming = this.board && peer && peer.state === 'in' && peer.coming;
    if (!coming || bytes.length < 6) return;
    const from = new DataView(bytes.buffer, bytes.byteOffset).getUint32(1);
    const piece = bytes.subarray(5);
    if (from !== coming.got || from + piece.length > coming.size) return;
    coming.bytes.set(piece, from);
    coming.got += piece.length;
    if (coming.got < coming.size) {
      if (coming.got % GOT_BYTES < piece.length) this._say(l, { t: 'got', id: coming.id, got: coming.got });
      return;
    }
    peer.coming = null;
    this._picture(coming, coming.bytes, l);
    this.io.render();
  }

  _picture(from, bytes, l) {
    if (!this.board.laterPicture(from) || !this.board.takePicture(from, bytes)) return;
    this.io.paint({ picture: true });
    this._sendPicture(l);
  }

  /* ---------- Telling them ---------- */

  _say(l, message) {
    const text = encoder.encode(JSON.stringify(message));
    const bytes = new Uint8Array(Math.ceil(text.length / EVEN_BYTES) * EVEN_BYTES).fill(32); // of spaces
    bytes.set(text);
    this.io.send(l, bytes);
  }

  _tell(message, but = null) {
    for (const [l, { state }] of this.peers) if (state === 'in' && l !== but) this._say(l, message);
  }

  _put(items, but = null) {
    for (const part of parts(items.map(toWire))) this._tell({ t: 'put', items: part }, but);
  }

  _gone(pairs, but = null) {
    for (const part of parts(pairs)) this._tell({ t: 'gone', ids: part }, but);
  }

  // All that is on the page, to a device that has just opened it, or was away.
  _tellAll(l, has) {
    const { board } = this;
    for (const part of parts([...board.items.values()].map(toWire))) this._say(l, { t: 'put', items: part });
    for (const part of parts([...board.off])) this._say(l, { t: 'gone', ids: part });
    const { picture } = board;
    const theirs = Array.isArray(has) && Number.isInteger(has[0]) && isItemId(has[1]) ? has : [0, ''];
    if (picture && (picture.at > theirs[0] || (picture.at === theirs[0] && picture.id > theirs[1]))) this._pictureTo(l);
  }

  _has() {
    const { picture } = this.board;
    return picture ? [picture.at, picture.id] : null;
  }

  _sendPicture(but = null) {
    for (const l of this.with('in')) if (l !== but) this._pictureTo(l);
  }

  async _pictureTo(l) {
    const { picture } = this.board;
    const peer = this.peers.get(l);
    const size = picture.bytes ? picture.bytes.length : 0;
    const going = { id: picture.id, got: 0, wake: null };
    peer.going = going;
    this._say(l, { t: 'picture', id: picture.id, at: picture.at, size });
    for (let from = 0; from < size; from += PIECE_BYTES) {
      if (from - going.got >= AHEAD_BYTES) await new Promise((wake) => { going.wake = wake; });
      await this.io.room(l, PIECE_BYTES);
      // Replaced meanwhile, not needed there, or the connection broke: then all is told again.
      if (this.board?.picture !== picture || this.peers.get(l) !== peer || peer.state !== 'in' || peer.going !== going || going.got >= size) return;
      const part = picture.bytes.subarray(from, from + PIECE_BYTES);
      const piece = new Uint8Array(5 + part.length);
      piece[0] = PIECE;
      new DataView(piece.buffer).setUint32(1, from);
      piece.set(part, 5);
      this.io.send(l, piece);
    }
  }

  // What changed here goes out together, a few times a second.
  _soon() {
    if (this.timer || !this.with('in').length) return;
    const gap = this.with('in').some((l) => this.io.relayed(l)) ? RELAY_GAP_MS : GAP_MS;
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      this._flush();
    }, gap);
  }

  _flush() {
    const { board } = this;
    const whole = [];
    for (const id of this.pending) {
      const item = board.items.get(id);
      if (!item) continue;
      const told = this.toldPlaces.get(id);
      if (told) this._tell({ t: 'grow', id, n: item.n, k: told, p: steps(item.p, told) });
      else whole.push(item);
      if (this.toldPlaces.has(id)) this.toldPlaces.set(id, item.p.length / 2);
    }
    this.pending.clear();
    if (whole.length) this._put(whole);
    if (this.pointer !== undefined) {
      this._tell({ t: 'point', w: board.writer, ...this.pointer });
      this.pointer = undefined;
    }
  }

  _changed(items) {
    for (const { id } of items) this.pending.add(id);
    if (items.length) this._soon();
  }

  /* ---------- What the person here does ---------- */

  _undoable(entry) {
    this.undos.push(entry);
    if (this.undos.length > UNDO_MOST) this.undos.shift();
    this.io.render();
  }

  /** Begins a line; null when the page is full. */
  draw(ink, x, y) {
    if (this.board.full) return null;
    const item = this.board.line(ink, x, y);
    this.toldPlaces.set(item.id, 0);
    this._changed([item]);
    this._undoable({ added: [item.id] });
    return item;
  }

  /**
   * Leads a line on through these places, [x, y, x, y, …]; returns the line it goes on with, as a
   * long one goes on as another, or null when it was taken off meanwhile or the page is full.
   */
  drawOn(item, places) {
    let line = item;
    for (let k = 0; k < places.length; k += 2) {
      if (this.board.items.get(line.id) !== line) return null;
      if (line.p.length >= LINE_POINTS * 2) {
        if (this.board.full) return null;
        const next = this.board.line(line.i, line.p.at(-2), line.p.at(-1));
        this._changed([line, next]);
        this.toldPlaces.set(next.id, 0);
        this.undos.at(-1)?.added?.push(next.id);
        this.io.paint({ put: [next] });
        line = next;
      }
      if (this.board.lead(line, places[k], places[k + 1])) this._changed([line]);
    }
    this.io.paint({ grew: line });
    return line;
  }

  /** The pen is up. */
  drawn() {
    this._flush();
    this.toldPlaces.clear();
  }

  /** Begins a text; null when the page is full. */
  write(ink, x, y) {
    if (this.board.full) return null;
    return this.board.text(ink, x, y);
  }

  /** Changes a text: its words `s`, its place `x`, `y`, or whether it is being written, `o`. */
  change(item, change) {
    if (this.board.items.get(item.id) !== item) return false;
    this.board.rewrite(item, change);
    this.io.paint({ put: [item] });
    this._changed([item]);
    return true;
  }

  /** The person is done with a text that was `was` before, or is new. An empty one is none. */
  written(item, was) {
    if (this.board.items.get(item.id) !== item) return;
    if (!item.s.trim()) {
      const [taken] = this.board.takeOff([item.id]);
      this.io.paint({ off: [item.id] });
      this._gone([[item.id, this.board.off.get(item.id)]]);
      // With its words as they were it is another version, or a copy put back elsewhere would do as well.
      if (was) this._undoable({ taken: [{ ...taken, ...was, v: taken.v + 1, w: this.board.writer }] });
      return;
    }
    this.change(item, { o: 0 });
    const left = { s: item.s, x: item.x, y: item.y };
    if (!was) this._undoable({ added: [item.id], left });
    else if (!alike(was, left)) this._undoable({ text: item.id, was, left });
  }

  /** Takes these off the page, one gesture of the eraser until rubbedOut(). */
  rub(ids) {
    const taken = this.board.takeOff(ids);
    if (!taken.length) return;
    this.io.paint({ off: taken.map(({ id }) => id) });
    this._gone(taken.map(({ id }) => [id, this.board.off.get(id)]));
    if (!this.rubbed) {
      this.rubbed = { taken: [] };
      this._undoable(this.rubbed);
    }
    this.rubbed.taken.push(...taken);
  }

  rubbedOut() {
    this.rubbed = null;
  }

  clear() {
    const { board } = this;
    if (board.empty) return;
    const picture = board.picture && board.picture.bytes ? board.picture : null;
    const taken = board.takeOff([...board.items.keys()]);
    this._gone(taken.map(({ id }) => [id, board.off.get(id)]));
    if (picture) this._setPicture(null);
    this._undoable({ taken, ...(picture ? { picture, made: board.picture.id } : null) });
    this.io.paint({ all: true });
  }

  /** Puts a JPEG under everything; null takes the one there is away. */
  setPicture(bytes) {
    const was = this.board.picture;
    if (this._setPicture(bytes)) this._undoable({ picture: was, made: this.board.picture.id });
  }

  _setPicture(bytes) {
    if (!this.board.setPicture(bytes)) return false;
    this.io.paint({ picture: true });
    this._sendPicture();
    return true;
  }

  /** Where the person here points, in their ink; without a place, nowhere any more. */
  point(ink, place) {
    this.pointer = { i: ink, ...(place ? this.board.on(place.x, place.y) : null) };
    this._soon();
  }

  /** Takes back the last thing done here that is still as it was left. */
  undo() {
    while (this.undos.length) {
      if (this._undo(this.undos.pop())) break;
    }
    this.io.render();
  }

  _undo({ added, taken, text, was, left, picture, made }) {
    const { board } = this;
    const pictured = made !== undefined && board.picture.id === made;
    // Words that somebody has changed since, or is changing, stay.
    const words = left && board.items.get(text || added[0]);
    if (left && (!words || !alike(words, left) || this.busy(words))) return false;
    if (added) {
      const off = board.takeOff(added);
      if (!off.length) return false;
      this.io.paint({ off: off.map(({ id }) => id) });
      this._gone(off.map(({ id }) => [id, board.off.get(id)]));
    } else if (text) {
      return this.change(words, was);
    }
    if (taken) {
      const back = board.putBack(taken.filter(({ id }) => board.off.has(id)));
      this.io.paint({ put: back });
      this._put(back);
      if (back.length && !pictured) return true;
    }
    if (pictured) this._setPicture(picture && picture.bytes);
    return pictured || !!added;
  }
}

// Whether a text says the same in the same place.
function alike(one, other) {
  return one.s === other.s && one.x === other.x && one.y === other.y;
}

// A list in parts that fit a message each.
function parts(list) {
  const out = [];
  let size = MESSAGE_BYTES;
  for (const entry of list) {
    const length = encoder.encode(JSON.stringify(entry)).length + 1;
    if (size + length > MESSAGE_BYTES) {
      out.push([]);
      size = 0;
    }
    out.at(-1).push(entry);
    size += length;
  }
  return out;
}
