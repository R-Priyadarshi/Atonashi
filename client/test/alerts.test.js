// Stage 35: alerts when something arrives (client/alerts.js), with the page, the browser's
// sound, vibration and pop-ups all stood in for.

import { resolveObjectURL } from 'node:buffer';
import { ArrivalAlerts } from '../alerts.js';

function check(ok, message) {
  if (!ok) throw new Error(`FAIL: ${message}`);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

class Target {
  constructor() {
    this.listeners = new Map();
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }

  removeEventListener(type, fn) {
    this.listeners.get(type)?.delete(fn);
  }

  fire(type, untrusted = false) {
    for (const fn of [...(this.listeners.get(type) || [])]) fn({ type, isTrusted: !untrusted });
  }

  count(type) {
    return this.listeners.get(type)?.size || 0;
  }
}

function world({ permission = 'default', answer = 'granted', mobile = false, popupsThrow = false, audio = true, vibrate = true, vendor = 'Google Inc.' } = {}) {
  const doc = new Target();
  doc.title = 'Atonashi';
  doc.visibilityState = 'visible';
  doc.focused = true;
  doc.hasFocus = () => doc.focused;

  const win = new Target();
  const shown = [];
  win.vibrations = [];
  win.focused = 0;
  win.focus = () => { win.focused += 1; };
  win.navigator = { vendor, userAgentData: { mobile } };
  if (vibrate) win.navigator.vibrate = (pattern) => { win.vibrations.push(pattern); return true; };

  class Notification {
    constructor(title, options) {
      if (popupsThrow) throw new TypeError('Illegal constructor');
      this.title = title;
      this.options = options;
      this.closed = false;
      shown.push(this);
    }

    close() {
      this.closed = true;
    }

    static async requestPermission() {
      Notification.permission = answer;
      return answer;
    }
  }
  Notification.permission = permission;
  win.Notification = Notification;

  win.elements = [];
  win.contexts = [];
  if (audio) {
    win.Audio = class {
      constructor(src) {
        this.src = src;
        this.plays = 0;
        win.elements.push(this);
      }

      async play() { this.plays += 1; }
    };
    win.AudioContext = class {
      constructor() {
        this.state = 'suspended';
        this.destination = {};
        this.started = [];
        win.contexts.push(this);
      }

      async resume() { this.state = 'running'; }

      async suspend() { this.state = 'suspended'; }

      createBuffer(channels, length, sampleRate) {
        const samples = new Float32Array(length);
        return { channels, sampleRate, getChannelData: () => samples };
      }

      createBufferSource() {
        const source = { to: null, connect: (node) => { source.to = node; }, start: () => { this.started.push(source); } };
        return source;
      }
    };
  }

  let clock = 10_000;
  const alerts = new ArrivalAlerts({ win, doc, now: () => clock });
  const away = () => { doc.visibilityState = 'hidden'; doc.focused = false; doc.fire('visibilitychange'); };
  const back = () => { doc.visibilityState = 'visible'; doc.focused = true; doc.fire('visibilitychange'); };
  const tick = (ms) => { clock += ms; };
  return { alerts, doc, win, shown, away, back, tick };
}

async function testCountAndChime() {
  const { alerts, doc, win, away, back, tick } = world();

  away();
  let done = alerts.alert('message');
  check(done.counted && doc.title === '(1) Atonashi', 'a message while away counts in the title');
  check(!done.chimed && !done.vibrated && win.elements.length === 0, 'nothing sounds before the page has been used');

  // A click made by a script is not the person's: the browser would not allow sound for it.
  win.fire('click', true);
  check(win.elements.length === 0 && win.count('click') === 1, 'a scripted click is not a use of the page');

  // The first click makes the sound ready, and plays nothing.
  win.fire('click');
  const [sound] = win.elements;
  check(win.elements.length === 1 && sound.plays === 0, 'the sound is made ready on the first click, silently');
  check(win.contexts.length === 0, 'and without an audio context, which can hold the page for seconds');
  check(win.count('click') === 0 && win.count('keydown') === 0, 'the first use is listened for once');

  done = alerts.alert('offer');
  check(done.chimed && sound.plays === 1, 'an offer while away chimes');
  check(doc.title === '(2) Atonashi', 'the count goes up');
  check(!done.vibrated && win.vibrations.length === 0, 'a hidden page does not vibrate');

  done = alerts.alert('received');
  check(!done.chimed && sound.plays === 1 && doc.title === '(3) Atonashi', 'one chime however much arrives at once, every arrival counted');
  tick(1600);
  done = alerts.alert('delivered');
  check(done.chimed && sound.plays === 2 && win.elements.length === 1, 'a later arrival chimes again, with the same sound');

  back();
  check(doc.title === 'Atonashi' && alerts.unseen === 0, 'coming back clears the count');
}

// How much of one pitch there is in a stretch of sound (Goertzel).
function strength(samples, rate, pitch) {
  const k = 2 * Math.cos((2 * Math.PI * pitch) / rate);
  let a = 0;
  let b = 0;
  for (const level of samples) [a, b] = [level + k * a - b, a];
  return Math.sqrt(a * a + b * b - k * a * b) / samples.length;
}

function checkNotes(samples, rate, where) {
  const part = (from, to) => samples.slice(Math.round(from * rate), Math.round(to * rate));
  const most = (part) => part.reduce((top, level) => Math.max(top, Math.abs(level)), 0);
  check(Math.abs(samples.length / rate - 0.43) < 0.001, `${where}: two notes of 0.32 s, the second 0.11 s later`);
  for (const [from, to, note, other] of [[0, 0.1, 784, 1175], [0.12, 0.3, 1175, 784]]) {
    const [right, wrong] = [note, other].map((pitch) => strength(part(from, to), rate, pitch));
    check(right > 4 * wrong && right > strength(part(from, to), rate, note * 1.06), `${where}: ${note} Hz from ${from} s on`);
  }
  check(most(samples) > 0.1 && most(samples) < 0.15, `${where}: soft (${most(samples)})`);
  check(most(part(0, 0.001)) < 0.002 && most(part(0.42, 0.43)) < 0.002, `${where}: it comes and goes without a click`);
}

async function testTheSound() {
  const { win } = world();
  win.fire('click');
  const file = Buffer.from(await resolveObjectURL(win.elements[0].src).arrayBuffer());
  const [riff, size, wave, fmt] = [file.toString('latin1', 0, 4), file.readUInt32LE(4), file.toString('latin1', 8, 12), file.toString('latin1', 12, 16)];
  check(riff === 'RIFF' && wave === 'WAVE' && fmt === 'fmt ' && size === file.length - 8, 'the sound is a WAV file of its full length');
  const rate = file.readUInt32LE(24);
  const format = [file.readUInt32LE(16), file.readUInt16LE(20), file.readUInt16LE(22), file.readUInt32LE(28), file.readUInt16LE(32), file.readUInt16LE(34)];
  check(format.join() === [16, 1, 1, rate * 2, 2, 16].join(), 'one channel of 16 bits, uncompressed');
  check(file.toString('latin1', 36, 40) === 'data' && file.readUInt32LE(40) === file.length - 44, 'and nothing but the sound after that');
  checkNotes(Array.from({ length: (file.length - 44) / 2 }, (_, i) => file.readInt16LE(44 + i * 2) / 32768), rate, 'the element');
}

// Safari lets no element start in a page that is out of sight, but a context that a tap has started.
async function testSafari() {
  const { alerts, win, away, tick } = world({ vendor: 'Apple Computer, Inc.' });
  win.fire('click');
  const [audio] = win.contexts;
  check(audio.state === 'running', 'the sound is started inside the first tap');
  await settle();
  check(win.contexts.length === 1 && audio.state === 'suspended' && win.elements.length === 0, 'then asleep');

  away();
  for (const n of [1, 2]) {
    check(alerts.alert('offer').chimed, 'an offer while away chimes');
    await settle();
    check(audio.started.length === n && audio.state === 'running', 'the sound plays');
    const { buffer, to, onended } = audio.started[n - 1];
    check(to === audio.destination && buffer.channels === 1, 'where it can be heard');
    checkNotes(buffer.getChannelData(0), buffer.sampleRate, 'the context');
    onended();
    await settle();
    check(audio.state === 'suspended', 'the sound goes back to sleep after the chime');
    tick(1600);
  }
}

async function testLooking() {
  const { alerts, doc, win } = world();
  win.fire('keydown');
  await settle();

  let done = alerts.alert('message');
  check(!done.counted && !done.chimed && doc.title === 'Atonashi', 'nothing is counted or sounded while the person is looking');
  check(done.vibrated && win.vibrations.length === 1, 'a phone on screen vibrates');

  // On screen in a window that is not in front: counted, and the chime plays.
  doc.focused = false;
  done = alerts.alert('connected');
  await settle();
  check(done.counted && done.chimed && done.vibrated, 'a window behind another is told everything');

  check(alerts.alert('a file name.jpg') === null, 'only known kinds of alert exist');
}

async function testSoundOff() {
  const { alerts, win, away } = world();
  win.fire('click');
  alerts.setSound(false);
  const done = alerts.alert('message');
  check(!done.vibrated && win.vibrations.length === 0, 'no vibration with sound off');
  away();
  const later = alerts.alert('message');
  await settle();
  check(later.counted && !later.chimed && win.elements[0].plays === 0, 'with sound off the title still counts, silently');
  alerts.setSound(true);
  check(alerts.alert('message').chimed && win.elements.length === 1 && win.elements[0].plays === 1, 'sound comes back on');

  // No vibration and no sound in this browser: the count still works.
  const bare = world({ audio: false, vibrate: false });
  bare.win.fire('click');
  bare.away();
  const plain = bare.alerts.alert('offer');
  check(plain.counted && !plain.chimed && !plain.vibrated, 'a browser without sound or vibration still gets the count');
}

async function testPopups() {
  const { alerts, win, shown, away, back } = world();
  check(alerts.popupsPossible, 'a computer browser can show pop-ups');
  away();
  check(!alerts.alert('message').popup && shown.length === 0, 'no pop-up before the person allows them');

  back();
  check(await alerts.allowPopups() === 'granted', 'allowed from a click');
  check(shown.length === 1 && shown[0].options.body.includes('never show names'), 'the first pop-up says they are on, and what they hold');

  away();
  const done = alerts.alert('offer');
  check(done.popup && shown.length === 2, 'a pop-up while away');
  const popup = shown[1];
  check(shown[0].closed, 'one pop-up at a time');
  check(popup.title === 'Atonashi' && popup.options.body === 'Files are waiting for your answer', 'the pop-up says only what kind of thing arrived');
  check(popup.options.tag === 'atonashi' && popup.options.silent === true, 'pop-ups replace each other and make no sound of their own');

  back();
  check(popup.closed, 'coming back closes the pop-up');

  away();
  alerts.alert('message');
  shown[2].onclick();
  check(win.focused === 1 && shown[2].closed, 'clicking a pop-up brings Atonashi to the front and closes it');

  // Taken back in the browser's settings during the visit: nothing is shown, nor claimed.
  win.Notification.permission = 'denied';
  const before = shown.length;
  check(!alerts.alert('message').popup && shown.length === before, 'no pop-up once the browser takes permission back');
  win.Notification.permission = 'granted';

  alerts.stopPopups();
  check(!alerts.alert('message').popup, 'no pop-ups once turned off');
}

async function testPopupsRefused() {
  check(await world({ answer: 'denied' }).alerts.allowPopups() === 'denied', 'a refusal is reported');
  check(await world({ answer: 'default' }).alerts.allowPopups() === 'default', 'a dismissed question is reported');
  check(await world({ permission: 'denied' }).alerts.allowPopups() === 'denied', 'pop-ups blocked in the browser are reported');

  const phone = world({ mobile: true });
  check(!phone.alerts.popupsPossible && await phone.alerts.allowPopups() === 'unsupported', 'a phone is not offered pop-ups');

  // A browser that shows pop-ups only through a service worker throws when asked for one.
  const strict = world({ popupsThrow: true });
  check(await strict.alerts.allowPopups() === 'unsupported' && strict.alerts.popups === false, 'a browser that cannot show one is found out on the first');

  const granted = world({ permission: 'granted' });
  granted.alerts.popups = true;
  granted.away();
  check(granted.alerts.alert('received').popup, 'pop-ups allowed on an earlier visit work at once');
}

// Stage 53: when it gets loud in a room this device watches, somebody may have to be woken.
async function testAlarm() {
  const { setInterval: every, clearInterval: noMore } = globalThis;
  const rings = new Map();
  let id = 0;
  globalThis.setInterval = (fn, ms) => { check(ms >= 2000 && ms <= 4000, `again after ${ms} ms`); rings.set(id += 1, fn); return id; };
  globalThis.clearInterval = (one) => { rings.delete(one); };
  const ring = () => { for (const fn of rings.values()) fn(); };
  try {
    const { alerts, doc, win, away } = world();
    win.fire('click');
    alerts.setSound(false);
    away();
    check(alerts.alarm('loud').counted && doc.title === '(1) Atonashi', 'it counts as any other');
    check(win.vibrations.length === 1 && rings.size === 1, 'a phone shakes, also where the alarm was not made ready');
    alerts.hush();
    check(!rings.size, 'and stops when it is seen to');

    alerts.wakeAlarm();
    alerts.wakeAlarm();
    const [chime, alarm] = win.elements;
    check(win.elements.length === 2 && alarm.plays === 0, 'made ready in a press, once and silently');
    alerts.alarm('loud');
    check(alarm.plays === 1 && chime.plays === 0, 'it rings also where the person wants no sound for the rest');
    ring();
    ring();
    check(alarm.plays === 3 && win.vibrations.length === 4, 'again and again');
    alerts.alarm('loud');
    alerts.hush();
    check(!rings.size && alarm.plays === 4, 'and one hush is enough for two');

    const file = Buffer.from(await resolveObjectURL(alarm.src).arrayBuffer());
    const samples = Array.from({ length: (file.length - 44) / 2 }, (_, i) => file.readInt16LE(44 + i * 2) / 32768);
    const loudest = samples.reduce((top, level) => Math.max(top, Math.abs(level)), 0);
    check(loudest > 0.55 && loudest < 0.65, `far louder than the chime, and nothing is cut off (${loudest})`);
    check(samples.length / file.readUInt32LE(24) > 0.8, 'and longer');
  } finally {
    globalThis.setInterval = every;
    globalThis.clearInterval = noMore;
  }
  const silent = world({ audio: false, vibrate: false });
  silent.win.fire('click');
  silent.alerts.wakeAlarm();
  silent.away();
  check(silent.alerts.alarm('loud').counted, 'a browser with neither still counts it');
  silent.alerts.hush();
}

export async function runAlertsTest() {
  console.log('--- STARTING ALERTS TEST ---');
  await testCountAndChime();
  await testTheSound();
  await testSafari();
  await testLooking();
  await testSoundOff();
  await testPopups();
  await testPopupsRefused();
  await testAlarm();
  console.log('--- ALERTS TEST PASSED ---');
}
