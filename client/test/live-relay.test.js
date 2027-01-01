/**
 * ATONASHI — Calls and screens through the relay (Stage 49)
 *
 * GOAL:
 * Two ends of client/live-relay.js joined by a line that is played here, in played time: it
 * takes only so many bytes a second, and delivers each message a while later, in order.
 *
 * - whatever is put on a line comes out whole and in order, however large;
 * - a voice stays in time beside a camera, on a wide line and on a narrow one, and pictures
 *   become as large as the line allows, also when it changes on the way;
 * - a file on the same line keeps moving and leaves the voice its room, a narrow line included;
 * - a picture given up half way leaves nothing behind, and no change of it follows;
 * - silence and a still screen cost next to nothing, and answers no more than two a second;
 * - a busy page sends a picture each time it has time for one that is due;
 * - a device that answers nothing gets no pictures and still gets the voice;
 * - a screen shown after a call comes at once, at whatever moment the call ended, and one whose
 *   answer is lost goes on;
 * - a message that is not one of these is refused.
 *
 * Also: the page's sound, which needs no output of the device, and the watch over that one (Stage 53);
 * the clock of the beat, fetched before it is wanted (Stage 53); how pictures are laid out side
 * by side (client/group-call.js).
 */

import { RelayMedia } from '../live-relay.js';
import { arrange } from '../group-call.js';

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

const CALL_SOUND = 0;
const CALL_PICTURE = 1;
const SCREEN_PICTURE = 2;
const SCREEN_SOUND = 3;
const WHOLE = 0;
const CHANGE = 1;
const STEP_MS = 10;
const PACK_MS = 20;

let now = 0;
let clock = null;
let beating = 0;
let frames = 0;

const pattern = (length, seed) => Uint8Array.from({ length }, (_, i) => (i * 31 + seed * 7) & 0xff);
const same = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);

// What the engine uses of a browser. The camera is a busy picture: a whole one takes a byte for
// every six points, a change its share of the bits asked for. Each is packed a moment later.
let packing = [];
const stand = {
  Worker: class {
    constructor() { clock = this; }
    postMessage(every) { beating = every; }
    terminate() {}
  },
  MediaStream: class {},
  HTMLMediaElement: { HAVE_CURRENT_DATA: 2 },
  document: {
    createElement: (name) => (name === 'video'
      ? { readyState: 4, videoWidth: 1280, videoHeight: 720, play: () => Promise.resolve() }
      : { width: 0, height: 0, getContext: () => ({ drawImage() {} }) }),
  },
  VideoFrame: class {
    constructor(_, { timestamp }) { this.timestamp = timestamp; }
    close() {}
  },
  VideoEncoder: class {
    constructor({ output }) { Object.assign(this, { output, state: 'configured', encodeQueueSize: 0 }); }
    configure(config) { this.config = config; }
    encode({ timestamp }, { keyFrame }) {
      const { width, height, bitrate, framerate } = this.config;
      const bytes = new Uint8Array(keyFrame ? (width * height) / 6 : bitrate / 8 / framerate);
      frames += 1;
      new DataView(bytes.buffer).setUint32(0, frames);
      this.encodeQueueSize += 1;
      packing.push([now + PACK_MS, () => {
        this.encodeQueueSize -= 1;
        if (this.state !== 'closed') this.output({ byteLength: bytes.length, type: keyFrame ? 'key' : 'delta', timestamp, copyTo: (to) => to.set(bytes) });
      }]);
    }
    close() { this.state = 'closed'; }
  },
};

function played(run) {
  const before = Object.fromEntries(Object.keys(stand).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const [name, value] of Object.entries(stand)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  now = 5000;
  performance.now = () => now;
  try {
    run();
  } finally {
    // The page keeps its clock, unless that is lost: other tests make their own.
    clock.onerror();
    delete performance.now;
    for (const [name, was] of Object.entries(before)) {
      if (was) Object.defineProperty(globalThis, name, was);
      else delete globalThis[name];
    }
  }
}

// Two ends and the line between them; `rate`: bytes a second, each way, which may change. The way
// may be uneven (`jitter`: up to so many ms more), and in `parts`, as to the relay and from there:
// each takes in a whole message before it passes it on. Busy pages come to all beats of the clock
// but one in `busy` too late for pictures.
function join({ rate = Infinity, delay = 30, jitter = 0, parts = 1, deaf = false, busy = 1 } = {}) {
  const line = { rate, deaf };
  const onItsWay = [[], []];
  let chance = 1;
  const uneven = () => { chance = (chance * 48271) % 2147483647; return (jitter * chance) / 2147483647; };
  const ends = [0, 1].map(() => ({ readyState: 'open', bufferedAmount: 0, maxLiveBytes: 131000, live: false, onlive: null, free: Array(parts).fill(0), last: 0, messages: 0 }));
  ends.forEach((end, i) => {
    end.sendLive = (message) => {
      assert(message.length <= end.maxLiveBytes, 'no message is larger than the relay takes');
      let at = now;
      end.free.forEach((free, part) => { at = end.free[part] = Math.max(free, at) + (message.length * 1000) / line.rate; });
      end.last = Math.max(end.last, at + delay + uneven());
      end.messages += 1;
      if (!(line.deaf && i === 0)) onItsWay[i].push({ at: end.last, message });
    };
  });
  const [a, b] = ends.map((end) => new RelayMedia(end));
  const run = (ms, each = () => {}) => {
    for (const until = now + ms; now < until;) {
      now += STEP_MS;
      while (packing.length && packing[0][0] <= now) packing.shift()[1]();
      onItsWay.forEach((queue, i) => {
        while (queue.length && queue[0].at <= now) ends[1 - i].onlive(queue.shift().message);
      });
      each();
      if (now % 50 === 0 && beating) clock.onmessage({ data: Date.now() - (now % (50 * busy) ? 1000 : 0) });
    }
  };
  return { a, b, ends, line, run };
}

function listen(media, line) {
  const got = [];
  media._lines[line]._receiver = { take: (form, t, bytes) => got.push({ form, t, bytes, at: now }), close() {} };
  return got;
}

// Whatever still goes from this end, stopped.
const stop = (media) => [...media._senders].forEach((sender) => media.sending(sender, false));

// Something that speaks: a block of 80 bytes every 20 ms.
function speak(media) {
  media.sending({ beat() {} }, true);
  return () => { if (now % 20 === 0) media.put(CALL_SOUND, now, WHOLE, pattern(80, now)); };
}

function testWhole() {
  const { a, b, run } = join();
  a.sending({ beat() {}, resize() {} }, true);
  const got = [CALL_SOUND, CALL_PICTURE, SCREEN_PICTURE, SCREEN_SOUND].map((line) => listen(b, line));
  const put = [[], [], [], []];
  for (const [i, size] of [0, 1, 599, 40_000, 80, 300_000, 12_288, 3].entries()) {
    for (const line of [CALL_PICTURE, SCREEN_PICTURE, ...(size < 1000 ? [CALL_SOUND, SCREEN_SOUND] : [])]) {
      const entry = { form: i % 3, t: 4_000_000_000 + i, bytes: pattern(size, i + line) };
      a.put(line, entry.t, entry.form, entry.bytes);
      put[line].push(entry);
    }
  }
  run(8000);
  put.forEach((entries, line) => {
    assert(got[line].length === entries.length, `line ${line}: ${got[line].length} of ${entries.length} entries came`);
    entries.forEach((entry, i) => assert(got[line][i].form === entry.form && got[line][i].t === entry.t && same(got[line][i].bytes, entry.bytes), `line ${line}: entry ${i} came as it went`));
  });
  assert(a.counts[CALL_PICTURE].out === b.counts[CALL_PICTURE].in, 'both ends count the same');
  stop(a);
}

// Every change that comes builds on the picture before it: the frames are numbered.
function inOrder(pictures) {
  let last = null;
  for (const { form, bytes } of pictures) {
    const frame = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
    assert(form === WHOLE || frame === last + 1, `a change (${frame}) that builds on a picture that never came (${last})`);
    last = frame;
  }
}

function testVoiceFirst() {
  for (const { rate, delay, jitter = 0, parts, late, settled, width, first = 2000, before = 1000 } of [
    { rate: 2_000_000, delay: 20, late: 60, settled: 60, width: 960 },
    { rate: 2_000_000, delay: 20, jitter: 25, late: 60, settled: 60, width: 960, before: 0 },
    { rate: 200_000, delay: 60, late: 150, settled: 150, width: 960 },
    { rate: 60_000, delay: 40, late: 150, settled: 150, width: 480 },
    { rate: 60_000, delay: 40, jitter: 25, late: 150, settled: 150, width: 480, before: 0 },
    { rate: 30_000, delay: 40, jitter: 25, late: 150, settled: 120, width: 480, first: 2500, before: 0 },
    { rate: 500_000, delay: 400, late: 150, settled: 120, width: 960, first: 3500 },
    { rate: 300_000, delay: 100, jitter: 250, late: 150, settled: 120, width: 480, before: 0 },
    { rate: 200_000, delay: 60, jitter: 25, parts: 2, late: 150, settled: 120, width: 640, before: 0 },
    { rate: 60_000, delay: 40, jitter: 25, parts: 2, late: 150, settled: 120, width: 480, first: 2500, before: 0 },
  ]) {
    const { a, b, run } = join({ rate, delay, jitter, parts });
    const heard = listen(b, CALL_SOUND);
    const seen = listen(b, CALL_PICTURE);
    const say = speak(a);
    run(before, say);
    const { sender } = a.line('call-picture');
    sender.replaceTrack({});
    const began = now;
    run(12_000, say);
    // A block goes with the next message, up to 100 ms after it was spoken.
    const over = ({ at, t }) => at - t - delay - jitter - 110;
    const label = `${rate / 1000} KB/s${parts ? ' twice' : ''}, ${delay}${jitter ? ` to ${delay + jitter}` : ''} ms`;
    assert(heard.length > 570, `${label}: the voice came (${heard.length} blocks)`);
    assert(Math.max(...heard.map(over)) <= late, `${label}: the voice is never later than ${late} ms (${Math.max(...heard.map(over))})`);
    assert(Math.max(...heard.filter((h) => h.t > began + 2000).map(over)) <= settled, `${label}: nor than ${settled} ms once settled`);
    assert(seen.length > 60 && seen[0].form === WHOLE && seen[0].at - began < first, `${label}: pictures came (${seen.length}), the first after ${seen[0].at - began} ms`);
    inOrder(seen);
    assert(sender._steps[sender._step][0] >= width, `${label}: pictures of ${sender._steps[sender._step][0]}, not less than ${width}`);
    a.line('call-picture').release();
    assert(beating === 50, 'the clock runs for the voice');
    stop(a);
    assert(!beating, 'and rests after it');
  }
}

// A phone that walks out of good reception, and back into it.
function testNarrowing() {
  const { a, b, line, run } = join({ rate: 1_000_000 });
  const heard = listen(b, CALL_SOUND);
  const seen = listen(b, CALL_PICTURE);
  const say = speak(a);
  const { sender } = a.line('call-picture');
  sender.replaceTrack({});
  run(20_000, say);
  assert(sender._step === 3, 'the largest pictures on a wide line');
  line.rate = 50_000;
  const poor = now;
  run(15_000, say);
  const over = (from, to) => Math.max(...heard.filter(({ t }) => t >= from && t < to).map(({ at, t }) => at - t - 140));
  assert(over(poor, poor + 2000) < 1500, `a voice held up by what was on its way (${over(poor, poor + 2000)} ms)`);
  assert(over(poor + 2000, now) <= 150, `is back in time soon after (${over(poor + 2000, now)} ms)`);
  assert(sender._step < 2 && seen.some(({ at }) => at > now - 2000), 'and smaller pictures go on');
  inOrder(seen);
  line.rate = 1_000_000;
  run(60_000, say);
  assert(sender._step === 3, 'which are large again once there is room');
  a.line('call-picture').release();
  stop(a);
}

// A file beside a voice: it keeps to the pace it is given, in pieces no larger than it says, and
// waits while 128 KB of it wait on the line (client/transport.js).
function testFileBeside() {
  for (const { rate, late, settled, least } of [
    { rate: 5_000_000, late: 40, settled: 40, least: 600_000 },
    { rate: 300_000, late: 650, settled: 650, least: 60_000 },
    { rate: 60_000, late: 600, settled: 600, least: 25_000 },
  ]) {
    const { a, b, ends: [end], run } = join({ rate });
    const heard = listen(b, CALL_SOUND);
    const say = speak(a);
    run(1000, say);
    const began = now;
    let sent = 0;
    let piece = 0;
    let next = now;
    run(40_000, () => {
      say();
      while (now >= next && (end.free[0] - now) * rate < 128_000 * 1000) {
        end.free[0] = Math.max(end.free[0], now) + (piece * 1000) / rate;
        sent += piece;
        piece = Math.min(64 << 10, a.pace.piece);
        next = now + a.pace.delay(piece);
      }
    });
    const over = (from) => Math.max(...heard.filter(({ t }) => t >= from).map(({ at, t }) => at - t - 140));
    const label = `a file beside a voice at ${rate / 1000} KB/s`;
    assert(over(began) <= late, `${label}: the voice is never later than ${late} ms (${over(began)})`);
    assert(over(began + 5000) <= settled, `${label}: nor than ${settled} ms once settled (${over(began + 5000)})`);
    assert(sent / 40 >= least, `${label}: the file moves (${Math.round(sent / 40)} bytes a second)`);
    stop(a);
    assert(a.pace.bytesPerSecond === 0, 'and goes freely again after the call');
  }
}

function testGivenUp() {
  const { a, b, run } = join({ rate: 60_000 });
  const seen = listen(b, CALL_PICTURE);
  a.sending({ beat() {}, resize() {} }, true);
  a.put(CALL_PICTURE, 1, WHOLE, pattern(200_000, 1));
  run(500);
  assert(seen.length === 0 && b._in[CALL_PICTURE].length > 0, 'half of a picture came');
  a.drop(CALL_PICTURE);
  a.drop(CALL_PICTURE);
  a.put(CALL_PICTURE, 2, WHOLE, pattern(5000, 2));
  run(2000);
  assert(seen.length === 1 && seen[0].t === 2 && same(seen[0].bytes, pattern(5000, 2)), 'only the next one came, whole');
  stop(a);
}

function testCosts() {
  // Nothing to say, nothing to show.
  const quiet = join();
  quiet.a.sending({ beat() {}, resize() {} }, true);
  quiet.run(5000);
  assert(quiet.ends[0].messages === 0, 'silence costs no message');
  stop(quiet.a);

  // A cursor that blinks: small changes, gathered.
  const still = join();
  listen(still.b, SCREEN_PICTURE);
  still.a.sending({ beat() { still.a.put(SCREEN_PICTURE, now, CHANGE, pattern(40, 1)); }, resize() {} }, true);
  still.run(10_000);
  assert(still.ends[0].messages <= 24 && still.ends[1].messages <= 4, `a still screen costs two messages a second (${still.ends[0].messages}, ${still.ends[1].messages} back)`);
  stop(still.a);

  // A device that only watches answers on its own, now and then.
  const film = join({ rate: 1_000_000 });
  listen(film.b, SCREEN_PICTURE);
  film.a.line('screen-picture').sender.replaceTrack({});
  film.run(3000);
  const before = film.ends.map((end) => end.messages);
  film.run(10_000);
  const [out, back] = film.ends.map((end, i) => end.messages - before[i]);
  assert(out <= 105 && back <= 21, `a film costs ten messages a second and two back (${out}, ${back})`);
  film.a.line('screen-picture').release();
}

// A camera's smallest pictures are two beats apart. A busy page has time for pictures in few beats,
// and one goes in each of those.
function testBusyPage() {
  for (const [busy, least, most] of [[1, 45, 50], [3, 30, 34]]) {
    const { a, b, run } = join({ rate: 1_000_000, busy });
    const seen = listen(b, CALL_PICTURE);
    const { sender } = a.line('call-picture');
    sender.resize(-1);
    sender.replaceTrack({});
    run(5000);
    a.line('call-picture').release();
    assert(seen.length >= least && seen.length <= most, `with time for pictures in one beat of ${busy}, ${seen.length} came in five seconds, not ${least} to ${most}`);
  }
}

function testNoAnswer() {
  const { a, ends, run } = join({ deaf: true });
  const say = speak(a);
  a.line('call-picture').sender.replaceTrack({});
  run(6000, say);
  const pictures = a.counts[CALL_PICTURE].out - a.waiting(CALL_PICTURE);
  assert(pictures <= 40 << 10, `few pictures go unanswered (${pictures})`);
  assert(a.waiting(CALL_SOUND) < 500 && ends[0].messages > 50, 'the voice goes on');
  a.line('call-picture').release();
  assert(ends[0].live, 'live as long as somebody speaks');
  stop(a);
  assert(!ends[0].live, 'and not after');
}

// A device may owe an answer when the call ends, which was to go with the next thing it says.
function testAfterCall() {
  for (let moment = 0; moment < 600; moment += STEP_MS) {
    const { a, b, run } = join({ rate: 1_000_000 });
    const [one, other] = [speak(a), speak(b)];
    a.line('call-picture').sender.replaceTrack({});
    run(2000 + moment, () => { one(); other(); });
    a.line('call-picture').release();
    stop(a);
    stop(b);
    run(300);
    const seen = listen(b, SCREEN_PICTURE);
    a.line('screen-picture').sender.replaceTrack({});
    run(1000);
    a.line('screen-picture').release();
    assert(seen.length, `a call that ended after ${2000 + moment} ms leaves the next screen blank`);
  }
}

function testAnswerLost() {
  const { a, b, line, run } = join({ rate: 1_000_000 });
  const seen = listen(b, SCREEN_PICTURE);
  a.line('screen-picture').sender.replaceTrack({});
  run(3000);
  line.deaf = true;
  run(1500);
  line.deaf = false;
  const [again, before] = [now, seen.length];
  run(3500);
  a.line('screen-picture').release();
  assert(before && seen.some(({ at }) => at > again + 2500), 'pictures go on once the other device answers again');
}

function testRefused() {
  const piece = (line, length, there = length) => {
    const message = new Uint8Array(8 + there);
    new DataView(message.buffer).setUint32(4, ((line << 24) | length) >>> 0);
    return message;
  };
  const refuses = (message, label) => {
    const { b } = join();
    let threw = false;
    try { b._take(message); } catch { threw = true; }
    assert(threw, label);
  };
  refuses(piece(CALL_SOUND, 100, 20), 'a piece longer than its message');
  refuses(piece(9, 4), 'a line there is not');
  refuses(new Uint8Array(6), 'a message cut short');
  const huge = piece(CALL_PICTURE, 9);
  new DataView(huge.buffer).setUint32(8 + 5, 0x7fffffff);
  refuses(huge, 'an entry larger than any picture');
}

// The cameras in a call of several come out as large as the space lets them, and none of them lies under
// this device's own picture, whatever shape the space has.
function testArranged() {
  const camera = [640, 480];
  const phone = [480, 640];
  const of = (n, size = camera) => Array.from({ length: n }, () => size);
  const grid = (...args) => { const { columns, rows } = arrange(...args); return `${columns}x${rows}`; };
  assert(grid(of(1), 960, 720) === '1x1', 'one fills the space');
  assert(grid(of(4), 960, 720) === '2x2', 'four go two by two');
  assert(grid(of(2, phone), 960, 720) === '2x1', 'upright ones side by side');
  assert(grid(of(2), 480, 1200) === '1x2', 'in a tall space one above the other');
  assert(grid(of(7), 960, 720) === '3x3', 'seven in three columns');

  const own = [94, 72];
  const alone = arrange(of(1), 390, 292, own);
  assert(alone.width === 390 && alone.height === 292, 'a single one fills the space, with the own picture on it');
  for (const [width, height] of [[390, 292], [390, 245], [390, 160], [390, 90], [266, 200], [1900, 900], [360, 620], [300, 300]]) {
    for (const size of [camera, phone, [1280, 720]]) {
      for (let n = 2; n <= 8; n += 1) {
        const what = `${n} of ${size.join('x')} in ${width}x${height}`;
        const at = arrange(of(n, size), width, height, own);
        const free = arrange(of(n, size), width, height);
        const [w, h] = [at.width / at.columns, at.height / at.rows];
        const scale = Math.min(w / size[0], h / size[1]);
        assert(at.columns * at.rows >= n && at.width <= width && at.height <= height, `${what}: all have a place`);
        for (let i = 0; i < n; i += 1) {
          const right = ((i % at.columns) + 0.5) * w + (size[0] * scale) / 2;
          const foot = (Math.floor(i / at.columns) + 0.5) * h + (size[1] * scale) / 2;
          assert(right <= width - own[0] + 1 || foot <= height - own[1] + 1, `${what}: number ${i + 1} lies under the own picture`);
        }
        const largest = Math.min(free.width / free.columns / size[0], free.height / free.rows / size[1]);
        assert(scale >= largest * 0.5, `${what}: they are drawn at ${(scale / largest).toFixed(2)} of the size they could have`);
      }
    }
  }
}

// Stage 53: the page's sound does without the output of the device where the browser can, in steps that
// the coarsest timer keeps. What is heard, sent and recorded goes on whatever becomes of the output. In a
// call that is watched, and the page is told when nothing comes out of it and when something does again.
async function testWithoutOutput() {
  const made = [];
  const listening = [];
  let look = null;
  class Context {
    constructor(options) {
      Object.assign(this, { options, sampleRate: 48_000, currentTime: 0, state: 'running', played: [] });
      this.audioWorklet = { addModule: () => new Promise((resolve) => { this.loaded = resolve; }) };
      made.push(this);
    }

    async resume() { this.asked = (this.asked || 0) + 1; }

    async close() { this.state = 'closed'; }

    createMediaStreamSource() { return { connect: (node) => node, disconnect() {} }; }

    createMediaStreamDestination() {
      const track = { stop() {} };
      return { stream: { getAudioTracks: () => [track] } };
    }

    createBuffer() { return { copyToChannel() {} }; }

    createBufferSource() { return { connect: (node) => { this.through = node; }, start: (at) => this.played.push(at) }; }
  }
  const standing = {
    navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36' },
    AudioContext: Context,
    GainNode: class {
      constructor(ctx) { this.ctx = ctx; }

      connect(node) { [this.track] = node.stream.getAudioTracks(); }
    },
    ConstantSourceNode: class {
      constructor(ctx, { offset }) { this.play = () => { ctx.plays = offset; }; }

      connect(node) { node.hears = this; }

      start() { this.play(); }
    },
    AnalyserNode: class { constructor(ctx) { ctx.ear = this; } },
    AudioWorkletNode: class {
      constructor(ctx) {
        this.port = { postMessage() {} };
        listening.push(ctx);
      }

      connect(node) { return node; }

      disconnect() {}
    },
    MediaStream: class {},
    Worker: class {
      postMessage() {}

      terminate() {}
    },
    setInterval: (fn, ms) => { look = ms === 1000 ? fn : look; return ms; },
    clearInterval: (ms) => { if (ms === 1000) look = null; },
  };
  const before = Object.keys(standing).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  for (const [name, value] of Object.entries(standing)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  Context.prototype.setSinkId = () => {};
  Context.prototype.onerror = null;
  try {
    // One of its own, as what is lost stays so.
    const { RelayMedia: Media, holdSound } = await import('../live-relay.js?without-output');
    let told = 0;
    const hold = holdSound(() => { told += 1; });
    const [page, watch] = made;
    assert(page.options.sinkId.type === 'none' && page.options.latencyHint === 0.02 && page.options.sampleRate === 48_000, 'the page has a sound without the output, in steps of 20 ms');
    assert(made.length === 2 && !watch.options.sinkId && watch.plays === 0 && watch.ear.hears && look, 'in a call the output is watched, by a silence that something listens to');

    const line = new Media({ readyState: 'open', bufferedAmount: 0, maxLiveBytes: 131_000, sendLive() {} }).line('screen-sound');
    const { receiver } = line;
    page.currentTime = 100;
    receiver.take(2, 1000, new Uint8Array(480));
    const sending = line.sender.replaceTrack({});
    page.loaded();
    await sending;
    assert(made.length === 2 && page.played.length === 1 && page.played[0] > 100 && listening.length === 1 && listening[0] === page, 'one sound for all that is heard and sent');
    assert(page.through === receiver.node && receiver.node.ctx === page && receiver.node.track === receiver.track, 'what comes goes through where the page listens to it');

    const looks = (n, moves) => { for (let i = 0; i < n; i += 1) { watch.currentTime += moves; look(); } };
    looks(20, 1);
    looks(4, 0);
    assert(!hold.outputFailed && !told, 'one that stands still for a moment has not failed');
    looks(1, 0);
    assert(hold.outputFailed && told === 1, 'one that goes on standing still has');
    looks(5, 0);
    assert(told === 1, 'which is told once');
    looks(1, 1);
    assert(!hold.outputFailed && told === 2, 'until it goes on');
    watch.state = 'interrupted';
    looks(20, 0);
    assert(!hold.outputFailed && told === 2, 'a phone that rings is no failure');
    for (const ctx of [page, watch]) {
      const { asked } = ctx;
      ctx.state = 'suspended';
      ctx.onstatechange();
      assert(ctx.asked === asked + 1, 'after it rang, both are asked to go on');
      ctx.state = 'running';
      ctx.onstatechange();
      assert(ctx.asked === asked + 1, 'and once only');
    }
    looks(1, 1);

    watch.onerror();
    assert(hold.outputFailed && told === 3 && watch.state === 'closed' && !look, 'one that breaks off has failed, and is watched no more');
    receiver.take(2, 1020, new Uint8Array(480));
    assert(page.state === 'running' && page.played.length === 2, 'what is heard and sent goes on without it');
    const next = holdSound(() => { told += 1; });
    assert(next.outputFailed && made.length === 2 && told === 3, 'the browser takes it up again only for a page opened anew');
    assert(!holdSound().outputFailed, 'whoever does not ask is not told');

    const { holdSound: another } = await import('../live-relay.js?without-output-again');
    const usual = another(() => {});
    const [, , theirs, watched] = made;
    usual.release();
    usual.release();
    assert(theirs.state === 'closed' && watched.state === 'closed' && watched.onerror === null && !look, 'both end with the call');

    // Chrome from before 2023, or on an address without encryption; and a browser that says nothing of outputs.
    delete Context.prototype.setSinkId;
    const { holdSound: older } = await import('../live-relay.js?an-older-one');
    older();
    assert(!made.at(-1).options.sinkId, 'where the browser cannot do without the output, the sound has it');
    delete Context.prototype.onerror;
    const count = made.length;
    const { holdSound: silent } = await import('../live-relay.js?a-silent-one');
    assert(!silent(() => {}).outputFailed && made.length === count + 1 && !look, 'and one that never tells is not asked');
  } finally {
    for (const [name, was] of before) {
      delete globalThis[name];
      if (was) Object.defineProperty(globalThis, name, was);
    }
  }
}

// Stage 53: the page's sound in WebKit stands still when it is given a first file for its audio thread,
// for as long as it has been on before, and (Stage 55) when the first thing that is not silence goes to
// its output. There it gets both the moment it is made, and nobody can hear the second.
async function testFirstFile() {
  const kept = ['navigator', 'AudioContext', 'ConstantSourceNode'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const put = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  try {
    for (const [browser, userAgent, atOnce] of [
      ['Safari', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', 1],
      ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', 1],
      ['Chrome', 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36', 0],
      ['Firefox', 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 0],
    ]) {
      const files = [];
      const unheard = [];
      let lost = false;
      put('navigator', { userAgent });
      put('ConstantSourceNode', class {
        constructor(ctx, { offset }) { Object.assign(this, { ctx, offset }); }

        connect(node) { this.out = node === this.ctx.destination; }

        start() { unheard.push(this); }
      });
      put('AudioContext', class {
        constructor() { this.sampleRate = 48_000; this.destination = {}; this.audioWorklet = { addModule: async (href) => { files.push(href); if (lost) throw new Error('lost'); } }; }

        async resume() {}

        async close() {}
      });
      const { holdSound } = await import(`../live-relay.js?first-file-${browser}`);
      const [one, two] = [holdSound(), holdSound()];
      assert(files.length === atOnce && files.every((href) => /live-ear\.js$/.test(href)), `${browser} gets ${atOnce ? 'its first file at once' : 'none before it is needed'}: ${files}`);
      assert(unheard.length === atOnce && unheard.every(({ out, offset }) => out && offset > 0 && offset < 1e-6), `${browser} gets ${atOnce ? 'a sound at once that nobody hears' : 'no sound of its own'}`);
      const own = new URL('./disguise-worklet.js', import.meta.url);
      await Promise.all([one.load(own), two.load(own)]);
      assert(files.length === atOnce + 1, `${browser} gets each file once`);
      lost = true;
      const other = new URL('./another.js', import.meta.url);
      assert(await one.load(other).then(() => false, () => true), `${browser} tells of one that is lost`);
      lost = false;
      await one.load(other);
      assert(files.length === atOnce + 3, `${browser} asks for that one again`);
      one.release();
      two.release();
      await holdSound().load(own);
      assert(files.length === 2 * atOnce + 4 && unheard.length === 2 * atOnce, `${browser}, with its sound made anew, needs them anew`);
    }
  } finally {
    for (const [name, was] of kept) {
      delete globalThis[name];
      if (was) Object.defineProperty(globalThis, name, was);
    }
  }
}

// The clock is fetched while there is a network, and rests until somebody wants the beat. One whose
// file is lost is fetched again for as long as somebody does, and otherwise not before.
async function testClock() {
  const kept = ['Worker', 'setTimeout'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const made = [];
  let later = null;
  globalThis.Worker = class {
    constructor(url) {
      Object.assign(this, { url: String(url), every: null, ended: false });
      made.push(this);
    }

    postMessage(every) { this.every = every; }

    terminate() { this.ended = true; }
  };
  globalThis.setTimeout = (fn) => { later = fn; };
  try {
    const { beat, unbeat, warmBeat } = await import('../live-relay.js?clock');
    const beats = [0, 0];
    const [one, other] = [() => { beats[0] += 1; }, () => { beats[1] += 1; }];
    warmBeat();
    warmBeat();
    assert(made.length === 1 && /live-clock\.js$/.test(made[0].url) && made[0].every === 0, 'fetched once, and at rest');
    beat(one);
    assert(made.length === 1 && made[0].every === 50, 'it beats as soon as somebody wants it to, with nothing to fetch');
    beat(other);
    made[0].onmessage({ data: Date.now() });
    unbeat(one);
    made[0].onmessage({ data: Date.now() });
    assert(made[0].every === 50 && beats.join() === '1,2', `for each for as long as that one wants it (${beats})`);
    unbeat(other);
    unbeat(other);
    assert(made.length === 1 && made[0].every === 0 && !made[0].ended, 'and rests after the last');

    made[0].onerror();
    assert(made[0].ended && !later && made.length === 1, 'one that is lost at rest is not missed');
    beat(one);
    assert(made.length === 2 && made[1].every === 50, 'until it is wanted');
    made[1].onerror();
    later();
    assert(made.length === 3 && made[2].every === 50, 'and then it is fetched again and again');
    made[2].onerror();
    unbeat(one);
    later();
    assert(made.length === 4 && made[3].every === 0, 'as long as it is');
  } finally {
    for (const [name, was] of kept) {
      delete globalThis[name];
      if (was) Object.defineProperty(globalThis, name, was);
    }
  }
}

export async function runLiveRelayTest() {
  console.log('\n=== ATONASHI LIVE RELAY TEST (Stage 49) ===\n');
  played(() => {
    testWhole();
    testVoiceFirst();
    testNarrowing();
    testFileBeside();
    testGivenUp();
    testCosts();
    testBusyPage();
    testNoAnswer();
    testAfterCall();
    testAnswerLost();
    testRefused();
  });
  testArranged();
  await testClock();
  await testWithoutOutput();
  await testFirstFile();
  console.log('PASS: entries whole and in order, voice before pictures, a line that narrows, a file beside a voice, pictures given up, costs, a busy page, no answer, a screen after a call, refusals, the clock, columns\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runLiveRelayTest().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
