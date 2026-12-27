/**
 * ATONASHI — Liveness (Stage 33)
 *
 * A device that vanishes without closing anything is noticed after LIVENESS_QUIET_MS
 * without a byte from it. What counts as hearing from it, what does not, and what the
 * transport does when the link has gone quiet. And that no beat goes alone (Stage 51).
 */

import { AtonashiTransport, LinkLiveness, LIVENESS_QUIET_MS, answersAtOnce } from '../transport.js';
import { AtonashiReceiver, MSG_ALIVE, encodeAliveFrame } from '../receiver.js';
import { RELAY_QUIET_MS } from '../relay.js';

function eq(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`FAIL: ${message} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
  }
}

const pairs = (entries) => new Map(Object.entries(entries));

function testQuiet() {
  const live = new LinkLiveness(0);
  eq(live.sample(pairs({ a: 100 }), 1000), true, 'bytes at the start');
  eq(live.sample(pairs({ a: 100 }), 1000 + LIVENESS_QUIET_MS - 1), true, 'quiet, not yet for long');
  eq(live.sample(pairs({ a: 100 }), 1000 + LIVENESS_QUIET_MS), false, 'quiet for long enough');

  const back = new LinkLiveness(0);
  back.sample(pairs({ a: 100 }), 0);
  eq(back.sample(pairs({ a: 101 }), 2500), true, 'one more byte is a sign of life');
  eq(back.sample(pairs({ a: 101 }), 2500 + LIVENESS_QUIET_MS - 1), true, 'and quiet is counted from it');

  // When the browser drops a pair after a change of network, the total falls. That is
  // not silence: the new pair is heard.
  const moved = new LinkLiveness(0);
  moved.sample(pairs({ old: 5_000_000, next: 0 }), 0);
  eq(moved.sample(pairs({ next: 10 }), LIVENESS_QUIET_MS), true, 'bytes on a new pair count');
  eq(moved.sample(pairs({ next: 10, late: 0 }), LIVENESS_QUIET_MS * 2 - 1), true, 'a pair with nothing on it is no sign');
  eq(moved.sample(pairs({ next: 10, late: 0 }), LIVENESS_QUIET_MS * 2), false, 'nor does it hold off the end');

  const none = new LinkLiveness(0);
  eq(none.sample(new Map(), LIVENESS_QUIET_MS), false, 'no pairs at all is silence');

  // Stage 51: it may be asked to be less quiet from some moment on, and bytes that were still on
  // their way then change nothing about that.
  const asked = new LinkLiveness(0, 30_000);
  asked.sample(pairs({ a: 1 }), 5000);
  asked.allow(25_000, 3000);
  eq(asked.sample(pairs({ a: 1 }), 27_999), true, 'the time counts from the question');
  eq(asked.sample(pairs({ a: 2 }), 27_999), true, 'something that was on its way');
  eq(asked.sample(pairs({ a: 2 }), 30_999), false, 'and then nothing');
}

function fakeChannel(sent) {
  return {
    readyState: 'open',
    bufferedAmount: 0,
    send: (frame) => sent.push(frame),
    close() {
      this.readyState = 'closed';
    },
  };
}

function fakePc(report) {
  return {
    getStats: async () => report.value,
    close() {},
  };
}

const stats = (bytes) => [{ id: 'p', type: 'candidate-pair', bytesReceived: bytes }, { id: 't', type: 'transport', bytesReceived: 1e9 }];

async function testTransport() {
  // Heard from: the link stays, and a beat went out.
  {
    const sent = [];
    const report = { value: stats(10) };
    const t = new AtonashiTransport(null, []);
    t.channel = fakeChannel(sent);
    t.pc = fakePc(report);
    let closed = 0;
    t.addEventListener('close', () => { closed += 1; });
    t.answer();
    eq(sent.length, 0, 'a device that has not said that it takes a beat is sent none');
    t.startLiveness(encodeAliveFrame());
    t._liveness = new LinkLiveness(performance.now() - LIVENESS_QUIET_MS * 2);
    t._liveness.sample(pairs({ p: 5 }), performance.now() - LIVENESS_QUIET_MS * 2);
    await t._beat();
    eq(sent.length, 2, 'beats go out in twos (Stage 51)');
    t.answer();
    eq(sent.length, 4, 'and so does an answer');
    eq(sent.every((frame) => frame[0] === MSG_ALIVE), true, 'and they are beats');
    eq(closed, 0, 'a link that was heard from stays');
    eq(t.destroyed, false, 'and is not torn down');
    t.destroy();
    eq(t._beatTimer, null, 'ending the link stops the beat');
  }

  // Not heard from for long enough: the link ends, and says why.
  {
    const sent = [];
    const report = { value: stats(10) };
    const t = new AtonashiTransport(null, []);
    t.channel = fakeChannel(sent);
    t.pc = fakePc(report);
    let closed = 0;
    t.addEventListener('close', () => { closed += 1; });
    t.startLiveness(encodeAliveFrame());
    const then = performance.now() - LIVENESS_QUIET_MS - 1;
    t._liveness = new LinkLiveness(then);
    t._liveness.sample(pairs({ p: 10 }), then);
    await t._beat();
    eq(closed, 1, 'a quiet link ends');
    eq(t.wentSilent, true, 'because it went quiet');
    eq(t.silentMs, LIVENESS_QUIET_MS, 'and for how long');
    eq(t.destroyed, true, 'and is torn down');
    eq(t._beatTimer, null, 'with its beat');
  }

  // A browser that does not count bytes per pair gets no watch.
  {
    const report = { value: [{ id: 't', type: 'transport', bytesReceived: 1 }] };
    const t = new AtonashiTransport(null, []);
    t.channel = fakeChannel([]);
    t.pc = fakePc(report);
    t.startLiveness(encodeAliveFrame());
    t._liveness = new LinkLiveness(performance.now() - LIVENESS_QUIET_MS * 10);
    await t._beat();
    eq(t.destroyed, false, 'no counts, no verdict');
    t.destroy();
  }

  // Stage 51: a relayed link whose device was gone from the server is asked for a word. Until the
  // answer it may be quiet for no longer than a direct one, whatever was still on its way.
  for (const answers of [true, false]) {
    const t = new AtonashiTransport(null, []);
    t.relay = true;
    t.channel = { ...fakeChannel([]), bytesReceived: 5, ping(answered) { this.answered = answered; } };
    t.expectWord();
    eq(t.channel.answered, undefined, 'a device that has not said that it takes a beat is not asked');
    t.startLiveness(encodeAliveFrame());
    eq(t._liveness.quietMs, RELAY_QUIET_MS, 'a relayed link may be quiet for long');
    t.expectWord();
    t.channel.bytesReceived = 6;
    const now = Math.ceil(performance.now()); // with a fraction, now + 3000 - now can be just under 3000
    t._liveness.sample(new Map([['relay', 6]]), now);
    eq(t._liveness.quietMs, LIVENESS_QUIET_MS, 'not any more, nor because something else came');
    if (answers) t.channel.answered();
    eq(t._liveness.sample(new Map([['relay', 6]]), now + LIVENESS_QUIET_MS), answers, 'an answer in time, or the end');
    eq(t._liveness.quietMs, answers ? RELAY_QUIET_MS : LIVENESS_QUIET_MS, 'and only that gives it time again');
    t.destroy();
  }
}

function testOldFirefox() {
  const firefox = (version) => `Mozilla/5.0 (X11; Linux x86_64; rv:${version}.0) Gecko/20100101 Firefox/${version}.0`;
  eq(answersAtOnce(firefox(99)), false, 'an old Firefox sends a beat a second and no more (Stage 51)');
  eq(answersAtOnce(firefox(145)), false, 'and so does the last of the old ones');
  for (const browser of [
    firefox(146),
    'Mozilla/5.0 (Android 16; Mobile; rv:161.0) Gecko/161.0 Firefox/161.0',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/145.0 Mobile/15E148 Safari/605.1.15',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
    undefined,
  ]) eq(answersAtOnce(browser), true, `beats go in twos, and answer, in ${browser}`);
}

function testFrame() {
  const transport = new AtonashiTransport(null, []);
  const receiver = new AtonashiReceiver(transport);
  const reasons = [];
  let events = 0;
  receiver.onProtocolError = (reason) => reasons.push(reason);
  receiver.onSessionEvent = () => { events += 1; };
  receiver._handleFrame(encodeAliveFrame());
  eq(reasons.length, 0, 'a beat is taken');
  eq(events, 0, 'and is nothing to a transfer');
  const long = new Uint8Array(10);
  long[0] = MSG_ALIVE;
  receiver._handleFrame(long);
  eq(reasons.join(), 'alive frame has the wrong length', 'a beat of another length is refused');
  transport.destroy();
}

export async function runLivenessTest() {
  testQuiet();
  await testTransport();
  testOldFirefox();
  testFrame();
  console.log('PASS: liveness (a quiet link ends, a working one never does)');
}
