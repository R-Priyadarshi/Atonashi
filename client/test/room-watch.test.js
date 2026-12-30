/**
 * ATONASHI — Watch a room (Stage 53, client/room-watch.js)
 *
 * COVERS:
 * 1. How loud a moment is, from nothing to the loudest there is.
 * 2. What counts as loud in a room: a voice or a cry that goes on. A knock, a cough and all that
 *    stays below the mark do not, however often they come.
 * 3. It is told once, and is over eight seconds after the last of it: a baby that draws breath is
 *    still crying.
 * 4. The ear of the one who watches hears the peaks of what is played, does not take a page that
 *    was held up for a long noise, and is let go with everything it held.
 */

import { LoudEar, LoudTimes, loudness } from '../room-watch.js';

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

const STEP = 50;

// What is told of a room in which `level(t)` is heard, looked at twenty times a second.
function told(level, seconds, mark = 50, times = new LoudTimes()) {
  const out = [];
  for (let t = STEP; t <= seconds * 1000; t += STEP) if (times.hear(level(t), mark, t - STEP, t)) out.push([t, times.loud]);
  return out;
}

function testLoudness() {
  assert(loudness(0) === 0 && loudness(0.001) === 0, 'nothing, and what is as low as a microphone hisses');
  assert(loudness(1) === 100 && loudness(3) === 100, 'the loudest there is, and no more than that');
  assert(Math.abs(loudness(0.1) - 66.7) < 0.1 && Math.abs(loudness(0.01) - 33.3) < 0.1, 'evenly by the ear between them');
}

function testLoudTimes() {
  assert(!told(() => 49, 60).length, 'what stays below the mark');
  assert(!told((t) => (t % 3000 < 200 ? 100 : 0), 60).length, 'a knock every three seconds');
  assert(!told((t) => (t === 5000 ? 100 : 20), 30).length, 'one bang');

  const cry = told((t) => (t > 2000 && t <= 4000 ? 80 : 10), 30);
  assert(cry.length === 2, `a cry is told once, and its end: ${JSON.stringify(cry)}`);
  assert(cry[0][1] && cry[0][0] > 2300 && cry[0][0] <= 2500, `within half a second (${cry[0][0]})`);
  assert(!cry[1][1] && cry[1][0] === 12_000, `and over eight seconds after it (${cry[1][0]})`);

  const crying = told((t) => (t % 7000 < 1500 ? 80 : 10), 40);
  assert(crying.length === 1, `with breaths of five seconds it goes on: ${JSON.stringify(crying)}`);
  assert(told((t) => (t % 600 < 200 ? 80 : 10), 5).length === 1, 'short and often, as a dog barks, is loud too');

  // The mark can be moved while it is heard.
  const times = new LoudTimes();
  assert(!told(() => 60, 5, 70, times).length && told(() => 60, 5, 50, times).length === 1, 'the mark is the one of the moment');
  // Once over, what was heard before does not count again.
  const again = new LoudTimes();
  told((t) => (t <= 1000 ? 80 : 0), 9.5, 50, again);
  assert(!again.loud && !again.hear(80, 50, 9500, 9550) && again.hear(80, 50, 9550, 9950), 'after that it starts anew');
}

function testLoudEar() {
  const kept = ['Worker', 'AnalyserNode', 'performance'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  let clock = null;
  let every = 0;
  let peak = 0;
  let at = 1000;
  Object.assign(globalThis, {
    Worker: class {
      constructor() { clock = this; }

      postMessage(ms) { every = ms; }

      terminate() {}
    },
    AnalyserNode: class {
      constructor(_, { fftSize }) { this.fftSize = fftSize; }

      getFloatTimeDomainData(into) { into.fill(0); into[9] = -peak; }
    },
  });
  Object.defineProperty(globalThis, 'performance', { value: { now: () => at }, configurable: true, writable: true });
  try {
    const joined = [];
    const source = { connect: (node) => joined.push(node), disconnect: (node) => joined.splice(joined.indexOf(node), 1) };
    const levels = [];
    let changes = 0;
    const ear = new LoudEar({}, source, { mark: () => 50, heard: (level, changed) => { levels.push(level); changes += changed; } });
    const beats = (n, ms = 50) => {
      for (let i = 0; i < n; i += 1) {
        at += ms;
        clock.onmessage({ data: Date.now() });
      }
    };
    assert(joined.length === 1 && every === 50, 'it listens to what is played');
    assert(!ear.listens, 'until the first beat it knows nothing');
    beats(2);
    assert(ear.listens && changes === 1, 'from the first on it does, which is told');
    peak = 0.1;
    beats(1);
    assert(levels[0] === 0 && Math.abs(levels[2] - 66.7) < 0.1, `the largest sample, up or down, is how loud it is (${levels})`);
    beats(1, 5000);
    assert(!ear.loud, 'a page held up for five seconds heard only the end of them');
    beats(10);
    assert(ear.loud && changes === 2, 'a noise that goes on is told once');
    ear.close();
    assert(!joined.length && !every, 'nothing listens any more');
  } finally {
    // The page keeps its clock, unless that is lost: other tests make their own.
    if (clock) clock.onerror();
    for (const [name, was] of kept) {
      delete globalThis[name];
      if (was) Object.defineProperty(globalThis, name, was);
    }
  }
}

export async function runRoomWatchTest() {
  testLoudness();
  testLoudTimes();
  testLoudEar();
  console.log('PASS: watching a room (how loud, what is a noise and what a knock, when it is over)');
}
