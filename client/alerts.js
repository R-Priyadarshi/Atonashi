// Stage 35: telling the person that something arrived while they were not looking at
// Atonashi. A short sound and a count in the tab's title until they come back; on a computer, a
// pop-up as well if they allow it; on a phone, a vibration while the page is open. A phone's
// browser shows pop-ups only through a service worker, and Atonashi installs none (it keeps
// nothing on the device), so a phone gets no pop-ups.
//
// No alert says what arrived or from whom. The system may keep pop-ups after the tab has
// gone, so they hold no names and no messages, and each closes once the person is back.

import { translate } from './i18n.js';

const TEXT = Object.freeze({
  nearby: 'A device wants to connect',
  connected: 'A device connected',
  offer: 'Files are waiting for your answer',
  message: 'A message arrived',
  // Stage 45: a photo, a video, a recording or a text to see once, and a screen to watch.
  'seen-once': 'Something arrived to see once',
  'to-print': 'Something arrived to be printed',
  screen: 'A device wants to show you its screen',
  // Stage 46.
  call: 'A device wants to talk live',
  // Stage 52.
  board: 'A device wants to write and draw with you',
  // Stage 53: whether to send to every device of the room, and a room this one watches
  // (client/room-watch.js).
  circle: 'The room has a question for you',
  loud: 'It is loud in the room you watch',
  'room-lost': 'The room is no longer watched',
  received: 'Files received',
  'not-received': 'Some files did not arrive',
  delivered: 'Files delivered',
  'not-delivered': 'Some files were not delivered',
});

// Two soft notes, each loudest after a moment and 1,200 times softer at both its ends. However much
// arrives at once, one chime in this long.
const CHIME = Object.freeze({ notes: [784, 1175], loudest: 0.12 });
const NOTE_GAP_S = 0.11;
const NOTE_S = 0.32;
const RISE_S = 0.015;
const SAMPLES_PER_S = 22050;
const CHIME_EVERY_MS = 1500;
// The one alert that may have to wake somebody: louder, and again and again until it is seen to.
const ALARM = Object.freeze({ notes: [1175, 880, 1175, 880, 1175, 880], loudest: 0.6 });
const ALARM_EVERY_MS = 2500;
const VIBRATION = [90, 60, 90];

function samplesOf({ notes, loudest }) {
  const samples = new Float32Array((NOTE_GAP_S * (notes.length - 1) + NOTE_S) * SAMPLES_PER_S);
  notes.forEach((frequency, n) => {
    const from = Math.round(n * NOTE_GAP_S * SAMPLES_PER_S);
    for (let i = 0; i < NOTE_S * SAMPLES_PER_S; i += 1) {
      const t = i / SAMPLES_PER_S;
      const fade = t < RISE_S ? 1 - t / RISE_S : (t - RISE_S) / (NOTE_S - RISE_S);
      samples[from + i] += loudest * 1200 ** -fade * Math.sin(2 * Math.PI * frequency * t);
    }
  });
  return samples;
}

/** Plays sounds in audio elements, which never hold the page: from the samples of one, what plays it. */
function byElements({ Audio }) {
  return (samples) => {
    const bytes = samples.length * 2;
    // A WAV file: "RIFF", "WAVE", "fmt " with one channel of 16 bits, and "data".
    const head = new Uint32Array([0x46464952, 36 + bytes, 0x45564157, 0x20746d66, 16, 0x00010001,
      SAMPLES_PER_S, SAMPLES_PER_S * 2, 0x00100002, 0x61746164, bytes]);
    const wav = new Blob([head, Int16Array.from(samples, (level) => level * 32767)], { type: 'audio/wav' });
    const element = new Audio(URL.createObjectURL(wav));
    return () => element.play();
  };
}

/** The same in an audio context, asleep between them. */
function byContext({ AudioContext, webkitAudioContext }) {
  const audio = new (AudioContext || webkitAudioContext)();
  // Started inside the person's own tap or key press, as Safari requires, then asleep.
  audio.resume().then(() => audio.suspend()).catch(() => {});
  return (samples) => {
    const sound = audio.createBuffer(1, samples.length, SAMPLES_PER_S);
    sound.getChannelData(0).set(samples);
    return async () => {
      await audio.resume();
      const source = audio.createBufferSource();
      source.buffer = sound;
      source.onended = () => audio.suspend().catch(() => {});
      source.connect(audio.destination);
      source.start();
    };
  };
}

export class ArrivalAlerts {
  constructor({ win = globalThis.window, doc = globalThis.document, now = () => Date.now() } = {}) {
    this.win = win;
    this.doc = doc;
    this.now = now;
    this.title = doc.title;
    this.unseen = 0;
    this.sound = true;
    this.popups = false;
    this.popup = null;
    this.player = null;
    this.playChime = null;
    this.playAlarm = null;
    this.ringing = 0;
    this.used = false;
    this.lastChime = -Infinity;

    const back = () => {
      if (this.looking()) this.seen();
    };
    doc.addEventListener('visibilitychange', back);
    win.addEventListener('focus', back);

    // A page may make a sound or vibrate only once it has been used. The sound is made ready then.
    const used = (event) => {
      if (!event.isTrusted) return;
      win.removeEventListener('click', used, true);
      win.removeEventListener('keydown', used, true);
      this.used = true;
      if (this.sound) this.wakeSound();
    };
    win.addEventListener('click', used, true);
    win.addEventListener('keydown', used, true);
  }

  // Called from the person's own click on the tick box, so the sound can be made ready.
  setSound(on) {
    this.sound = !!on;
    if (this.sound && this.used) this.wakeSound();
  }

  looking() {
    return this.doc.visibilityState === 'visible' && this.doc.hasFocus();
  }

  // Computers only: a phone's browser shows pop-ups through a service worker alone.
  get popupsPossible() {
    const { Notification, navigator } = this.win;
    return typeof Notification === 'function' && !(navigator && navigator.userAgentData && navigator.userAgentData.mobile);
  }

  /** Tells of `kind` (a key of TEXT) as the moment allows. Returns what it did. */
  alert(kind) {
    const text = TEXT[kind];
    if (!text) return null;
    const done = { vibrated: false, counted: false, chimed: false, popup: false };
    // A phone on the table vibrates while Atonashi is open on it.
    if (this.sound && this.used && this.doc.visibilityState === 'visible') done.vibrated = this.vibrate();
    if (this.looking()) return done;
    this.unseen += 1;
    this.doc.title = `(${this.unseen}) ${this.title}`;
    done.counted = true;
    if (this.sound) done.chimed = this.chime();
    if (this.popups) done.popup = this.showPopup(text);
    return done;
  }

  // The person is back: the count goes and so does the pop-up.
  seen() {
    if (this.unseen) {
      this.unseen = 0;
      this.doc.title = this.title;
    }
    this.closePopup();
  }

  vibrate() {
    const { navigator } = this.win;
    try {
      return !!(navigator && typeof navigator.vibrate === 'function' && navigator.vibrate(VIBRATION));
    } catch {
      return false;
    }
  }

  // Making an audio context waits for the computer's sound service, and one that was stuck froze
  // the page for up to 20 s at its first click (Stage 51). Safari gets one all the same: it lets no
  // element start in a page that is out of sight, which is when the chime is needed.
  wakeSound() {
    if (this.playChime) return;
    const { win } = this;
    try {
      const player = /Apple/.test(win.navigator.vendor) ? byContext(win) : byElements(win);
      this.playChime = player(samplesOf(CHIME));
      this.player = player;
    } catch {
      // A browser without sound: the title still counts.
    }
  }

  /** Makes the alarm ready, in a press of the person who will be woken by it. */
  wakeAlarm() {
    this.wakeSound();
    if (this.player) this.playAlarm ||= this.player(samplesOf(ALARM));
  }

  /** Tells of `kind` and rings, whatever the person chose for the rest, until `hush()`. */
  alarm(kind) {
    this.hush();
    const ring = () => {
      this.vibrate();
      if (this.playAlarm) this.playAlarm().catch(() => {});
    };
    ring();
    this.ringing = setInterval(ring, ALARM_EVERY_MS);
    return this.alert(kind);
  }

  hush() {
    clearInterval(this.ringing);
    this.ringing = 0;
  }

  chime() {
    const at = this.now();
    if (!this.playChime || at - this.lastChime < CHIME_EVERY_MS) return false;
    this.lastChime = at;
    this.playChime().catch(() => {});
    return true;
  }

  showPopup(text) {
    const { Notification } = this.win;
    if (!this.popupsPossible || Notification.permission !== 'granted') return false;
    this.closePopup();
    try {
      // Silent: the chime is the sound, and none at all when sound is off.
      const popup = new Notification('Atonashi', { body: translate(text), tag: 'atonashi', icon: 'icon-192.png', silent: true });
      popup.onclick = () => {
        try { this.win.focus(); } catch {}
        popup.close();
      };
      this.popup = popup;
      return true;
    } catch {
      // A browser that shows pop-ups only through a service worker.
      this.popups = false;
      return false;
    }
  }

  closePopup() {
    if (!this.popup) return;
    try { this.popup.close(); } catch {}
    this.popup = null;
  }

  /**
   * Asks for pop-ups, from the person's own click. Returns 'granted', 'denied', 'default'
   * (the question was dismissed) or 'unsupported'.
   */
  async allowPopups() {
    if (!this.popupsPossible) return 'unsupported';
    const { Notification } = this.win;
    let answer = Notification.permission;
    if (answer === 'default') {
      try {
        answer = await Notification.requestPermission();
      } catch {
        answer = Notification.permission;
      }
    }
    if (answer !== 'granted') return answer === 'denied' ? 'denied' : 'default';
    this.popups = true;
    // The first shows what they look like, and that this browser can show them at all.
    return this.showPopup('Pop-ups are on. They never show names or messages.') ? 'granted' : 'unsupported';
  }

  stopPopups() {
    this.popups = false;
    this.closePopup();
  }
}
