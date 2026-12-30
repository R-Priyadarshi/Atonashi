/**
 * ATONASHI — Subtitles in a call (Stage 53)
 *
 * What is said, written down while it is said, by the browser on this device. Most browsers send a
 * voice to their maker to have it written down; that way is never taken here. Only one that does it
 * on the device is asked to (in December 2026 that is Chrome on a computer), and told that it has to:
 * without the language on the device it writes nothing. A language it does not have yet it fetches
 * once, for itself.
 *
 * Each voice has an ear of its own, so that every line has its speaker. The lines stay on the screen
 * for a moment and are gone.
 */

import { language } from './i18n.js';

const Ear = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;

/**
 * Whether this browser can write down what is said without sending it anywhere, as far as it can be
 * told without asking it. Brave says so too, and then fetches a language for ever.
 */
export const canWriteDown = typeof Ear === 'function' && typeof Ear.available === 'function'
  && typeof Ear.install === 'function' && 'processLocally' in Ear.prototype && !('brave' in navigator);
export const CANNOT_WRITE_DOWN = 'This browser cannot write them down without sending the voice away. Turn them on in Chrome on a computer in this call, and they show here too.';

// What Chrome knows. It is asked only once the person wants subtitles: a browser made of Chrome's
// parts without this one ends the page, and the call with it.
const SPOKEN = ['en-US', 'hi-IN', 'es-ES', 'fr-FR', 'de-DE', 'it-IT', 'pt-BR', 'ja-JP', 'ko-KR', 'zh-CN', 'zh-TW', 'ru-RU',
  'pl-PL', 'tr-TR', 'id-ID', 'vi-VN', 'th-TH'];
const FETCH_MS = 10 * 60 * 1000;
// A browser ends an ear now and then, after a silence for one. It is opened again after this long,
// unless it broke off so many times in a row before it was open for LASTED_MS.
const AGAIN_MS = 300;
const LASTED_MS = 2000;
const GIVE_UP = 6;

const base = (tag) => tag.split('-')[0];

/** The languages to choose from, as [tag, name], the one the person most likely speaks first. */
export function spokenLanguages() {
  const names = new Intl.DisplayNames([language()], { type: 'language' });
  const own = [language(), ...navigator.languages].map(base);
  const near = (tag) => (own.includes(base(tag)) ? own.indexOf(base(tag)) : own.length);
  return [...SPOKEN].sort((a, b) => near(a) - near(b))
    .map((tag) => [tag, names.of(SPOKEN.filter((one) => base(one) === base(tag)).length > 1 ? tag : base(tag))]);
}

/** Has the browser get the language `tag` where it does not have it yet. Returns '' once it has, or why it has not. */
export async function fetchLanguage(tag, fetching = () => {}) {
  const wanted = { langs: [tag], processLocally: true };
  const state = await Ear.available(wanted).catch(() => 'unavailable');
  if (state === 'unavailable') return CANNOT_WRITE_DOWN;
  if (state !== 'available') fetching();
  // Asked for also where it is on the device already: the answer is for each site.
  let late = 0;
  const got = await Promise.race([Ear.install(wanted).catch(() => false), new Promise((done) => { late = setTimeout(done, FETCH_MS, false); })]);
  clearTimeout(late);
  return got ? '' : 'Your browser does not have this language yet. Is it online, and is there room on the device? Then turn them on again.';
}

export class Subtitles {
  /**
   * `said(who, text, done)` is what one voice says so far, and whether that was its last of it;
   * `failed()` is told when the browser writes nothing down.
   */
  constructor(tag, { said, failed }) {
    this._tag = tag;
    this._said = said;
    this._failed = failed;
    this._voices = new Map(); // who → { track, ear, again, tries }
  }

  /** The voices there are now: a Map from who it is to their track. */
  hear(tracks) {
    for (const [who, voice] of this._voices) if (tracks.get(who) !== voice.track) this._leave(who);
    for (const [who, track] of tracks) {
      if (!track || this._voices.has(who)) continue;
      const voice = { track, ear: null, again: 0, tries: 0 };
      this._voices.set(who, voice);
      this._open(who, voice);
    }
  }

  stop() {
    for (const who of [...this._voices.keys()]) this._leave(who);
  }

  _leave(who) {
    const voice = this._voices.get(who);
    this._voices.delete(who);
    clearTimeout(voice.again);
    if (voice.ear) voice.ear.abort();
  }

  _open(who, voice) {
    const ear = new Ear();
    const here = () => this._voices.get(who) === voice && voice.ear === ear;
    const began = performance.now();
    voice.ear = ear;
    ear.lang = this._tag;
    ear.processLocally = true;
    ear.continuous = true;
    ear.interimResults = true;
    ear.onresult = ({ resultIndex, results }) => {
      if (!here()) return;
      let so = '';
      for (let i = resultIndex; i < results.length; i += 1) {
        const text = results[i][0].transcript.trim();
        if (results[i].isFinal) {
          if (text) this._said(who, text, true);
        } else so = `${so} ${text}`.trim();
      }
      if (so) this._said(who, so, false);
    };
    ear.onend = () => {
      if (!here()) return;
      voice.tries = performance.now() - began > LASTED_MS ? 0 : voice.tries + 1;
      if (voice.tries >= GIVE_UP) {
        this.stop();
        this._failed();
        return;
      }
      voice.again = setTimeout(() => this._open(who, voice), AGAIN_MS);
    };
    try {
      ear.start(voice.track);
    } catch {
      ear.onend();
    }
  }
}

/* ---------- On the screen ---------- */

// So many lines at once, each for so long after its last word.
const LINES = 3;
const LINE_MS = 7000;

/** The lines in index.html (#call-words), with who says each. */
export class Words {
  constructor(root) {
    this.root = root;
    this._open = new Map(); // who → the line that voice is at
  }

  say(who, name, text, done) {
    let line = this._open.get(who);
    if (!line) {
      const row = document.createElement('p');
      row.dir = 'auto';
      const speaker = document.createElement('b');
      speaker.textContent = name;
      const words = document.createElement('span');
      row.append(speaker, ' ', words);
      line = { row, words, timer: 0 };
      this._open.set(who, line);
      this.root.append(row);
      while (this.root.children.length > LINES) this.root.firstElementChild.remove();
    }
    line.words.textContent = text;
    clearTimeout(line.timer);
    line.timer = setTimeout(() => {
      line.row.remove();
      if (this._open.get(who) === line) this._open.delete(who);
    }, LINE_MS);
    if (done) this._open.delete(who);
  }

  clear() {
    this._open.clear();
    this.root.replaceChildren();
  }
}
