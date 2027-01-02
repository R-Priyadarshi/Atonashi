/**
 * Everyone sends to everyone
 *
 * A room of several devices is a star: each guest has one connection, to the device that opened
 * the room, and sends only to it. Once that device turns this on, every guest that agrees is
 * connected with every other one that does.
 *
 * The device that opened the room introduces two guests to each other, over the checked connections
 * it has to both. It hands them a secret of their own, which they check their connection with as
 * two devices do with an invite link, and passes on what they need to find each other. The server
 * has no part in it. Two that cannot reach each other, or must not do so directly, talk through
 * that device, in sealed records as through the relay (client/relay.js): it sees how much passes and
 * when, never what. Having made the secret it could stand in between, so the two have a security
 * code to compare, as always.
 *
 * All of it is in the memory of the pages, and gone with the room.
 *
 * What is said, over the checked connection between a guest and the device that opened the room:
 *   { t: 'circle', on, in, with: [{ id, first, key, name, here }] }   to a guest: all there is
 *   { t: 'circle', on }                                               from a guest: in, or out again
 *   { t: 'pass', id, p }                                              for the other one of a pair
 * and frames for the other one of a pair: [0x08][the pair's id: 16][kind: 1][bytes].
 */

import { RELAY_MAX_MESSAGE_BYTES, RELAY_READY } from './relay.js';
import { MSG_PASS, PASS_HEADER_BYTES } from './receiver.js';

// What a frame is: the start of a sealed connection, naming its session, and the answer to that;
// a piece of one of its messages with more to come, or the last; the end of that session.
const OPEN = 0;
const MORE = 1;
const LAST = 2;
const SHUT = 3;

// 16 random bytes, base64url: a pair, the secret of one and a session between the two.
const ID = /^[A-Za-z0-9_-]{22}$/;
const NAME_MOST = 64;
// A room takes nine devices: the one that opened it, this one and seven more.
const OTHERS_MOST = 7;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toText(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function toBytes(text) {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}

function newId() {
  return toText(crypto.getRandomValues(new Uint8Array(16)));
}

function frameOf(id, kind, bytes = new Uint8Array(0)) {
  const frame = new Uint8Array(PASS_HEADER_BYTES + bytes.byteLength);
  frame[0] = MSG_PASS;
  frame.set(id, 1);
  frame[PASS_HEADER_BYTES - 1] = kind;
  frame.set(bytes, PASS_HEADER_BYTES);
  return frame;
}

const idOf = (frame) => toText(frame.subarray(1, PASS_HEADER_BYTES - 1));
const kindOf = (frame) => frame[PASS_HEADER_BYTES - 1];
const bytesOf = (frame) => frame.subarray(PASS_HEADER_BYTES);

/** A frame as pieces that a connection takes, `most` bytes each at most. */
export function inPieces(frame, most) {
  if (frame.byteLength <= most) return [frame];
  const id = frame.subarray(1, PASS_HEADER_BYTES - 1);
  const bytes = bytesOf(frame);
  const step = most - PASS_HEADER_BYTES;
  const pieces = [];
  for (let at = 0; at < bytes.byteLength; at += step) {
    const last = at + step >= bytes.byteLength;
    pieces.push(frameOf(id, last ? kindOf(frame) : MORE, bytes.subarray(at, at + step)));
  }
  return pieces;
}

/**
 * What RelayChannel (relay.js) uses of a WebSocket, between two guests through the device that
 * opened the room. The one that leads the pair names the session; the other one answers with the
 * same, and from there on both are there.
 */
export class PassSocket {
  /** `line`: { id, push(frame) → whether it went, buffered() }; `first`: this device leads. */
  constructor(line, session, first) {
    this.readyState = 0;
    this.onmessage = null;
    this.onclose = null;
    this._line = line;
    this._id = toBytes(line.id);
    this._session = session;
    this._first = first;
    this._parts = [];
    this._bytes = 0;
    const went = this._push(OPEN, encoder.encode(session));
    if (!went) this._end(1006);
    else if (!first) this._open();
  }

  get bufferedAmount() {
    return this.readyState === 3 ? 0 : this._line.buffered();
  }

  send(record) {
    if (this.readyState !== 1) return;
    if (!this._push(LAST, record instanceof Uint8Array ? record : new Uint8Array(record))) this._end(1006);
  }

  close(code = 1000) {
    if (this.readyState === 3) return;
    this._push(SHUT, encoder.encode(this._session));
    this._end(code);
  }

  /** Nothing more goes or comes: another session has taken its place, or the way is gone. */
  cut() {
    if (this.readyState !== 3) this._end(1006);
  }

  /** A frame of the other device's. */
  take(frame) {
    const kind = kindOf(frame);
    const bytes = bytesOf(frame);
    if (kind === SHUT || kind === OPEN) {
      if (decoder.decode(bytes) !== this._session) return;
      if (kind === SHUT) this._end(1000);
      else if (this._first && this.readyState === 0) this._open();
      return;
    }
    // Until the other one has answered, what comes belongs to a session before this one.
    if (this.readyState !== 1 || (kind !== MORE && kind !== LAST)) return;
    this._bytes += bytes.byteLength;
    if (this._bytes > RELAY_MAX_MESSAGE_BYTES) {
      this.close(1009);
      return;
    }
    this._parts.push(bytes);
    if (kind === MORE) return;
    const parts = this._parts;
    const whole = parts.length === 1 ? parts[0] : new Uint8Array(this._bytes);
    if (parts.length > 1) parts.reduce((at, part) => (whole.set(part, at), at + part.byteLength), 0);
    this._parts = [];
    this._bytes = 0;
    if (this.onmessage) this.onmessage({ data: whole });
  }

  _push(kind, bytes) {
    return this._line.push(frameOf(this._id, kind, bytes));
  }

  // As from a socket: not before whoever asked for it has it.
  _open() {
    Promise.resolve().then(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      if (this.onmessage) this.onmessage({ data: RELAY_READY });
    });
  }

  _end(code) {
    this.readyState = 3;
    this._parts = [];
    Promise.resolve().then(() => {
      if (this.onclose) this.onclose({ code });
    });
  }
}

/** On the device that opened the room. `l` is its connection to a guest. */
export class CircleHost {
  /**
   * say(l, message): tells a guest something; push(l, frame): hands a frame on, false if it cannot
   * go; name(l): what a guest is called; changed(): what the page shows of this may be different.
   */
  constructor({ say, push, name, changed }) {
    Object.assign(this, { _say: say, _push: push, _name: name, _changed: changed });
    this.reset();
  }

  reset() {
    this.on = false;
    // Guests whose connection is checked and that know of this, those told that it is on, what each
    // has said ('asked' while it has said nothing), and the pairs: id → { id, key, two, session },
    // `two` being the connections to both, the one that leads first.
    this._here = new Set();
    this._told = new Set();
    this._said = new Map();
    this._pairs = new Map();
  }

  /** 'in', 'out' or 'asked', of a guest that knows of this; else ''. */
  stateOf(l) {
    return this.on ? this._said.get(l) || '' : '';
  }

  turn(on) {
    if (this.on === on) return;
    this.on = on;
    this._pairs.clear();
    this._said.clear();
    for (const l of this._here) {
      if (on) this._said.set(l, 'asked');
      this._tell(l);
    }
    this._changed();
  }

  /** Whether a guest's connection is checked now: called again and again. */
  follow(l, here) {
    if (this._here.has(l) === here) return;
    if (here) this._here.add(l);
    else this._here.delete(l);
    if (!this.on) {
      // It may have been turned off while this one was away.
      if (here && this._told.has(l)) this._tell(l);
      return;
    }
    if (here) {
      if (!this._said.has(l)) this._said.set(l, 'asked');
      this._tell(l);
    }
    for (const pair of this._pairsOf(l)) {
      const other = pair.two.find((x) => x !== l);
      // What went through this device to the one that is gone goes no further.
      if (!here) this._shut(pair, other);
      this._tell(other);
    }
  }

  /** A guest joins in, or leaves again. */
  answer(l, on) {
    if (!this.on || !this._here.has(l)) return;
    const was = this._said.get(l);
    const now = on ? 'in' : 'out';
    if (was !== now) {
      this._said.set(l, now);
      if (on) {
        for (const [other, said] of this._said) {
          if (other === l || said !== 'in') continue;
          const id = newId();
          this._pairs.set(id, { id, key: newId(), two: [other, l], session: '' });
          this._tell(other);
        }
      } else {
        this._part(l);
      }
    }
    this._tell(l);
    this._changed();
  }

  /** A guest's connection is over for good. */
  gone(l) {
    this._here.delete(l);
    this._told.delete(l);
    this._said.delete(l);
    this._part(l);
  }

  pass(l, { id, p }) {
    const other = this._other(id, l);
    if (other && this._here.has(other) && p && typeof p === 'object') this._say(other, { t: 'pass', id, p });
  }

  carry(l, frame) {
    const pair = this._pairs.get(idOf(frame));
    const other = pair && this._other(pair.id, l);
    if (!other) return;
    if (kindOf(frame) === OPEN) {
      const session = decoder.decode(bytesOf(frame));
      if (!ID.test(session)) return;
      pair.session = session;
    }
    if (!this._here.has(other) || !this._push(other, frame)) this._shut(pair, l);
  }

  _pairsOf(l) {
    return [...this._pairs.values()].filter((pair) => pair.two.includes(l));
  }

  _other(id, l) {
    const pair = this._pairs.get(id);
    return pair && pair.two.includes(l) ? pair.two.find((x) => x !== l) : null;
  }

  _part(l) {
    for (const pair of this._pairsOf(l)) {
      this._pairs.delete(pair.id);
      this._tell(pair.two.find((x) => x !== l));
    }
  }

  _shut(pair, l) {
    if (pair.session && this._here.has(l)) this._push(l, frameOf(toBytes(pair.id), SHUT, encoder.encode(pair.session)));
    pair.session = '';
  }

  // All of it each time: whatever was lost with a connection is made good by the next word.
  _tell(l) {
    if (!this._here.has(l)) return;
    if (this.on) this._told.add(l);
    else this._told.delete(l);
    this._say(l, {
      t: 'circle',
      on: this.on,
      in: this._said.get(l) === 'in',
      with: this._pairsOf(l).map((pair) => {
        const other = pair.two.find((x) => x !== l);
        return { id: pair.id, first: pair.two[0] === l, key: pair.key, name: this._name(other), here: this._here.has(other) };
      }),
    });
  }
}

/** On a guest. */
export class CircleGuest {
  /**
   * say(message), push(frame), buffered(): over the connection to the device that opened the room.
   * connect(side) → a connection to another guest; `side` is what it needs to know of the two.
   * signal(l, payload): what the other one of the two says, for them to find each other.
   * through(l, session): they talk through the device that opened the room from here on.
   * reachable(l, yes): whether the other one can be told something now.
   * end(l, all): one is over, or `all` are. changed(): as above.
   */
  constructor({ say, push, buffered, connect, signal, through, reachable, end, changed }) {
    Object.assign(this, { _say: say, _push: push, _buffered: buffered, _changed: changed });
    Object.assign(this, { _connect: connect, _signal: signal, _through: through, _reachable: reachable, _end: end });
    this.reset();
  }

  reset() {
    // Whether the device that opened the room has it on, and what this one's person has said:
    // true, false, or null for nothing yet. A yes or no counts for as long as the room.
    this.on = false;
    this.joined = null;
    this._here = false;
    this._others = new Map();
  }

  /** Whether the connection to the device that opened the room is checked now. */
  follow(here) {
    if (this._here === here) return;
    this._here = here;
    if (here) {
      // Answered with all there is, whichever of the two missed a word of the other.
      if (this.on && this.joined !== null) this._say({ t: 'circle', on: this.joined });
      return;
    }
    for (const other of this._others.values()) {
      if (other.socket) other.socket.cut();
      this._isHere(other, false);
    }
  }

  answer(yes) {
    this.joined = yes;
    if (this._here) this._say({ t: 'circle', on: yes });
    if (!yes) this._endAll();
    this._changed();
  }

  /** What the device that opened the room says: all there is. */
  take(message) {
    this.on = message.on === true;
    if (!this.on) {
      this._endAll();
      this._changed();
      return;
    }
    if (this.joined !== null && this.joined !== (message.in === true)) this._say({ t: 'circle', on: this.joined });
    const named = new Map();
    for (const one of this.joined && Array.isArray(message.with) ? message.with : []) {
      if (one && ID.test(one.id) && ID.test(one.key) && named.size < OTHERS_MOST) named.set(one.id, one);
    }
    for (const [id, other] of this._others) {
      if (named.has(id)) continue;
      this._others.delete(id);
      if (other.link) this._end(other.link, false);
    }
    for (const [id, one] of named) {
      if (!this._others.has(id)) this._meet(id, one);
      this._isHere(this._others.get(id), one.here === true);
    }
    this._changed();
  }

  /** Something the other one of a pair said, for the two to find each other. */
  passed({ id, p }) {
    const other = this._others.get(id);
    if (!other || !other.link || !p || typeof p !== 'object') return;
    const { sdp, candidate, relay } = p;
    this._signal(other.link, { sdp, candidate, relay });
  }

  carried(frame) {
    const other = this._others.get(idOf(frame));
    if (!other || !other.link) return;
    if (kindOf(frame) === OPEN && !other.side.first) {
      const session = decoder.decode(bytesOf(frame));
      if (ID.test(session)) this._through(other.link, session);
    } else if (other.socket) other.socket.take(frame);
  }

  /** This connection is over, and is not made again. */
  ended(l) {
    const other = [...this._others.values()].find((x) => x.link === l);
    if (!other) return;
    if (other.socket) other.socket.cut();
    other.link = null;
  }

  _meet(id, { first, key, name }) {
    const other = { here: false, socket: null, link: null, side: null };
    other.side = {
      id,
      first: first === true,
      secret: key,
      name: typeof name === 'string' ? name.slice(0, NAME_MOST) : '',
      // Whether the other device can be told something now.
      get here() { return other.here; },
      signal: (p) => this._say({ t: 'pass', id, p }),
      newSession: newId,
      socket: (session) => {
        if (other.socket) other.socket.cut();
        other.socket = new PassSocket({ id, push: this._push, buffered: this._buffered }, session, other.side.first);
        return other.socket;
      },
    };
    this._others.set(id, other);
    other.link = this._connect(other.side);
  }

  _isHere(other, here) {
    if (other.here === here) return;
    other.here = here;
    if (other.link) this._reachable(other.link, here);
  }

  _endAll() {
    const all = [...this._others.values()];
    this._others.clear();
    for (const other of all) if (other.link) this._end(other.link, true);
  }
}
