/**
 * ATONASHI — The small window (Stage 53)
 *
 * Keeps a call in sight while something else is used. Chrome, Edge and Firefox on a computer give a
 * page a small window of its own that stays on top: the whole call goes into it, buttons and all, and
 * comes back when that is closed. Other browsers keep a picture on top, and nothing else: there it is
 * the camera of the others.
 */

import { translateIn } from './i18n.js';

const own = globalThis.documentPictureInPicture;
const WIDTH = 380;
const HEIGHT = 460;

export class SmallWindow {
  /**
   * `view`: the call as it stands in the page. `shows()`: whether it has a picture; `picture()` gives
   * that as a video. `moved` is told when it has gone out or come back, `resized` when its window has
   * another size: a page that is out of sight measures nothing itself.
   */
  constructor(view, { shows, picture, moved, resized }) {
    this.view = view;
    this._shows = shows;
    this._picture = picture;
    this._moved = moved;
    this._resized = resized;
    this._window = null;
    this._video = null;
    this._opening = false;
  }

  /** Whether there is anything this browser can keep in sight now. */
  get possible() {
    return own ? true : !!document.pictureInPictureEnabled && this._shows();
  }

  get isOpen() {
    return !!(this._window || this._video);
  }

  /** To be called in a press, as browsers open neither without one. */
  async open() {
    if (this.isOpen || this._opening || !this.possible) return;
    // The second press of a double click comes before the first has opened anything.
    this._opening = true;
    try {
      if (own) await this._openWindow();
      else await this._openPicture();
    } finally {
      this._opening = false;
    }
    this._moved();
  }

  close() {
    if (this._window) this._window.close();
    else if (this._video && document.pictureInPictureElement === this._video) document.exitPictureInPicture().catch(() => {});
  }

  /** To be called when a camera went off: a picture of nobody would stand still. */
  check() {
    if (this._video && !this._shows()) this.close();
  }

  async _openWindow() {
    const small = await own.requestWindow({ width: WIDTH, height: HEIGHT });
    const { document: page } = small;
    page.title = document.title;
    page.documentElement.lang = document.documentElement.lang;
    page.body.className = 'shell small-window';
    // What the page looks like is copied, not fetched again: without internet there is nothing to fetch.
    const looks = new small.CSSStyleSheet({ baseURL: document.baseURI });
    looks.replaceSync([...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).map((rule) => rule.cssText).join('\n'));
    page.adoptedStyleSheets = [looks];
    const place = document.createComment('');
    this.view.before(place);
    page.body.append(this.view);
    translateIn(this.view);
    this._play();
    this._window = small;
    small.addEventListener('resize', this._resized);
    small.addEventListener('pagehide', () => {
      this._window = null;
      place.replaceWith(this.view);
      this._play();
      this._moved();
    });
  }

  // A video stops when it is put into another page, and when its small picture is closed.
  _play() {
    for (const video of this.view.querySelectorAll('video')) if (video.srcObject) video.play().catch(() => {});
  }

  async _openPicture() {
    const video = await this._picture();
    await video.requestPictureInPicture();
    this._video = video;
    video.addEventListener('leavepictureinpicture', () => {
      this._video = null;
      // One that was made for this alone.
      if (!video.isConnected && video.srcObject) for (const track of video.srcObject.getTracks()) track.stop();
      this._play();
      this._moved();
    }, { once: true });
  }
}
