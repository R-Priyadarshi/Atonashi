/**
 * Hold to talk, subtitles, and the small window of a call.
 */

import { translate } from '../i18n.js';
import { whyNot } from '../microphone.js';
import { SmallWindow } from '../small-window.js';
import { CANNOT_WRITE_DOWN, Subtitles, Words, canWriteDown, fetchLanguage } from '../subtitles.js';
import { page } from './state.js';
import { callViewEl, callSubtitlesLangEl, callSubtitlesHintEl, callWordsEl } from './elements.js';
import { callLine } from './devices-line.js';
import { deviceLabel } from './devices.js';
import { sendLiveMessage } from './live-line.js';
import { liveLegs, getMicrophone, setMuted, useMic } from './call.js';
import { renderCall, arrangeFaces, placeOverAll } from './call-view.js';

/* ---------- Hold to talk ---------- */

export async function holdToTalk() {
  const c = page.call;
  if (!c || c.way === 'talk') return;
  if (page.holding && !c.mic.track && c.way === 'room' && !page.callStarting) {
    page.callStarting = true;
    c.trouble = '';
    try {
      const mic = await getMicrophone(c.way);
      if (page.call !== c) {
        mic.close();
        return;
      }
      c.mic = mic;
      mic.turn(false);
      useMic();
    } catch (error) {
      c.trouble = whyNot(error, 'microphone');
    } finally {
      page.callStarting = false;
    }
  }
  setMuted(!page.holding);
  if (page.call) renderCall();
}

/* ---------- Subtitles (client/subtitles.js) ----------
 *
 * Written by the browser of one device in the call, a computer, which sends each line to the others:
 * so a phone, whose browser cannot, shows them too. Nothing of them goes anywhere else, and none is
 * kept.
 */

export const words = new Words(callWordsEl);
// Who said a line, as the device that is sent it is told, and how much of a line goes at most, and
// how often while it is being said.
export const SPEAKERS = Object.freeze({ you: () => 'You', them: (l) => deviceLabel(l, 'The other device'), other: () => 'Someone else' });
export const SAID_MOST = 400;
const SAID_EVERY_MS = 700;

function sayOfSubtitles(text) {
  callSubtitlesHintEl.textContent = text;
  if (page.call) renderCall();
}

export async function setSubtitles(on) {
  const c = page.call;
  if (!c) return;
  c.wordless = !on;
  callSubtitlesHintEl.textContent = '';
  const writers = liveLegs().filter((leg) => leg.writes);
  for (const leg of writers) sendLiveMessage(leg.link, { t: 'subtitles', read: on });
  if (!on || writers.length) {
    stopSubtitles();
    renderCall();
    return;
  }
  if (!canWriteDown) {
    sayOfSubtitles(CANNOT_WRITE_DOWN);
    return;
  }
  c.writing = true;
  renderCall();
  const tag = callSubtitlesLangEl.value;
  const why = await fetchLanguage(tag, () => sayOfSubtitles('Your browser fetches this language once, about 300 MB the first time, and keeps it for itself. The subtitles begin after that.'));
  // Another language was chosen meanwhile, or none is wanted any more.
  if (page.call !== c || !c.writing || callSubtitlesLangEl.value !== tag) return;
  if (why) {
    c.writing = false;
    sayOfSubtitles(why);
    return;
  }
  c.subtitles = new Subtitles(tag, {
    said: wroteDown,
    failed: () => {
      stopSubtitles();
      sayOfSubtitles('Your browser stopped writing them down. Turn them on again to go on.');
    },
  });
  for (const leg of liveLegs()) sendLiveMessage(leg.link, { t: 'subtitles', on: true });
  writeDown();
  sayOfSubtitles('');
}

export function stopSubtitles() {
  if (!page.call) return;
  if (page.call.subtitles) {
    page.call.subtitles.stop();
    for (const leg of liveLegs()) sendLiveMessage(leg.link, { t: 'subtitles', on: false });
  }
  page.call.subtitles = null;
  page.call.writing = false;
  words.clear();
}

// Every voice in the call, for what writes them down.
export function writeDown() {
  if (page.call.subtitles) page.call.subtitles.hear(new Map([[page.call, page.call.mic.track], ...liveLegs().map((leg) => [leg, leg.audio.receiver.track])]));
}

// A line written down here goes to every device that wants to read it: what it says so far now and
// then, and the last of it always.
function wroteDown(who, text, done) {
  const own = who === page.call;
  showWords(who, own ? SPEAKERS.you() : SPEAKERS.them(who.link), text, done);
  const now = Date.now();
  if (!done && now - (who.saidAt || 0) < SAID_EVERY_MS) return;
  who.saidAt = now;
  for (const leg of liveLegs()) {
    const other = who === leg ? 'you' : 'other';
    if (leg.reads) sendLiveMessage(leg.link, { t: 'said', by: own ? 'them' : other, text: text.slice(-SAID_MOST), done });
  }
}

export function showWords(who, name, text, done) {
  words.say(who, translate(name), text, done);
  callWordsEl.hidden = false;
}

/* ---------- The small window, and the buttons of a headset ---------- */

export const smallWindow = new SmallWindow(callViewEl, {
  shows: () => liveLegs().some((leg) => leg.peerCamera),
  picture: pictureOfCall,
  resized: arrangeFaces,
  moved: () => {
    callLine.moved();
    placeOverAll();
    // The call may have ended while the browser was opening it.
    if (!page.call) {
      smallWindow.close();
      return;
    }
    if (page.call.wall && !smallWindow.isOpen) page.call.wall.remove(page.call);
    // The space is the picture's.
    page.call.more = false;
    renderCall();
  },
});

// The cameras of the others as one video, for a browser that keeps only a picture in sight.
async function pictureOfCall() {
  const { face } = liveLegs().find((leg) => leg.peerCamera);
  if (!page.call.wall && face.localName === 'video') return face;
  const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
  video.srcObject = page.call.wall ? new MediaStream([page.call.wall.without(page.call, false)]) : face.captureStream();
  await video.play();
  return video;
}
