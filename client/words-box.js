/**
 * ATONASHI — The words of a sealed file or note, on the page (Stage 52)
 *
 * The sheets for sealed files and for sealed notes both show the words something is sealed
 * with, whole or split among three people (client/split-words.js), and both read the words
 * that open it: all seven, or two people's eight. Each part finds its elements by the sheet's
 * prefix, 'seal' or 'note'.
 */

import { copyFrom } from './button-answer.js';
import { SEAL_WORDS, readSealWords } from './sealed.js';
import { WORDS } from './spoken-code.js';
import { SHARE_WORDS, joinShares, readShare, splitWords } from './split-words.js';

export class WordsMade {
  constructor(root, prefix) {
    const $ = (id) => root.querySelector(`#${prefix}-${id}`);
    this.labelEl = $('words-label');
    this.wordsEl = $('words');
    this.copyBtn = $('copy-words');
    this.splitInput = $('split');
    this.sharesEl = $('shares');
    this.hintEl = $('shares-hint');
    this.words = null;
    this.copyBtn.onclick = () => copyFrom(this.copyBtn, this.words.join(' '));
    this.splitInput.onchange = () => this.render();
    this.rows = Array.from(this.sharesEl.children, (row, i) => {
      const [value, button] = row.querySelectorAll('.seal-words-value, .btn');
      button.onclick = () => copyFrom(button, this.shares[i].join(' '));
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
      input.onkeydown = (event) => {
        if (event.key !== 'Enter') return;
        if (!this.words) {
          this.read(true);
          onChange();
        }
        onEnter();
      };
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
  // with it or missing. With `all`, no more of them are on their way: Enter was pressed.
  read(all = false) {
    this.words = null;
    this.warns = true;
    const one = readTyped(this.first.value, all);
    const count = one.words.length;
    const share = count === SHARE_WORDS && !one.unknown.length ? readShare(one.words) : null;
    this.secondBox.hidden = !share;
    if (one.slip) this.hint = `Word ${one.slip} is not one Atonashi uses: check it.`;
    else if (count > SHARE_WORDS || (all && count && count < SEAL_WORDS)) this.hint = countOf(count);
    else if (one.unknown.length && count >= SEAL_WORDS) {
      this.warns = false;
      this.hint = `Word ${count} is not complete yet.`;
    } else if (share) this.hint = this.readSecond(share, all);
    else if (count === SHARE_WORDS) this.hint = 'These eight words do not fit together: check them. There are seven, or eight for each of three people.';
    else {
      this.hint = '';
      if (count === SEAL_WORDS) this.words = one.words;
    }
  }

  readSecond(share, all) {
    const other = readTyped(this.second.value, all);
    const count = other.words.length;
    if (other.slip) return `Word ${other.slip} of the other person’s is not one Atonashi uses: check it.`;
    if (count > SHARE_WORDS || (all && count && count < SHARE_WORDS)) return count === 1 ? 'That is 1 word: each person has eight.' : `That is ${count} words: each person has eight.`;
    if (count < SHARE_WORDS || other.unknown.length) {
      this.warns = false;
      if (count === SHARE_WORDS) return `Word ${count} of the other person’s is not complete yet.`;
      return `These are the words of person ${share.person} of 3. Add those of another.`;
    }
    const second = readShare(other.words);
    if (!second) return 'The other person’s words do not fit together: check them.';
    if (second.person === share.person) return 'Those are the same person’s words again. Add those of another.';
    this.words = joinShares(share, second);
    return this.words ? '' : 'These two people’s words do not belong together.';
  }
}

function countOf(count) {
  if (count === 1) return 'That is 1 word. There are seven, or eight for each of three people.';
  return `That is ${count} words. There are seven, or eight for each of three people.`;
}

// The words, and `slip`, the place of the first that is not on the list; 0 when there is none. The last one is
// left alone while it is being typed, for as long as it can still become one that is.
function readTyped(value, all) {
  const { words, unknown } = readSealWords(value);
  const last = words[words.length - 1];
  const growing = !all && /[a-z]$/i.test(value) && WORDS.some((word) => word.startsWith(last));
  return { words, unknown, slip: unknown.find((place) => place < words.length || !growing) || 0 };
}
