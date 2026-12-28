/**
 * ATONASHI — The microphone (Stage 52)
 *
 * COVERS:
 * 1. A browser that would turn the device's own microphone down is not asked to keep the voice at
 *    one loudness; every other browser is.
 * 2. The voice goes on at one loudness then all the same, from a microphone turned well down to one
 *    as loud as it gets; what is heard between the words is not raised with it, nor an echo of them
 *    or of what the device plays, and a door that falls shut does not take the voice away.
 * 3. A microphone nothing comes from is known, until something does; the page's sound is let go
 *    as soon as nothing needs it, and a phone never turns it on for this.
 * 4. Where the page can have no sound the microphone goes on as it comes, and a refusal is passed
 *    on with nothing left running.
 * 5. Once the page's sound is made anew the voice goes on from there, as loud as before.
 * 6. Where another device in the call cannot turn down what it plays, every browser listens to the
 *    voice for what comes back of it (howl.js), and sends it on softer when it does; until then a
 *    browser that evens the voice out itself sends the microphone as it comes.
 * 7. What the person is told when a microphone or a camera cannot be had.
 */

import { Loudness } from '../microphone.js';

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

const BROWSERS = {
  'Chrome on Windows': ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36', false],
  'Edge on Windows': ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36 Edg/149.0.0.0', false],
  'Chrome on a Mac': ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36', false],
  'Chrome on Linux': ['Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36', false],
  'Firefox on Linux': ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', true],
  'Safari on a Mac': ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', true],
  'Chrome on Android': ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36', true],
  'a tablet with Android': ['Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36', true],
  'an iPhone': ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', true],
  'an iPad': ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', true, 5],
};

// The module as one of these browsers runs it.
async function as(browser) {
  const [userAgent, , maxTouchPoints = 0] = BROWSERS[browser];
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent, maxTouchPoints }, configurable: true });
  return import(`../microphone.js?as=${encodeURIComponent(browser)}`);
}

async function testAskedFor() {
  for (const [browser, [, keeps]] of Object.entries(BROWSERS)) {
    const { MICROPHONE } = await as(browser);
    assert(MICROPHONE.autoGainControl === keeps, `${browser} is asked to keep the voice at one loudness: ${MICROPHONE.autoGainControl}`);
    assert(MICROPHONE.echoCancellation && MICROPHONE.noiseSuppression, `${browser} takes echo and noise away`);
  }
}

// How loud a voice of this loudness goes on for `looks` looks at it: words of four looks, of which
// one is as loud as it gets, and pauses of two, in which only `hush` is heard.
function said(loudness, voice, looks, hush = 0.0002) {
  const out = [];
  for (let i = 0; i < looks; i += 1) {
    const peak = i % 6 < 4 ? voice * [0.5, 1, 0.7, 0.6][i % 6] : hush;
    out.push(peak * loudness.next(peak));
  }
  return out;
}

function testLoudness() {
  // Between the words nothing at all, as where the browser takes noise away, or a little.
  for (const hush of [0, 0.0002]) {
    for (const voice of [0.01, 0.03, 0.1, 0.3, 1]) {
      const loudness = new Loudness();
      const first = Math.max(...said(loudness, voice, 30, hush).slice(18));
      assert(first > 0.15 && first < 0.45, `a voice of ${voice} goes on at ${first.toFixed(3)} after two seconds`);
      said(loudness, voice, 60, hush);
      const loudest = Math.max(...said(loudness, voice, 60, hush));
      assert(loudest > 0.2 && loudest < 0.45, `a voice of ${voice} goes on at ${loudest.toFixed(3)}`);
    }
  }

  // From loud to low and back, as somebody leans back and comes near again.
  const moving = new Loudness();
  said(moving, 0.5, 60);
  said(moving, 0.05, 90);
  assert(Math.max(...said(moving, 0.05, 30)) > 0.15, 'a voice that has become low is raised');
  assert(Math.max(...said(moving, 0.5, 30).slice(12)) < 0.45, 'and one that is loud again held back');

  // People talking low in the background are not brought to the front.
  const busy = new Loudness();
  const between = said(busy, 0.03, 120, 0.005).filter((_, i) => i % 6 > 3);
  assert(Math.max(...between.slice(4)) < 0.0125, `what is heard between the words stays low: ${Math.max(...between.slice(4)).toFixed(4)}`);

  // A door that falls shut takes little of the voice away, and that not for long.
  const startled = new Loudness();
  said(startled, 0.05, 60);
  startled.next(1);
  const after = said(startled, 0.05, 12);
  assert(Math.max(...after.slice(0, 6)) > 0.12, `the voice right after a door: ${Math.max(...after.slice(0, 6)).toFixed(3)}`);

  // What comes after the words, softer than they were, is their echo: it is not raised.
  const inARoom = new Loudness();
  said(inARoom, 0.1, 60);
  const usual = inARoom.next(0.1);
  for (let i = 0; i < 20; i += 1) {
    const times = inARoom.next(0.03 * 0.8 ** i);
    assert(times < usual * 1.05, `an echo is raised ${times.toFixed(1)} times, the voice ${usual.toFixed(1)}`);
  }

  // Nor is what is left of the other's voice, while it is played and a moment after; one's own is
  // found out all the same.
  const listening = new Loudness();
  let most = 0;
  for (let i = 0; i < 200; i += 1) {
    const talks = i % 8 < 5;
    most = Math.max(most, listening.next(talks || i % 8 === 5 ? 0.012 : 0.0002, talks ? 0.3 : 0));
  }
  assert(most <= 3.01, `what is left of the other's voice is raised ${most.toFixed(1)} times`);
  const answer = Math.max(...said(listening, 0.03, 40).slice(20));
  assert(answer > 0.15, `an answer then goes on at ${answer.toFixed(3)}`);

  // A hum alone is no voice.
  const humming = new Loudness();
  let times = 0;
  for (let i = 0; i < 300; i += 1) times = humming.next(0.0008);
  assert(times <= 3.01, `a hum is not taken for a voice (${times.toFixed(1)} times as loud)`);
  assert(new Loudness().next(0) <= 3.01, 'nor is nothing at all');
}

/* ---------- The page's sound, stood in for ---------- */

const made = { contexts: [], peak: 0, looks: null, howl: null, louder: null };

function standIn() {
  class Node {
    connect(to) { return to; }

    disconnect() {}
  }
  class Track {
    constructor() {
      Object.assign(this, { kind: 'audio', readyState: 'live', muted: false, enabled: true });
    }

    stop() { this.readyState = 'ended'; }
  }
  class Stream {
    constructor(tracks = []) { this._tracks = tracks; }

    getTracks() { return this._tracks; }

    getAudioTracks() { return this._tracks; }
  }
  class Context {
    constructor() {
      Object.assign(this, { sampleRate: 48000, state: 'running', currentTime: 0 });
      made.contexts.push(this);
    }

    async resume() {}

    async close() { this.state = 'closed'; }

    createMediaStreamSource() { return new Node(); }

    createMediaStreamDestination() { return Object.assign(new Node(), { stream: new Stream([new Track()]) }); }
  }
  Object.assign(globalThis, {
    MediaStream: Stream,
    AudioContext: Context,
    AnalyserNode: class extends Node {
      constructor(_, { fftSize }) { super(); this.fftSize = fftSize; }

      getFloatTimeDomainData(into) { into.fill(0); into[7] = -made.peak; }
    },
    GainNode: class extends Node {
      constructor(_, { gain }) {
        super();
        this.gain = { value: gain, setTargetAtTime: (value) => { this.gain.value = value; } };
        made.louder = this.gain;
      }
    },
    DynamicsCompressorNode: Node,
    DelayNode: Node,
  });
  return () => new Stream([new Track()]);
}

const playing = () => made.contexts.filter((ctx) => ctx.state === 'running').length;

// One of these browsers in a call with a device that cannot turn down what it plays.
async function guards(browser, stream) {
  const { Microphone, MICROPHONE } = await as(browser);
  const evensOut = !MICROPHONE.autoGainControl;
  let changes = 0;
  Object.assign(made, { peak: 0.02, louder: null });
  const mic = await Microphone.open(async () => stream(), () => { changes += 1; });
  const talk = (looks) => {
    for (let i = 0; i < looks && made.looks; i += 1) {
      made.peak = i % 6 < 4 ? 0.02 : 0;
      made.looks();
    }
  };
  talk(120);
  const [raw] = mic.stream.getTracks();
  const { track } = mic;
  changes = 0;
  mic.guard(true);
  mic.guard(true);
  talk(120);
  assert(made.howl && playing() === 1 && !mic.near, `${browser} listens for what comes back`);
  assert(mic.track === track && (track === raw) !== evensOut && !changes, `${browser} sends it as before until something does`);

  const full = evensOut ? made.louder.value : 1;
  Object.assign(mic._howl, { times: 0.25, near: true });
  made.looks();
  assert(mic.near && Math.abs(made.louder.value / full - 0.25) < 0.01, `${browser} sends it softer then`);
  assert(mic.track !== raw && changes === (evensOut ? 0 : 1) && made.howl, `${browser} sends it through the page, says so, and goes on listening`);
  const through = mic.track;
  Object.assign(mic._howl, { times: 0.5 });
  made.looks();
  assert(Math.abs(made.louder.value / full - 0.5) < 0.01, `${browser} sends it louder bit by bit`);

  mic.guard(false);
  assert(!made.howl && !mic.near, `${browser} no longer listens for it`);
  made.looks();
  assert(Math.abs(made.louder.value / full - 1) < 0.01 && mic.track === through && playing() === 1, `${browser} sends it in full again`);
  mic.guard(true);
  mic.close();
  assert(!made.looks && !made.howl && !playing() && raw.readyState === 'ended' && through.readyState === 'ended', `${browser} leaves nothing of that running`);

  // It need not have come to that: then the page's sound is let go once nothing needs it.
  const quiet = await Microphone.open(async () => stream());
  talk(1);
  quiet.guard(true);
  quiet.guard(false);
  talk(1);
  assert(playing() === (evensOut ? 1 : 0), `${browser} ${evensOut ? 'goes on evening the voice out' : 'lets the page’s sound go'}`);
  quiet.close();
  assert(!playing(), `${browser} leaves nothing running after that`);
}

async function testListening(stream) {
  const { setInterval: every, clearInterval: noMore } = globalThis;
  // The microphone looks ten times a second, howl.js twice.
  globalThis.setInterval = (look, ms) => { made[ms === 100 ? 'looks' : 'howl'] = look; return ms; };
  globalThis.clearInterval = (ms) => { if (ms) made[ms === 100 ? 'looks' : 'howl'] = null; };
  try {
    for (const browser of ['Firefox on Linux', 'Safari on a Mac', 'Chrome on Linux']) {
      const { Microphone } = await as(browser);
      const own = browser.startsWith('Chrome');
      let changes = 0;
      made.peak = 0;
      const mic = await Microphone.open(async () => stream(), () => { changes += 1; });
      const [raw] = mic.stream.getTracks();
      assert(!mic.heard && playing() === 1, `${browser} listens for the first sound`);
      assert((mic.track === raw) !== own, `${browser} sends ${own ? 'what the page has evened out' : 'the microphone as it comes'}`);
      made.looks();
      // As loud a voice as there is, at the lowest a browser turns a microphone down to.
      made.peak = 0.0003;
      made.looks();
      assert(!mic.heard && !changes, `${browser} hears nothing in a microphone turned all the way down`);
      made.peak = 0.02;
      made.looks();
      assert(mic.heard && changes === 1, `${browser} hears the first word`);
      assert(!!made.looks === own && playing() === (own ? 1 : 0), `${browser} ${own ? 'goes on listening, for the loudness' : 'then stops listening'}`);
      raw.muted = true;
      raw.onmute();
      assert(mic.muted && changes === 2, `${browser} tells of a microphone muted in the settings`);
      mic.turn(false);
      assert(!raw.enabled, `${browser} is muted at the microphone itself`);
      if (own) {
        // What it learned of the voice stays while it is muted.
        const before = made.louder.value;
        made.peak = 0;
        for (let i = 0; i < 100; i += 1) made.looks();
        assert(made.louder.value === before, `${browser} forgets the voice while it is muted`);
      }
      raw.readyState = 'ended';
      raw.onended();
      assert(mic.gone && changes === 3, `${browser} tells of one that is unplugged`);
      mic.close();
      mic.close();
      assert(!made.looks && !playing() && mic.track.readyState === 'ended', `${browser} leaves nothing running`);
    }

    for (const browser of Object.keys(BROWSERS)) await guards(browser, stream);

    const contexts = made.contexts.length;
    for (const browser of ['Chrome on Android', 'an iPhone', 'an iPad']) {
      const { Microphone } = await as(browser);
      const mic = await Microphone.open(async () => stream());
      assert(mic.heard && mic.track === mic.stream.getTracks()[0] && made.contexts.length === contexts, `${browser} is not listened to`);
      mic.close();
    }

    const { Microphone } = await as('Chrome on Linux');
    const refused = new Error('no');
    let thrown;
    await Microphone.open(async () => { throw refused; }).catch((error) => { thrown = error; });
    assert(thrown === refused && !playing(), 'a refusal is passed on, and nothing is left running');

    const none = Microphone.none('None here.');
    none.turn(true);
    none.close();
    assert(none.track === null && none.why === 'None here.' && none.heard && !none.muted && !none.gone, 'a device with no microphone');

    const { AudioContext } = globalThis;
    for (const broken of ['none to be had', 'one that takes no microphone']) {
      globalThis.AudioContext = broken === 'none to be had'
        ? class { constructor() { throw new Error('too many'); } }
        : class extends AudioContext { createMediaStreamSource() { throw new Error('another rate'); } };
      const mic = await Microphone.open(async () => stream());
      mic.guard(true);
      assert(mic.heard && mic.track === mic.stream.getTracks()[0] && !mic._howl && !playing(), `with no sound for the page (${broken}) it goes on as it comes`);
      mic.close();
    }
    globalThis.AudioContext = AudioContext;

    const mic = await Microphone.open(async () => stream());
    const { track } = mic;
    mic.guard(true);
    made.howl = null;
    made.peak = 0;
    made.looks();
    made.peak = 0.02;
    for (let i = 0; i < 20; i += 1) made.looks();
    const loud = made.louder.value;
    made.contexts.at(-1).onerror();
    assert(mic.track !== track && playing() === 1 && made.louder.value === 1 && made.howl, 'taken up again in the new sound');
    made.looks();
    assert(loud > 5 && Math.abs(made.louder.value / loud - 1) < 0.05, `as loud as before (${made.louder.value} for ${loud})`);
    mic.close();
    assert(!made.looks && !made.howl && !playing(), 'and nothing is left running');
  } finally {
    globalThis.setInterval = every;
    globalThis.clearInterval = noMore;
  }
}

async function testWhyNot() {
  const { whyNot } = await as('Chrome on Linux');
  const says = (name, device) => whyNot({ name }, device);
  assert(says('NotAllowedError', 'camera') === 'The browser was not allowed to use the camera. Allow it in the site’s settings, then try again.', 'not allowed');
  assert(says('NotFoundError', 'microphone') === 'This device has no microphone the browser can use.', 'none there');
  assert(says('NotReadableError', 'camera') === 'The camera is in use by another app. Close it there, then try again.', 'in use');
  assert(whyNot(undefined, 'camera and microphone') === 'The camera and microphone could not be started.', 'anything else');
}

export async function runMicrophoneTest() {
  const kept = ['navigator', 'MediaStream', 'AudioContext', 'AnalyserNode', 'GainNode', 'DynamicsCompressorNode', 'DelayNode']
    .map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  try {
    await testAskedFor();
    testLoudness();
    await testListening(standIn());
    await testWhyNot();
  } finally {
    for (const [name, was] of kept) {
      delete globalThis[name];
      if (was) Object.defineProperty(globalThis, name, was);
    }
  }
  console.log('PASS: the microphone (one loudness, the device left alone, silence noticed, reasons told)');
}
