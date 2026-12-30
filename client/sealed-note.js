/**
 * ATONASHI — Sealed notes (Stage 46, with an end since Stage 54)
 *
 * A short text locked with seven words into a link: a password, an account number, an
 * address. The locked note is the link's fragment, the part after '#', which a browser never
 * sends to a server, so the note is kept nowhere but in the link itself. The page opens it on
 * the device, with the words. The words and the key are made as a sealed file's are
 * (client/sealed.js).
 *
 * No link lasts for ever: whoever seals a note chooses how long it can be opened, a month at
 * most. The end stands in the link for all to see, so that the page says at once that a note
 * has ended, and it cannot be moved without breaking the note. It is what this app keeps to,
 * by the clock of the device that opens the note; there is no server that could take a link
 * back, and whoever has the link and the words can still open it with a program of their own.
 *
 * Format, version 2, in base64url after `#note=`:
 *   version (1 byte) · PBKDF2 rounds in hundreds of thousands (1 byte) · salt (16)
 *   · the end, in whole hours since 1970 (3, big-endian)
 *   · the padded note, sealed with AES-256-GCM, and its 16-byte tag
 * The first 21 bytes are the associated data, so none of them can be changed. The salt is new
 * for each note, so no key seals twice, and the nonce is zero. The padded note is its length
 * in UTF-8 (uint16, big-endian), the note, and zeros up to the first of NOTE_SIZES it fits
 * in: the link tells only which of the five sizes it is, and the end only the hour.
 * Version 1 is the same without an end, and is opened until OLD_NOTES_END.
 */

import { SEAL_ROUNDS, SealedError, deriveKey, isSealWords } from './sealed.js';

const NOTE_VERSION = 2;
const SALT_START = 2;
const SALT_END = 18;
const HEADER_BYTES = Object.freeze({ 1: SALT_END, 2: SALT_END + 3 });
// How long a note can be opened, in days.
const NOTE_DAYS = Object.freeze([1, 7, 30]);
const HOUR_MS = 3_600_000;
// A month after the last note without an end could be made.
const OLD_NOTES_END = Date.UTC(2027, 0, 31);
const NOTE_SIZES = Object.freeze([64, 128, 256, 512, 1024]);
// What a person may write: the largest size, less the length, rounded down.
const NOTE_MAX_BYTES = 1000;
const TAG_BYTES = 16;
const ROUNDS_UNIT = 100_000;
// 100,000 to 10,000,000 rounds, as a sealed file accepts.
const MAX_ROUNDS_UNITS = 100;
const NOTE_KEY = 'note';
const NOTE_RE = /(?:^|[#&?])note=([A-Za-z0-9_-]+)/;
const LONGEST_TOKEN = Math.ceil(((HEADER_BYTES[NOTE_VERSION] + NOTE_SIZES[NOTE_SIZES.length - 1] + TAG_BYTES) * 4) / 3);
const ZERO_NONCE = new Uint8Array(12);

function toBase64Url(bytes) {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  if (!/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) return null;
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

// How many bytes the note takes, which is what the limit counts.
function noteLength(text) {
  return new TextEncoder().encode(String(text || '')).length;
}

/**
 * The note sealed with `words`, as the text that goes after `#note=`. It can be opened for
 * `days`, one of NOTE_DAYS, and up to the full hour after them.
 */
async function sealNote(text, words, { days = 7, rounds = SEAL_ROUNDS, now = Date.now() } = {}) {
  if (!isSealWords(words)) throw new Error('Seven words from the list are needed');
  if (!NOTE_DAYS.includes(days)) throw new RangeError(`A note can be opened for ${NOTE_DAYS.join(', ')} days`);
  const units = rounds / ROUNDS_UNIT;
  if (!Number.isInteger(units) || units < 1 || units > MAX_ROUNDS_UNITS) throw new RangeError('Rounds must be whole hundreds of thousands');
  const body = new TextEncoder().encode(String(text || ''));
  if (body.length === 0 || body.length > NOTE_MAX_BYTES) throw new RangeError(`A note is 1 to ${NOTE_MAX_BYTES} bytes`);
  const plain = new Uint8Array(NOTE_SIZES.find((size) => size >= body.length + 2));
  plain[0] = body.length >> 8;
  plain[1] = body.length & 0xff;
  plain.set(body, 2);
  body.fill(0);
  const header = new Uint8Array(HEADER_BYTES[NOTE_VERSION]);
  const salt = header.subarray(SALT_START, SALT_END);
  const end = Math.ceil(now / HOUR_MS) + days * 24;
  header[0] = NOTE_VERSION;
  header[1] = units;
  crypto.getRandomValues(salt);
  header.set([end >> 16, end >> 8, end], SALT_END);
  try {
    const key = await deriveKey(words, salt, rounds);
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ZERO_NONCE, additionalData: header }, key, plain));
    const out = new Uint8Array(header.length + sealed.length);
    out.set(header);
    out.set(sealed, header.length);
    return toBase64Url(out);
  } finally {
    plain.fill(0);
  }
}

// What can be read of a note without its words, once the token has the form of one.
function partsOf(token) {
  const text = String(token || '');
  if (!text || text.length > LONGEST_TOKEN + 4) throw new SealedError(text ? 'damaged' : 'not-sealed');
  const bytes = fromBase64Url(text);
  if (!bytes || bytes.length === 0 || bytes[0] === 0) throw new SealedError('not-sealed');
  if (bytes[0] > NOTE_VERSION) throw new SealedError('newer');
  const header = bytes.subarray(0, HEADER_BYTES[bytes[0]]);
  const sealed = bytes.subarray(header.length);
  const units = bytes[1];
  if (!NOTE_SIZES.includes(sealed.length - TAG_BYTES) || !(units >= 1 && units <= MAX_ROUNDS_UNITS)) {
    throw new SealedError('damaged');
  }
  const [high, middle, low] = header.subarray(SALT_END);
  return {
    header,
    sealed,
    salt: header.subarray(SALT_START, SALT_END),
    rounds: units * ROUNDS_UNIT,
    ends: bytes[0] === 1 ? OLD_NOTES_END : ((high << 16) | (middle << 8) | low) * HOUR_MS,
  };
}

/**
 * Until when the note in `token` can be opened, in milliseconds since 1970, also when that is
 * over. Throws SealedError as openNote does for what cannot be read.
 */
function noteEnds(token) {
  return partsOf(token).ends;
}

/**
 * The note in `token`, opened with `words`. Throws SealedError: 'not-sealed' for what is not a
 * sealed note, 'newer' for a later version, 'damaged' for one cut short or changed so that it
 * cannot be read, 'ended' for one that can no longer be opened, whatever the words, and 'words'
 * when the words do not open it, or it was changed on the way.
 */
async function openNote(token, words, { now = Date.now() } = {}) {
  const { header, sealed, salt, rounds, ends } = partsOf(token);
  if (now >= ends) throw new SealedError('ended');
  if (!isSealWords(words)) throw new SealedError('words');
  const key = await deriveKey(words, salt, rounds);
  let plain;
  try {
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ZERO_NONCE, additionalData: header }, key, sealed));
  } catch {
    throw new SealedError('words');
  }
  try {
    const length = (plain[0] << 8) | plain[1];
    if (length === 0 || length > plain.length - 2 || plain.subarray(2 + length).some((byte) => byte !== 0)) throw new SealedError('damaged');
    return new TextDecoder('utf-8', { fatal: true }).decode(plain.subarray(2, 2 + length));
  } catch (err) {
    throw err instanceof SealedError ? err : new SealedError('damaged');
  } finally {
    plain.fill(0);
  }
}

/** The whole link for a sealed note, on this site. */
function noteLink(origin, token) {
  return `${origin}/#${NOTE_KEY}=${token}`;
}

/** The sealed note in a link as pasted, or in a page's fragment: its token, or ''. */
function readNoteLink(text) {
  const m = NOTE_RE.exec(String(text || '').trim());
  return m ? m[1] : '';
}

export {
  NOTE_DAYS,
  NOTE_KEY,
  NOTE_MAX_BYTES,
  NOTE_SIZES,
  OLD_NOTES_END,
  noteEnds,
  noteLength,
  noteLink,
  openNote,
  readNoteLink,
  sealNote,
};
