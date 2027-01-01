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
 * 5. Taken up anew in the middle of a call, the voice goes on as loud as before.
 * 6. Where another device in the call cannot turn down what it plays, every browser listens to the
 *    voice for what comes back of it (howl.js), and sends it on softer when it does; until then a
 *    browser that evens the voice out itself sends the microphone as it comes.
 * 7. What the person is told when a microphone or a camera cannot be had.
 * 8. A disguised voice (Stage 53): nothing leaves the microphone but through what changes it, from
 *    the first moment on, and when it is turned on in the middle of a call. Where the file for it is
 *    lost, or does not come in time, the page changes it itself. Where it cannot be changed nothing
 *    is sent, and the person is told.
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

const made = { contexts: [], sources: [], changers: [], file: async () => {}, peak: 0, looks: null, howl: null, louder: null };

function standIn() {
  class Node {
    connect(to) {
      (this.to ||= new Set()).add(to);
      return to;
    }

    disconnect() { this.to = null; }
  }
  class Track {
    constructor() {
      Object.assign(this, { kind: 'audio', readyState: 'live', muted: false, enabled: true });
    }

    stop() { this.readyState = 'ended'; }

    clone() { return Object.assign(new Track(), { enabled: this.enabled }); }
  }
  class Stream {
    constructor(tracks = []) { this._tracks = tracks; }

    getTracks() { return this._tracks; }

    getAudioTracks() { return this._tracks; }
  }
  class Context {
    constructor() {
      Object.assign(this, { sampleRate: 48000, state: 'running', currentTime: 0, audioWorklet: { addModule: (href) => made.file(href) } });
      made.contexts.push(this);
    }

    async resume() {}

    async close() { this.state = 'closed'; }

    createMediaStreamSource(stream) {
      const source = Object.assign(new Node(), { from: stream.getTracks()[0] });
      made.sources.push(source);
      return source;
    }

    createMediaStreamDestination() {
      const track = new Track();
      return Object.assign(new Node(), { track, stream: new Stream([track]) });
    }

    createScriptProcessor(size) {
      const node = Object.assign(new Node(), { name: 'atonashi-disguise', size });
      Object.defineProperty(node, 'on', { get: () => !!node.onaudioprocess });
      made.changers.push(node);
      return node;
    }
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
    ConstantSourceNode: class extends Node { start() {} },
    DynamicsCompressorNode: Node,
    DelayNode: Node,
    AudioWorkletNode: class extends Node {
      constructor(ctx, name) {
        super();
        Object.assign(this, { name, on: true, port: { postMessage: () => { this.on = false; } } });
        made.changers.push(this);
      }
    },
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
  const mic = await Microphone.open(async () => stream(), { onchange: () => { changes += 1; } });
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
      const mic = await Microphone.open(async () => stream(), { onchange: () => { changes += 1; } });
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
      const { track } = mic;
      mic.close();
      mic.close();
      assert(!made.looks && !playing() && track.readyState === 'ended' && !mic.track, `${browser} leaves nothing running`);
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
    mic.disguise(true);
    assert(mic.track !== track && playing() === 1 && made.louder.value === 1 && made.howl, 'taken up anew as its voice is disguised');
    made.looks();
    assert(loud > 5 && Math.abs(made.louder.value / loud - 1) < 0.05, `as loud as before (${made.louder.value} for ${loud})`);
    mic.close();
    assert(!made.looks && !made.howl && !playing(), 'and nothing is left running');
  } finally {
    globalThis.setInterval = every;
    globalThis.clearInterval = noMore;
  }
}

// What of the microphone gets into what is sent: 'own' as it is, 'other' through what changes it.
function sent(mic) {
  if (!mic.track) return 'nothing';
  const { sources } = made;
  if (sources.some(({ from }) => from === mic.track)) return 'own';
  const found = new Set();
  const walk = (node, how) => {
    for (const to of node.to || []) {
      const by = to.name === 'atonashi-disguise' && to.on ? 'other' : how;
      if (to.track === mic.track) found.add(by);
      walk(to, by);
    }
  };
  for (const source of sources) if (source.from.enabled) walk(source, 'own');
  return [...found].join(' and ') || 'nothing';
}

async function testDisguise(stream) {
  const { setInterval: every, clearInterval: noMore, setTimeout: wait } = globalThis;
  globalThis.setInterval = (look, ms) => { made[ms === 100 ? 'looks' : 'howl'] = look; return ms; };
  globalThis.clearInterval = (ms) => { if (ms) made[ms === 100 ? 'looks' : 'howl'] = null; };
  let late = null;
  globalThis.setTimeout = (fn) => { late = fn; };
  const settle = () => new Promise((resolve) => { wait(resolve, 0); });
  let files = [];
  let arrive = null;
  const lost = async () => { throw new Error('lost on the way'); };
  try {
    for (const browser of ['Chrome on Linux', 'Firefox on Linux', 'Safari on a Mac', 'Chrome on Android', 'an iPhone']) {
      const { Microphone } = await as(browser);
      let changes = 0;
      Object.assign(made, { peak: 0.1, sources: [], changers: [] });
      files = [];
      made.file = (href) => { files.push(href); return new Promise((resolve) => { arrive = resolve; }); };

      // From the first moment.
      const mic = await Microphone.open(async () => stream(), { disguised: true, onchange: () => { changes += 1; } });
      const [raw] = mic.stream.getTracks();
      const first = mic.track;
      assert(mic.disguised && first && first !== raw && sent(mic) === 'nothing', `${browser} sends nothing until it can be changed: ${sent(mic)}`);
      assert(files.length === 1 && /disguise-worklet\.js$/.test(files[0]), `${browser} gets what changes it`);
      arrive();
      await settle();
      assert(mic.track === first && sent(mic) === 'other' && !mic.why, `${browser} then sends another voice: ${sent(mic)}`);

      // Off, and on again.
      mic.disguise(false);
      assert(sent(mic) === 'own' && !made.changers[0].on && changes === 1, `${browser} sends the own voice when asked to: ${sent(mic)}`);
      mic.disguise(false);
      mic.disguise(true);
      assert(sent(mic) !== 'own', `${browser} sends none of it from the moment it is asked not to`);
      await settle();
      assert(sent(mic) === 'other' && changes === 2, `${browser} sends another voice again: ${sent(mic)}`);

      made.changers.at(-1).onprocessorerror();
      assert(sent(mic) === 'nothing' && /cannot be changed/.test(mic.why), `${browser} sends nothing once that fails, and says so`);
      mic.close();
      assert(!playing() && made.changers.every((changer) => !changer.on) && raw.readyState === 'ended', `${browser} leaves nothing running`);

      // In the middle of a call, in which the voice went out as it was.
      made.file = async () => {};
      made.sources = [];
      const going = await Microphone.open(async () => stream());
      const out = going.track;
      going.disguise(true);
      assert(sent(going) !== 'own' && going.track !== out, `${browser} takes another track for it`);
      if (out === going.stream.getTracks()[0]) assert(!out.enabled, `${browser} makes the one that went out silent, whoever still has it`);
      await settle();
      assert(sent(going) === 'other', `${browser} changes it in the middle of a call: ${sent(going)}`);
      going.turn(false);
      assert(sent(going) === 'nothing', `${browser} is muted at the microphone`);
      going.close();
      assert(!playing() && made.sources.every(({ from }) => from.readyState === 'ended'), `${browser} leaves nothing of that running`);

      // Where its file does not come, the page changes it.
      for (const why of ['lost', 'late']) {
        made.file = why === 'lost' ? lost : () => new Promise(() => {});
        const here = await Microphone.open(async () => stream(), { disguised: true });
        await settle();
        if (why === 'late') {
          assert(sent(here) === 'nothing' && !here.why, `${browser} waits for a file that is on its way: ${sent(here)}`);
          late();
          await settle();
        }
        assert(sent(here) === 'other' && !here.why, `${browser}, with its file ${why}, sends another voice all the same: ${sent(here)}`);
        const changer = made.changers.at(-1);
        const voice = Float32Array.from({ length: 4 * changer.size }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 230 * i) / 48000));
        const out = new Float32Array(voice.length);
        const part = (all, at) => ({ getChannelData: () => all.subarray(at, at + changer.size) });
        for (let at = 0; at < voice.length; at += changer.size) changer.onaudioprocess({ inputBuffer: part(voice, at), outputBuffer: part(out, at) });
        const loud = (samples) => Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
        const [was, is] = [voice, out].map((all) => all.subarray(changer.size));
        const alike = Math.abs(was.reduce((sum, x, i) => sum + x * is[i], 0)) / was.length / loud(was) / loud(is);
        assert(loud(is) > loud(was) / 2 && loud(is) < loud(was) * 2 && alike < 0.9, `${browser} makes it anew in the page: ${loud(is)} for ${loud(was)}, alike by ${alike}`);
        here.close();
        assert(!changer.on && !changer.to && !playing(), `${browser} leaves nothing of that running`);
      }

      // Where it cannot be done nothing goes, and the reason is there.
      for (const [why, prepare] of [
        ['neither can be had', () => {
          made.file = lost;
          globalThis.AudioContext = class extends AudioContext { createScriptProcessor() { throw new Error('not in this browser'); } };
        }],
        ['the page can have no sound', () => { globalThis.AudioContext = class { constructor() { throw new Error('too many'); } }; }],
      ]) {
        const { AudioContext } = globalThis;
        prepare();
        for (const from of ['the start', 'the middle']) {
          let told = 0;
          const none = await Microphone.open(async () => stream(), { disguised: from === 'the start', onchange: () => { told += 1; } });
          none.disguise(true);
          await settle();
          assert(!none.track && /none of it is sent/.test(none.why), `${browser}, where ${why}, sends nothing from ${from}: ${none.why}`);
          if (why === 'neither can be had') assert(told > 0, `${browser} tells of it`);
          none.disguise(false);
          assert(none.track && !none.why, `${browser} sends the own voice once that is asked for`);
          none.close();
        }
        globalThis.AudioContext = AudioContext;
        made.file = async () => {};
      }
      assert(!playing(), `${browser} leaves nothing running after all that`);
    }
  } finally {
    globalThis.setInterval = every;
    globalThis.clearInterval = noMore;
    globalThis.setTimeout = wait;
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
  const kept = ['navigator', 'MediaStream', 'AudioContext', 'AnalyserNode', 'GainNode', 'DynamicsCompressorNode', 'DelayNode', 'AudioWorkletNode']
    .map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  try {
    await testAskedFor();
    testLoudness();
    const stream = standIn();
    await testListening(stream);
    await testDisguise(stream);
    await testWhyNot();
  } finally {
    for (const [name, was] of kept) {
      delete globalThis[name];
      if (was) Object.defineProperty(globalThis, name, was);
    }
  }
  console.log('PASS: the microphone (one loudness, the device left alone, silence noticed, a disguised voice only, reasons told)');
}
