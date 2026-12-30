/**
 * ATONASHI — Print it, but keep nothing (Stage 53).
 *
 * What was sent to be printed is held in this page's memory, laid out where nobody sees it and
 * handed to the browser's own print window; it goes when the person is done with it, or with the
 * session. Photos, texts and the PDFs of Atonashi's own scanner are printed from this page, which
 * every browser can. Any other PDF is printed by the browser's own reader in a hidden frame, which
 * Chrome, Edge and Firefox do on a computer.
 *
 * A print window can make a PDF too, and paper can be copied. The page says so where it offers it.
 */

import { readPdf } from './scan-pdf.js';

const { userAgent = '', pdfViewerEnabled = false } = globalThis.navigator || {};

export const PRINTS = typeof globalThis.print === 'function';
export const PRINTS_ANY_PDF = PRINTS && pdfViewerEnabled && /Chrome\/|Firefox\//.test(userAgent) && !/Android|Mobile/.test(userAgent);

const SVG = 'http://www.w3.org/2000/svg';
// What the printer's list of jobs says: nothing of what it is, or where it came from.
const JOB_NAME = 'Page';
// The browser's own reader has this long to show itself.
const READER_MS = 20_000;

function svg(name, attributes) {
  const el = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
  return el;
}

/** What is printed now, in `root` (#print-room), which is seen on paper only (app.css). */
export class PrintRoom {
  constructor(root) {
    this.root = root;
    this.urls = [];
    this.run = 0;
  }

  url(blob) {
    const url = URL.createObjectURL(blob);
    this.urls.push(url);
    return url;
  }

  // Resolves once the browser has the picture, so that no page is printed empty.
  ready(el, attribute, blob) {
    return new Promise((resolve, reject) => {
      el.addEventListener('load', resolve, { once: true });
      el.addEventListener('error', () => reject(new Error('The picture cannot be read')), { once: true });
      el.setAttribute(attribute, this.url(blob));
    });
  }

  // A sheet of a scan, in the size it has: a card on it is as large as the card.
  sheet({ size: [w, h], pictures }) {
    const page = svg('svg', { class: w > h ? 'print-page print-lying' : 'print-page', viewBox: `0 0 ${w} ${h}` });
    const loaded = pictures.map(({ blob, at: [x, y, width, height] }) => {
      const image = svg('image', { x, y: h - y - height, width, height, preserveAspectRatio: 'none' });
      page.append(image);
      return this.ready(image, 'href', blob);
    });
    this.root.append(page);
    return Promise.all(loaded);
  }

  async photo(blob) {
    const image = document.createElement('img');
    image.className = 'print-page print-photo';
    image.alt = '';
    this.root.append(image);
    await this.ready(image, 'src', blob);
    image.classList.toggle('print-lying', image.naturalWidth > image.naturalHeight);
    await image.decode().catch(() => {});
  }

  async frame(blob) {
    const frame = document.createElement('iframe');
    frame.title = JOB_NAME;
    const loaded = this.ready(frame, 'src', new Blob([blob], { type: 'application/pdf' }));
    this.root.append(frame);
    let timer;
    const late = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('No reader')), READER_MS); });
    try {
      await Promise.race([loaded, late]);
    } finally {
      clearTimeout(timer);
    }
    return frame.contentWindow;
  }

  /**
   * Opens the print window for { kind: 'photo' | 'text' | 'pdf', blob, text }. Resolves to false
   * where this browser cannot print it; what was laid out stays until the next, or clear().
   */
  async print({ kind, blob, text }) {
    this.clear();
    const { run } = this;
    let win = globalThis;
    if (kind === 'text') {
      const words = document.createElement('pre');
      words.className = 'print-text';
      words.textContent = text;
      this.root.append(words);
    } else if (kind === 'photo') {
      await this.photo(blob);
    } else {
      const sheets = readPdf(new Uint8Array(await blob.arrayBuffer()));
      if (run !== this.run) return true;
      if (sheets) await Promise.all(sheets.map((sheet) => this.sheet(sheet)));
      else if (PRINTS_ANY_PDF) win = await this.frame(blob);
      else return false;
    }
    if (run !== this.run) return true;
    // On paper there is only this, until it is let go (app.css).
    document.body.classList.add('printing');
    const { title } = document;
    document.title = JOB_NAME;
    try {
      win.focus();
      win.print();
    } finally {
      setTimeout(() => { if (document.title === JOB_NAME) document.title = title; }, 1000);
    }
    return true;
  }

  clear() {
    this.run += 1;
    document.body.classList.remove('printing');
    this.root.replaceChildren();
    for (const url of this.urls) URL.revokeObjectURL(url);
    this.urls = [];
  }
}
