/**
 * ATONASHI — What is sent by light, in pieces that flash by (Stage 53).
 *
 * One screen shows codes, the other device's camera reads them, and nothing goes back: the sender
 * never learns which code was missed. So after every piece has been shown once, each further code
 * is a mixture of about half of them, chosen by its number. Whichever codes a camera misses, about
 * as many mixtures make up for them, and it can begin in the middle.
 *
 * What travels: SHA-256 of the rest | length of the head, 2 bytes | the head, JSON | the content.
 * One code: version, 1 byte | the first 4 bytes of that SHA-256 | length of all, 3 bytes | the
 * code's number, 3 bytes | the piece | CRC-32 of everything before it. In base 45 (RFC 9285),
 * which a QR code holds as letters and digits: here, as their places in its alphabet of 45.
 */

import { crc32 } from './zip.js';

const VERSION = 1;
const HEAD = 11;
const TAIL = 4;
const DIGEST = 32;
const LAST_NUMBER = 0xffffff;
/** The most that can be sent, in bytes. At this size it already takes minutes. */
export const MOST = 2 * 1024 * 1024;

/**
 * The size of the codes: `version` of the QR code, and how many bytes of the content one carries.
 * A larger code carries more and asks more of the camera.
 */
export const SIZES = Object.freeze({
  small: { version: 10, piece: 248 },
  medium: { version: 17, piece: 608 },
  large: { version: 25, piece: 1220 },
});

/** `bytes` in base 45. */
export function toLetters(bytes) {
  const letters = [];
  for (let i = 0; i < bytes.length; i += 2) {
    const two = i + 1 < bytes.length;
    const n = two ? bytes[i] << 8 | bytes[i + 1] : bytes[i];
    letters.push(n % 45, Math.floor(n / 45) % 45);
    if (two) letters.push(Math.floor(n / 2025));
  }
  return letters;
}

/** The bytes that `letters` stand for, or null where they are none. */
export function fromLetters(letters) {
  if (letters.length % 3 === 1) return null;
  const bytes = new Uint8Array(Math.floor(letters.length * 2 / 3));
  for (let i = 0, at = 0; i < letters.length; i += 3) {
    const two = i + 2 < letters.length;
    const n = letters[i] + letters[i + 1] * 45 + (two ? letters[i + 2] * 2025 : 0);
    if (n > (two ? 0xffff : 0xff)) return null;
    if (two) bytes[at++] = n >> 8;
    bytes[at++] = n;
  }
  return bytes;
}

// Which pieces code `number` mixes: one bit for each. Both sides work it out alone, from whole
// numbers only, so that every browser gets the same.
function mixture(number, pieces) {
  const words = new Uint32Array(Math.ceil(pieces / 32));
  let state = number;
  for (let i = 0; i < words.length; i += 1) {
    // SplitMix32.
    state = state + 0x9e3779b9 | 0;
    let z = Math.imul(state ^ state >>> 16, 0x21f0aaad);
    z = Math.imul(z ^ z >>> 15, 0x735a2d97);
    words[i] = z ^ z >>> 15;
  }
  if (pieces % 32) words[words.length - 1] &= 2 ** (pieces % 32) - 1;
  return words;
}

function mixIn(into, words) {
  for (let i = 0; i < words.length; i += 1) into[i] ^= words[i];
}

// Whole numbers of a few bytes, the highest first.
function write(bytes, at, value, count) {
  for (let i = 0; i < count; i += 1) bytes[at + i] = value >>> 8 * (count - 1 - i);
}
const read = (bytes, at, count) => bytes.subarray(at, at + count).reduce((n, byte) => (n << 8 | byte) >>> 0, 0);

const digestOf = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/**
 * What travels, for `content` (bytes) described by `about`: { text: true } or { name }. Made
 * smaller first where that helps and the browser can.
 */
export async function pack(content, about) {
  let body = content;
  if (typeof CompressionStream === 'function') {
    const packed = await through(content, new CompressionStream('deflate-raw')).catch(() => null);
    if (packed && packed.length < content.length * 0.97) body = packed;
  }
  const head = new TextEncoder().encode(JSON.stringify({ ...about, size: content.length, ...(body === content ? null : { packed: true }) }));
  const all = new Uint8Array(DIGEST + 2 + head.length + body.length);
  all.set([head.length >> 8, head.length], DIGEST);
  all.set(head, DIGEST + 2);
  all.set(body, DIGEST + 2 + head.length);
  all.set(await digestOf(all.subarray(DIGEST)));
  return all;
}

// The head, once enough of the beginning is there, and where the content starts.
function headOf(all) {
  const length = all[DIGEST] << 8 | all[DIGEST + 1];
  const start = DIGEST + 2 + length;
  if (!(start <= all.length)) return null;
  try {
    const head = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(all.subarray(DIGEST + 2, start)));
    if (!head || typeof head !== 'object' || !Number.isInteger(head.size) || head.size < 0 || head.size > MOST) return null;
    return { about: { ...(head.text === true ? { text: true } : { name: String(head.name || '') }), size: head.size }, packed: head.packed === true, start };
  } catch {
    return null;
  }
}

/** { about, content } of what travelled, or null where it is not what was sent. */
export async function unpack(all) {
  const digest = await digestOf(all.subarray(DIGEST));
  const head = digest.every((byte, i) => byte === all[i]) ? headOf(all) : null;
  if (!head) return null;
  let content = all.slice(head.start);
  // What unpacks to more than it says is let go of before it fills the memory.
  if (head.packed) content = await inflate(content, head.about.size);
  return content.length === head.about.size ? { about: head.about, content } : null;
}

async function inflate(packed, size) {
  const reader = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const content = new Uint8Array(size);
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return content.subarray(0, at);
    if (at + value.length > size) {
      reader.cancel().catch(() => {});
      return new Uint8Array(0);
    }
    content.set(value, at);
    at += value.length;
  }
}

/** Makes the codes: `next()` gives each in turn, in base 45, without an end. */
export class Lamp {
  constructor(all, piece) {
    this.all = all;
    this.piece = piece;
    this.pieces = Math.ceil(all.length / piece);
    this.words = new Uint32Array(this.pieces * piece / 4);
    new Uint8Array(this.words.buffer).set(all);
    this.number = 0;
  }

  next() {
    const { all, piece, pieces, words, number } = this;
    this.number = number < LAST_NUMBER ? number + 1 : pieces;
    const size = piece / 4;
    const at = (i) => words.subarray(i * size, (i + 1) * size);
    let made;
    if (number < pieces) made = at(number);
    else {
      made = new Uint32Array(size);
      const wanted = mixture(number, pieces);
      for (let i = 0; i < pieces; i += 1) if (wanted[i >> 5] >>> (i & 31) & 1) mixIn(made, at(i));
    }
    const frame = new Uint8Array(HEAD + piece + TAIL);
    frame[0] = VERSION;
    frame.set(all.subarray(0, 4), 1);
    write(frame, 5, all.length, 3);
    write(frame, 8, number, 3);
    frame.set(new Uint8Array(made.buffer, made.byteOffset, piece), HEAD);
    write(frame, HEAD + piece, crc32(frame.subarray(0, HEAD + piece)), TAIL);
    return toLetters(frame);
  }
}

/** Puts together what was sent from the codes that were read, in any order. */
export class Catcher {
  constructor() {
    this.clear();
  }

  clear() {
    this.key = '';
    this.rows = [];
    this.have = 0;
    this.pieces = 0;
    this.seen = new Set();
    this.all = null;
  }

  /**
   * Takes what one code says. 'new' and 'known' tell whether it added anything, 'done' that all
   * is there (`all`), and '' that it is no such code. Another thing sent starts afresh.
   */
  take(letters) {
    const frame = fromLetters(letters);
    const piece = frame ? frame.length - HEAD - TAIL : 0;
    if (!(piece > 0) || piece % 4 || frame[0] !== VERSION) return '';
    if (read(frame, HEAD + piece, TAIL) !== crc32(frame.subarray(0, HEAD + piece))) return '';
    const length = read(frame, 5, 3);
    const number = read(frame, 8, 3);
    const key = `${read(frame, 1, 4)} ${length} ${piece}`;
    if (length <= DIGEST + 2 || length > MOST + 0x10000) return '';
    if (key !== this.key) {
      this.clear();
      this.key = key;
      this.length = length;
      this.pieces = Math.ceil(length / piece);
      this.rows = Array(this.pieces).fill(null);
    }
    if (this.all || this.seen.has(number)) return 'known';
    this.seen.add(number);
    const { pieces, rows } = this;
    let of;
    if (number < pieces) {
      of = new Uint32Array(Math.ceil(pieces / 32));
      of[number >> 5] = 1 << (number & 31);
    } else of = mixture(number, pieces);
    const words = new Uint32Array(frame.slice(HEAD, HEAD + piece).buffer);
    // What is known already is taken out; the first piece left over is what this row stands for.
    for (let i = 0; i < pieces; i += 1) {
      if (!of[i >> 5]) {
        i |= 31;
        continue;
      }
      if (!(of[i >> 5] >>> (i & 31) & 1)) continue;
      if (rows[i]) {
        mixIn(of, rows[i].of);
        mixIn(words, rows[i].words);
        continue;
      }
      rows[i] = { of, words };
      this.have += 1;
      if (this.have < pieces) return 'new';
      this.finish(piece);
      return 'done';
    }
    return 'known';
  }

  // From the last piece to the first, each is taken out of the mixtures before it.
  finish(piece) {
    const { rows, pieces, length } = this;
    for (let i = pieces - 1; i > 0; i -= 1) {
      for (let k = 0; k < i; k += 1) if (rows[k].of[i >> 5] >>> (i & 31) & 1) mixIn(rows[k].words, rows[i].words);
    }
    const all = new Uint8Array(pieces * piece);
    rows.forEach(({ words }, i) => all.set(new Uint8Array(words.buffer), i * piece));
    this.all = all.subarray(0, length);
    this.rows = [];
  }

  /** What is coming, as soon as the first pieces tell: { text, size } or { name, size }. */
  get about() {
    if (this.all) return headOf(this.all)?.about || null;
    const first = [];
    for (const [i, row] of this.rows.entries()) {
      // Only a piece that stands alone is known; a head is never longer than a few.
      if (i > 8 || !row || row.of.some((word, k) => word !== (k === i >> 5 ? (1 << (i & 31)) >>> 0 : 0))) break;
      first.push(...new Uint8Array(row.words.buffer));
    }
    return first.length > DIGEST + 2 ? headOf(Uint8Array.from(first))?.about || null : null;
  }
}
