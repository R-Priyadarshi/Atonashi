/**
 * ATONASHI — The words of a sealed file or note, on the page (Stage 52)
 *
 * The sheets for sealed files and for sealed notes both show the words something is sealed
 * with, whole or split among three people (client/split-words.js), and both read the words
 * that open it: all seven, or two people's eight. Each part finds its elements by the sheet's
 * prefix, 'seal' or 'note'.
 */

import { SEAL_WORDS, readSealWords } from './sealed.js';
import { SHARE_WORDS, joinShares, readShare, splitWords } from './split-words.js';

/** Copies `text`, and says so for a moment on the button, which else says `label`. */
export function copyFrom(button, label, text, copyText) {
  if (!text) return;
  copyText(text).then((ok) => {
    if (!ok) return;
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = label; }, 2000);
  }).catch(() => {});
}

export class WordsMade {
  constructor(root, prefix, copyText) {
    const $ = (id) => root.querySelector(`#${prefix}-${id}`);
    this.labelEl = $('words-label');
    this.wordsEl = $('words');
    this.copyBtn = $('copy-words');
    this.splitInput = $('split');
    this.sharesEl = $('shares');
    this.hintEl = $('shares-hint');
    this.words = null;
    this.copyBtn.onclick = () => copyFrom(this.copyBtn, 'Copy the words', this.words.join(' '), copyText);
    this.splitInput.onchange = () => this.render();
    this.rows = Array.from(this.sharesEl.children, (row, i) => {
      const [value, button] = row.querySelectorAll('.seal-words-value, .btn');
      button.onclick = () => copyFrom(button, 'Copy', this.shares[i].join(' '), copyText);
      return value;
    });
  }

  /** The words shown; null takes them, and any split of them, off the page. */
  set(words) {
    this.words = words;
    // One split for these words, however often the box is ticked: shares of two do not fit.
    this.shares = words && splitWords(words);
    if (!words) this.splitInput.checked = false;
    this.render();
  }

  render() {
    const split = this.splitInput.checked;
    this.labelEl.textContent = split ? 'Eight words for each person' : 'The seven words';
    this.wordsEl.textContent = this.words && !split ? this.words.join(' ') : '';
    this.wordsEl.hidden = split;
    this.copyBtn.hidden = split;
    this.sharesEl.hidden = !split;
    this.hintEl.hidden = !split;
    this.rows.forEach((row, i) => { row.textContent = this.shares && split ? this.shares[i].join(' ') : ''; });
  }
}

export class WordsTyped {
  /** `onChange()` runs after each change, `onEnter()` when Enter is pressed. */
  constructor(root, prefix, { onChange, onEnter }) {
    const $ = (id) => root.querySelector(`#${prefix}-${id}`);
    this.first = $('open-words');
    this.secondBox = $('open-second-box');
    this.second = $('open-second');
    for (const input of [this.first, this.second]) {
      input.oninput = () => {
        this.read();
        onChange();
      };
      input.onkeydown = (event) => { if (event.key === 'Enter') onEnter(); };
    }
    this.clear();
  }

  clear() {
    this.first.value = '';
    this.second.value = '';
    this.read();
  }

  setDisabled(disabled) {
    this.first.disabled = disabled;
    this.second.disabled = disabled;
  }

  // What is typed so far: `words`, the seven it comes to or null, and `hint`, what is wrong
  // with it or missing.
  read() {
    this.words = null;
    this.warns = true;
    const one = readSealWords(this.first.value);
    const slip = unknownWord(one, this.first.value);
    const share = one.words.length === SHARE_WORDS && !one.unknown.length ? readShare(one.words) : null;
    this.secondBox.hidden = !share;
    if (slip) this.hint = `Word ${slip} is not one Atonashi uses: check it.`;
    else if (one.words.length > SHARE_WORDS) this.hint = `That is ${one.words.length} words. There are seven, or eight for each of three people.`;
    else if (one.words.length === SHARE_WORDS && !one.unknown.length && !share) this.hint = 'These eight words do not fit together: check them. There are seven, or eight for each of three people.';
    else if (share) this.hint = this.readSecond(share);
    else {
      this.hint = '';
      if (one.words.length === SEAL_WORDS && !one.unknown.length) this.words = one.words;
    }
  }

  readSecond(share) {
    const other = readSealWords(this.second.value);
    const slip = unknownWord(other, this.second.value);
    if (slip) return `Word ${slip} of the other person’s is not one Atonashi uses: check it.`;
    if (other.words.length > SHARE_WORDS) return `That is ${other.words.length} words: each person has eight.`;
    if (other.words.length < SHARE_WORDS || other.unknown.length) {
      this.warns = false;
      return `These are the words of person ${share.person} of 3. Add those of another.`;
    }
    const second = readShare(other.words);
    if (!second) return 'The other person’s words do not fit together: check them.';
    if (second.person === share.person) return 'Those are the same person’s words again. Add those of another.';
    this.words = joinShares(share, second);
    return this.words ? '' : 'These two people’s words do not belong together.';
  }
}

// The place of the first word that is not on the list, once it is finished; 0 when there is none.
function unknownWord({ words, unknown }, value) {
  return unknown.find((place) => place < words.length || /[^a-z]$/i.test(value)) || 0;
}
