/**
 * ATONASHI — The thread between the devices (Stage 53, client/thread.js)
 *
 * COVERS:
 * 1. What is sent runs faster and closer together the more of it goes, within limits; soft speech
 *    swings the line too, and the loudest no further than all the way.
 * 2. What is on its way is drawn frame by frame, each way in its own colour, and whatever has got
 *    across is told. Paused, it stands, and only the ring of a call still crosses. With nothing
 *    more to come it runs out, and with the connection gone it is gone too: then no frame is
 *    asked for.
 * 3. In a call the line is listened to: a voice swings it from its own side, in silence it is only
 *    looked at from time to time, and once the call is over not at all.
 * 4. Out of view, or where less motion is asked for, nothing is drawn and nothing waits.
 * 5. With the call in its small window it goes on there, once, whatever the page behind still had
 *    in hand, and it comes back with the call.
 */

import { Thread, pace, swing } from '../thread.js';

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

const WIDE = 460;

// What a window gives the line: frames, a timer, and word of whether it is seen.
function openWindow() {
  const page = {
    frame: null,
    timer: null,
    see: null,
    watching: 0,
    devicePixelRatio: 2,
    getComputedStyle: () => ({ getPropertyValue: (name) => `${name} ` }),
    requestAnimationFrame(run) { page.frame = run; },
    setTimeout(run) { page.timer = run; return 1; },
    clearTimeout() { page.timer = null; },
    ResizeObserver: class {
      observe() { page.watching += 1; }

      disconnect() { page.watching -= 1; }
    },
  };
  page.IntersectionObserver = class extends page.ResizeObserver {
    constructor(told) {
      super();
      page.see = (isIntersecting) => told([{ isIntersecting: !isIntersecting }, { isIntersecting }]);
    }
  };
  return page;
}

export async function runThreadTest() {
  console.log('--- TEST: the thread between the devices (Stage 53) ---');

  const KB = 1024;
  const rates = [1, 64 * KB, 512 * KB, 8 * KB * KB, 512 * KB * KB].map(pace);
  rates.reduce((slower, faster) => {
    assert(faster.speed >= slower.speed && faster.gap <= slower.gap, 'more a second did not run faster and closer together');
    return faster;
  });
  assert(pace(8 * KB * KB).speed > 2 * pace(64 * KB).speed, 'a fast connection looks like a slow one');
  assert(rates[0].speed >= 100 && rates.at(-1).speed <= 600 && rates.at(-1).gap >= 20, `beyond what can be followed: ${JSON.stringify(rates)}`);
  assert(swing(0) === 0 && swing(0.01) > 0.15 && swing(0.1) > swing(0.03) && swing(1) === 1, 'a voice does not swing it as loud as it is');

  const { matchMedia } = globalThis;
  let page = openWindow();
  let now = 0;
  let less = false;
  globalThis.matchMedia = () => ({ get matches() { return less; }, addEventListener() {} });

  // What one frame puts on the line: its lights with their colours, and how far a string swings.
  let lights = [];
  let swings = 0;
  const ctx = {
    setTransform() {}, beginPath() {}, moveTo() {}, stroke() {},
    clearRect() { lights = []; swings = 0; },
    createLinearGradient: () => ({ addColorStop() {} }),
    lineTo(x, y) { swings = Math.max(swings, Math.abs(y - 25)); },
    arc(x, y, r) { this.at = { x, y, r }; },
    fill() { lights.push({ ...this.at, color: this.fillStyle }); },
  };
  const canvas = { clientWidth: WIDE, clientHeight: 50, width: 0, height: 0, getContext: () => ctx, ownerDocument: { get defaultView() { return page; } } };
  // So many milliseconds, a frame every 16.
  const pass = (ms) => {
    let frames = 0;
    for (const until = now + ms; now < until;) {
      now += 16;
      const run = page.frame;
      page.frame = null;
      if (run) {
        frames += 1;
        run(now);
      }
    }
    return frames;
  };

  try {
    const arrived = [];
    const thread = new Thread(canvas, { onarrive: (way) => arrived.push(way) });
    assert(!thread.moving && pass(100) === 0, 'it draws before anything happens');

    thread.flow('out', 512 * KB);
    assert(thread.moving, 'what is sent does not move');
    pass(1000);
    const sent = lights.filter((light) => light.color === '--accent');
    assert(sent.length > 2 && lights.every((light) => light.color !== '--mint'), 'what goes out is not in the colour of this device');
    const furthest = Math.max(...sent.map((light) => light.x));
    pass(200);
    assert(Math.max(...lights.map((light) => light.x)) > furthest && arrived.length === 0, 'it does not run towards the other device');
    pass(3000);
    assert(arrived.length > 3 && arrived.every((way) => way === 'out'), `what got across was not told: ${arrived}`);

    thread.hold(true);
    pass(32);
    assert(!thread.moving, 'paused, it still moves');
    // A message waits with the files. The ring of a call is not held, and moves nothing else.
    const standing = () => JSON.stringify(lights.filter((light) => light.x > 0));
    const stood = standing();
    arrived.length = 0;
    thread.send('out');
    pass(100);
    assert(!thread.moving && standing() === stood, 'a message crosses while everything is paused');
    thread.send('in', true);
    pass(300);
    assert(thread.moving && lights.some((light) => light.color === '--mint'), 'a ring waits for the end of a pause');
    pass(1300);
    assert(arrived.join() === 'in' && !thread.moving && standing() === stood, 'a ring does not cross alone while everything else stands');
    thread.hold(false);
    assert(thread.moving, 'it does not go on after a pause');

    // Both ways at once: on two lanes, each coming from its own side.
    thread.flow('in', 512 * KB);
    pass(600);
    const [out, back] = ['--accent', '--mint'].map((color) => lights.filter((light) => light.color === color));
    assert(out.length && back.length && out[0].y < back[0].y && Math.max(...back.map((light) => light.x)) > WIDE / 2, 'what goes both ways is on one lane');

    thread.flow('out', 0);
    thread.flow('in', 0);
    pass(6000);
    assert(!thread.moving && lights.length === 0, 'it does not come to rest');

    arrived.length = 0;
    thread.send('in');
    pass(1600);
    assert(arrived.join() === 'in' && !thread.moving, 'a message does not cross once');

    thread.flow('out', 512 * KB);
    pass(500);
    thread.clear();
    pass(32);
    assert(!thread.moving && lights.length === 0, 'something is on its way without a connection');

    // A call: this side talks.
    let loud = [0.8, 0];
    thread.voices(() => loud);
    pass(700);
    assert(thread.moving && swings > 8, `a voice does not swing the line: ${swings}`);
    loud = [0, 0];
    pass(6000);
    assert(!thread.moving && page.timer && swings === 0, 'a silent line does not rest');
    loud = [0, 0.8];
    page.timer();
    pass(700);
    assert(thread.moving && swings > 8, 'it does not hear the other side after a silence');

    // The call goes into a window of its own while they talk, and comes back. A frame that a window
    // still had in hand by then draws nothing more, and asks for no other.
    const late = (window) => {
      const { frame } = window;
      window.frame = null;
      frame(now);
      return !window.frame;
    };
    const behind = page;
    page = openWindow();
    const small = page;
    thread.moved();
    assert(behind.watching === 0 && small.watching === 2 && small.frame, 'it stays behind when the call goes into its small window');
    pass(160);
    assert(swings > 8 && late(behind), 'the page behind draws it as well');
    page = behind;
    thread.moved();
    pass(160);
    assert(small.watching === 0 && behind.watching === 2 && thread.moving && swings > 8, 'it does not come back with the call');
    assert(late(small), 'the small window draws on after it is closed');

    thread.voices(null);
    pass(32);
    assert(!thread.moving && !page.timer && swings === 0, 'it listens on after the call');

    thread.flow('out', 512 * KB);
    pass(300);
    page.see(false);
    pass(32);
    assert(!thread.moving && lights.length === 0, 'it draws where nobody sees it');
    thread.send('out');
    page.see(true);
    pass(300);
    assert(thread.moving, 'it does not go on once it is seen again');
    less = true;
    pass(32);
    assert(!thread.moving && lights.length === 0, 'it moves where less motion is asked for');
    thread.send('out');
    thread.voices(() => [1, 1]);
    pass(32);
    assert(!thread.moving && !page.timer, 'less motion is not kept to');
  } finally {
    globalThis.matchMedia = matchMedia;
  }

  console.log('PASS: only what goes across, and who talks, moves on the thread\n');
}
