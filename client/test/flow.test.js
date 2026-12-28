/**
 * ATONASHI — What Is on Its Way Test (Stage 51)
 *
 * GOAL:
 * What a connection has on its way follows what it carries: enough to keep a long line full,
 * never so much that a router, or the browser itself, has to throw some of it away.
 *
 * COVERS (client/flow.js, on a pretend line with a pretend clock):
 * 1. A long line is filled, and little more than what is on the road waits in front of it. The
 *    longer the road, the more is added in each round trip.
 * 2. Between near devices no more than 384 KB is ever on its way, a clock that rounds included.
 * 3. Several transfers share it, by weight, and never exceed it together.
 * 4. A message goes although a file has taken all the room.
 * 5. A road that became longer is noticed. A single late answer, a page that is busy when it
 *    comes, a message that had a file's queue before it, or the queue in front of a slow line does
 *    not count as one. No burst follows.
 * 6. A second file fills an empty road in one round trip, without a burst, timers that fire late
 *    included. Until its first chunk is confirmed, frames that say nothing follow each, and only
 *    then.
 * 7. A page that is busy for a while slows nothing for longer than that, and what the line carries
 *    is remembered over a break and over messages.
 * 8. A transfer that is over leaves the room it had, and of a road that became another one nothing
 *    counts any more.
 * 9. Without a Flow a transfer keeps to its number of chunks, or to nothing at all.
 * 10. Through the relay it does the same, and follows the road only while a page is open beside it:
 *    from then on little waits in front of the line, which stays full, and nothing goes that says
 *    nothing.
 */

import { AtonashiSender, MSG_CHUNK } from '../sender.js';
import { MSG_ALIVE } from '../receiver.js';
import { AtonashiTransport } from '../transport.js';
import { Flow, Share } from '../flow.js';

const KB = 1024;
const MB = 1024 * KB;
const CHUNK = 64 * KB;
// 50 Mbit/s, and what may wait in front of it: what goes in 12 ms, and three chunks.
const FAR = { rate: 6250, trip: 80 };
const FAR_QUEUE = 12 * FAR.rate + 3 * CHUNK;
// The least 12 MB take there.
const FAR_IDEAL = (12 * MB) / FAR.rate + FAR.trip;
// 100 Mbit/s to the other side of the world.
const OCEAN = { rate: 12_500, trip: 200 };
const OCEAN_QUEUE = 12 * OCEAN.rate + 3 * CHUNK;
// 4 Mbit/s, as at the edge of a phone network. A chunk takes twice as long as the road.
const SLOW = { rate: 500, trip: 60 };
const SLOW_QUEUE = 12 * SLOW.rate + 2 * CHUNK;

function assert(ok, message) {
  if (!ok) throw new Error(`FAIL: ${message}`);
}

const settled = () => new Promise((resolve) => { setImmediate(resolve); });

/** Carries so many bytes a millisecond, one after the other, and answers a round trip later. */
class Line {
  constructor({ rate, trip, tick = 0, waver = [0] }) {
    this.rate = rate;
    this.trip = trip;
    // By how much the answers are late, in turns.
    this.waver = waver;
    this.answers = 0;
    this.now = 0;
    this.free = 0;
    this.events = [];
    // The most that ever waited in front of it, and that a transfer had on its way.
    this.queued = 0;
    this.most = 0;
    // The transfer that was cancelled.
    this.over = null;
    // For how many round trips a browser holds back a chunk on an empty road, unless frames that
    // say nothing follow it.
    this.careful = 0;
    // How late a timer fires in a tab behind others.
    this.late = 0;
    this.chunks = 0;
    this.flow = new Flow(
      () => (tick ? Math.floor(this.now / tick) * tick : this.now),
      (wake, ms) => { this.at(this.now + ms + this.late, wake); return 1; },
    );
  }

  at(time, happens) {
    let i = this.events.length;
    while (i > 0 && this.events[i - 1].time > time) i -= 1;
    this.events.splice(i, 0, { time, happens });
  }

  carry(bytes, answer) {
    this.free = Math.max(this.free, this.now) + bytes / this.rate;
    this.queued = Math.max(this.queued, (this.free - this.now) * this.rate);
    this.at(this.free + this.trip + this.waver[this.answers % this.waver.length], answer);
    this.answers += 1;
  }

  /** Lets time pass, until then or until nothing is on its way any more. */
  async run(until = Infinity) {
    await settled();
    while (this.events.length > 0 && this.events[0].time <= until) {
      const { time, happens } = this.events.shift();
      this.now = Math.max(this.now, time);
      happens();
      // eslint-disable-next-line no-await-in-loop
      await settled();
    }
    if (until !== Infinity) this.now = until;
  }

  /** Lets time pass until then, and then the page does nothing for so long. */
  async busy(from, ms) {
    await this.run(from);
    for (const event of this.events) event.time = Math.max(event.time, from + ms);
  }

  /** Sends as client/sender.js does. */
  send(bytes, options) {
    const share = new Share({ flow: this.flow, most: 48, ...options });
    share.begin();
    this.carry(9, () => share.confirm(0));
    (async () => {
      for (let sent = 0; sent * CHUNK < bytes; sent++) {
        const size = Math.min(CHUNK, bytes - sent * CHUNK);
        // eslint-disable-next-line no-await-in-loop
        while (!share.room(size)) await share.wait();
        if (share === this.over) return;
        const pushes = share.take(size);
        this.most = Math.max(this.most, share.bytes);
        if (this.chunks === 0 && pushes === 0) this.free = Math.max(this.free, this.now) + this.careful * this.trip;
        this.chunks += 1;
        this.carry(size, () => {
          this.chunks -= 1;
          share.confirm(sent + 1);
        });
      }
    })();
    return share;
  }
}

async function testLongLineIsFilled() {
  const line = new Line(FAR);
  const file = line.send(12 * MB);
  await line.run();
  assert(file.confirmedBytes === 12 * MB && file.bytes === 0, 'not all of it was confirmed');
  assert(line.now < 1.2 * FAR_IDEAL, `a long line was not filled (${Math.round(line.now)} ms, at best ${Math.round(FAR_IDEAL)})`);
  assert(line.queued <= FAR_QUEUE, `${Math.round(line.queued / KB)} KB waited in front of the line, more than ${Math.round(FAR_QUEUE / KB)}`);
}

async function testLongerRoadFillsFaster() {
  const line = new Line(OCEAN);
  line.send(100 * MB);
  let trips = 0;
  while (line.flow.window < OCEAN.rate * OCEAN.trip && trips < 100) {
    trips += 1;
    // eslint-disable-next-line no-await-in-loop
    await line.run(trips * OCEAN.trip);
  }
  assert(trips <= 21, `a very long line was full only after ${trips} round trips`);
  await line.run(100 * OCEAN.trip);
  assert(line.queued <= OCEAN_QUEUE, `${Math.round(line.queued / KB)} KB waited in front of a very long line, more than ${Math.round(OCEAN_QUEUE / KB)}`);
}

async function testNearLineHoldsLittle() {
  // 200 MB/s, half a millisecond away, and the same with clocks that tell whole and 100 ms.
  for (const tick of [0, 1, 100]) {
    const line = new Line({ rate: 200 * KB, trip: 0.5, tick });
    // eslint-disable-next-line no-await-in-loop
    line.send(64 * MB);
    // eslint-disable-next-line no-await-in-loop
    await line.run();
    assert(line.most <= 384 * KB, `${line.most / KB} KB were on their way between near devices (clock of ${tick} ms)`);
    assert(line.now < 1.1 * (64 * MB) / line.rate, `a near line was not filled (clock of ${tick} ms)`);
  }
}

async function testTransfersShareByWeight() {
  const line = new Line(FAR);
  const one = line.send(400 * MB);
  const other = line.send(400 * MB);
  const heavy = line.send(400 * MB, { weight: 2 });
  await line.run(20_000);
  assert(Math.abs(one.confirmedBytes / other.confirmedBytes - 1) < 0.1, 'two equal transfers were not treated alike');
  const ratio = heavy.confirmedBytes / one.confirmedBytes;
  assert(ratio > 1.6 && ratio < 2.4, `twice the weight brought ${ratio.toFixed(2)} times as much`);
}

// The whole sender this time: each looks for room and takes it before another one can.
async function testTogetherNoMoreThanTheWindow() {
  const flow = new Flow();
  const transport = new AtonashiTransport();
  const senders = [];
  let arrived = [];
  let window = 0;
  let most = 0;
  transport.onSend = (frame) => {
    if (frame[0] !== MSG_CHUNK) return;
    arrived.push(String(frame.subarray(1, 9)));
    window = Math.max(window, flow.window);
    most = Math.max(most, senders.reduce((sum, { sender }) => sum + sender.share.bytes, 0));
  };
  await transport.open();

  const done = [];
  for (let i = 0; i < 8; i++) {
    const sender = new AtonashiSender(transport, { flow, flowWindowChunks: 48 });
    let left = 30;
    done.push(sender.start(new ReadableStream({
      pull(controller) {
        if (left === 0) controller.close();
        else controller.enqueue(new Uint8Array(CHUNK - 13));
        left -= 1;
      },
    })));
    senders.push({ sender, id: String(sender.transferId), chunks: 0 });
  }
  // Every few milliseconds, all that has gone out is confirmed at once.
  const answers = setInterval(() => {
    const ids = arrived;
    arrived = [];
    for (const one of senders) {
      one.chunks += ids.filter((id) => id === one.id).length;
      one.sender.share.confirm(one.chunks);
    }
  }, 4);
  try {
    await Promise.all(done);
  } finally {
    clearInterval(answers);
    transport.destroy();
  }
  assert(most <= window, `eight transfers had ${Math.round(most / KB)} KB on their way where ${Math.round(window / KB)} was the most`);
}

async function testMessagePassesFile() {
  const line = new Line(FAR);
  line.send(100 * MB);
  await line.run(3000);
  assert(!new Share({ flow: line.flow, most: 48 }).room(CHUNK), 'there was still room beside a large file');
  const message = new Share({ flow: line.flow, most: 48, ahead: true });
  assert(message.room(CHUNK), 'a message had to wait for a file');
  message.take(CHUNK);
  assert(!message.room(CHUNK), 'the second chunk of a message did not wait its turn');
}

async function testLongerRoadIsNoticed() {
  // The other one is so short at first that by a clock of whole milliseconds it takes no time.
  for (const [road, longer] of [[FAR, 160], [{ rate: 4 * FAR.rate, trip: 0.4, tick: 1 }, 25]]) {
    const line = new Line(road);
    const file = line.send(2000 * MB);
    // eslint-disable-next-line no-await-in-loop
    await line.run(10_000);
    line.trip = longer;
    // eslint-disable-next-line no-await-in-loop
    await line.run(40_000);
    const before = file.confirmedBytes;
    // eslint-disable-next-line no-await-in-loop
    await line.run(50_000);
    const share = (file.confirmedBytes - before) / (10_000 * road.rate);
    assert(share > 0.9, `a road that took ${road.trip} ms and then ${longer} carried ${Math.round(100 * share)} % of what it could`);
  }
}

async function testLateAnswerIsNoRoad() {
  const line = new Line(FAR);
  line.send(12 * MB);
  await line.run();
  const usual = line.flow.window;
  const announced = (after) => {
    const share = new Share({ flow: line.flow, most: 48 });
    share.begin();
    line.now += after;
    share.confirm(0);
    return line.flow.window;
  };
  for (const late of [30, 60, 500]) {
    const window = announced(FAR.trip + late);
    assert(window === usual, `an announcement answered ${late} ms late raised what may be on its way from ${Math.round(usual / KB)} to ${Math.round(window / KB)} KB`);
  }
  line.now += 60_000;
  assert(announced(FAR.trip + 60) < usual, 'after a break a late answer said that the road is as it was');
  assert(announced(FAR.trip + 10) === usual, 'after a break an answer in time did not say that the road is as it was');
}

async function testNoBurstAfterwards() {
  // The road is measured again after 8 s of a transfer. A message goes at that very moment, or a
  // page is busy while the answers come: for long, for a moment, when the first says already that
  // the road is a little longer, and for a second each time.
  for (const [when, happens, waver = 0.04] of [
    ['after the road was measured', () => {}],
    ['after a message', (line) => line.send(CHUNK, { ahead: true })],
    ['after a page was busy', (line) => line.busy(102.5 * FAR.trip, 100)],
    ['after a page was busy for a moment', (line) => line.busy(103 * FAR.trip, 35)],
    ['after a page was busy at the second answer', (line) => { line.trip += 2; return line.busy(104.3 * FAR.trip, 100); }],
    ['after a page was busy at both', async (line) => { await line.busy(102.5 * FAR.trip, 1000); return line.busy(118.5 * FAR.trip, 1000); }, 0.1],
  ]) {
    const line = new Line(FAR);
    line.send(1000 * MB);
    // eslint-disable-next-line no-await-in-loop
    await line.run(100 * FAR.trip);
    const before = line.flow.window;
    // eslint-disable-next-line no-await-in-loop
    await line.run(101 * FAR.trip + 1);
    line.queued = 0;
    // eslint-disable-next-line no-await-in-loop
    await happens(line);
    // eslint-disable-next-line no-await-in-loop
    await line.run(12_000);
    assert(line.queued <= FAR_QUEUE, `${when} ${Math.round(line.queued / KB)} KB waited in front of the line, more than ${Math.round(FAR_QUEUE / KB)}`);
    assert(Math.abs(line.flow.window / before - 1) < waver, `${when} the same road counted as another: ${Math.round(line.flow.window / KB)} KB may be on their way, ${Math.round(before / KB)} before`);
  }
}

async function testQueueIsNoRoad() {
  // Answers that waver make the best speed seen a little too high.
  for (const waver of [[0], [0, 30, 60, 10, 50, 20, 40]]) {
    const line = new Line({ ...SLOW, waver });
    line.send(1000 * MB);
    // eslint-disable-next-line no-await-in-loop
    await line.run(60_000);
    assert(line.queued <= SLOW_QUEUE, `within a minute ${Math.round(line.queued / KB)} KB waited in front of a slow line, more than ${Math.round(SLOW_QUEUE / KB)} (${waver.length} kinds of answers)`);
  }
}

async function testSecondFileFillsTheRoad() {
  for (const [road, queue] of [[FAR, FAR_QUEUE], [OCEAN, OCEAN_QUEUE]]) {
    for (const [pause, late] of [[0, 0], [0, 8], [5000, 0], [5000, 1000]]) {
      const line = new Line(road);
      line.careful = 3;
      line.send(40 * MB);
      // eslint-disable-next-line no-await-in-loop
      await line.run();
      const from = line.now + pause;
      line.now = from;
      line.late = late;
      line.queued = 0;
      const file = line.send(40 * MB);
      // eslint-disable-next-line no-await-in-loop
      await line.run(from + 3 * road.trip);
      const share = file.confirmedBytes / (2 * road.trip * road.rate);
      // eslint-disable-next-line no-await-in-loop
      await line.run(from + 12 * road.trip);
      const full = file.bytes + CHUNK > line.flow.window;
      // eslint-disable-next-line no-await-in-loop
      await line.run();
      const when = `a second file ${pause ? 'after a break' : 'at once'}, ${road.trip} ms away, timers ${late} ms late`;
      assert(line.queued <= queue, `${when}: ${Math.round(line.queued / KB)} KB waited in front of the line, more than ${Math.round(queue / KB)}`);
      // Timers as late as in a tab behind others leave the filling to what is confirmed.
      assert(late > 100 || share > 0.85, `${when}: after three round trips ${Math.round(100 * share)} % of what two carry was there`);
      assert(late > 100 || full, `${when}: chunks still kept to a pace once the road was full`);
    }
  }
}

function testAnotherRoad() {
  let now = 0;
  const flow = new Flow(() => now);
  const file = (over = flow) => {
    const share = new Share({ flow: over, most: 48 });
    share.begin();
    now += 80;
    share.confirm(0);
    return share;
  };
  const one = file();
  one.take(CHUNK);
  now += 80;
  one.confirm(1);
  // It becomes another one while a second file fills it.
  const two = file();
  two.take(CHUNK);
  flow.forget();
  assert(two.take(8 * KB) === 0 && two.room(8 * KB), 'a road not known yet was filled as the one before');
  now += 80;
  two.confirm(2);
  flow.forget();
  file();
  const fresh = new Flow(() => now);
  file(fresh);
  assert(flow.window === fresh.window, `what the road before carried still counts: ${flow.window / KB} KB may be on their way, not ${fresh.window / KB}`);
}

function testFramesThatSayNothing() {
  let now = 0;
  const flow = new Flow(() => now);
  const file = (trip) => {
    const share = new Share({ flow, most: 48 });
    share.begin();
    now += trip;
    share.confirm(0);
    const pushes = [share.take(CHUNK), share.take(CHUNK)];
    for (let i = 1; i < 3; i++) {
      now += trip;
      share.confirm(i);
      pushes.push(share.take(CHUNK));
    }
    share.close();
    return pushes.join();
  };
  assert(file(80) === '0,0,0,0', 'a line of which nothing is known was pushed');
  assert(file(80) === '14,14,0,0', 'a chunk of 57 packets needs 14 frames behind it on an empty road, and none once a chunk is confirmed');
  // A busy page confirms late what arrived long ago: the road is empty all the same.
  const share = new Share({ flow, most: 48 });
  for (let i = 0; i < 3; i++) share.take(CHUNK);
  now += 1000;
  const pushes = [];
  for (let i = 1; i < 5; i++) {
    if (i === 4) now += 80;
    share.confirm(i);
    pushes.push(share.take(CHUNK));
  }
  assert(pushes.join() === '14,14,14,0', `after a page was busy ${pushes.join()} frames followed the chunks on an empty road`);
  share.close();
  flow.forget();
  file(10);
  assert(file(10) === '0,0,0,0', 'a near device was sent frames that say nothing');
  assert(new Share({ most: 48 }).take(CHUNK) === 0 && new Share().take(CHUNK) === 0, 'a device without a window was sent frames that say nothing');
}

async function testSenderPushes() {
  let now = 0;
  const flow = new Flow(() => now);
  const transport = new AtonashiTransport();
  const types = [];
  let sender = null;
  transport.onSend = (frame) => {
    types.push(frame[0]);
    if (frame[0] !== MSG_CHUNK) return;
    now += 80;
    sender.share.confirm(sender.share._confirmed + 1);
  };
  await transport.open();
  try {
    for (let file = 0; file < 2; file++) {
      sender = new AtonashiSender(transport, { flow, flowWindowChunks: 48 });
      let left = 1;
      // eslint-disable-next-line no-await-in-loop
      await sender.start(new ReadableStream({
        pull(controller) {
          if (left === 0) controller.close();
          else controller.enqueue(new Uint8Array(20 * KB));
          left -= 1;
        },
      }));
      sender.share.close();
    }
  } finally {
    transport.destroy();
  }
  const pushes = types.filter((type) => type === MSG_ALIVE).length;
  assert(pushes === 4 && types.lastIndexOf(MSG_CHUNK) + 1 === types.indexOf(MSG_ALIVE), `the second of two files of 18 packets was followed by ${pushes} frames that say nothing, not by 4`);
}

async function testMessagesSayNothingOfTheLine() {
  const line = new Line(FAR);
  const messages = async (count) => {
    for (let i = 0; i < count; i++) {
      line.send(200, { ahead: true });
      // eslint-disable-next-line no-await-in-loop
      await line.run();
    }
  };
  // The page has just been opened.
  await messages(1);
  const from = line.now;
  line.send(12 * MB);
  await line.run();
  assert(line.now - from < 1.2 * FAR_IDEAL, `a file after a message took ${Math.round(line.now - from)} ms, at best ${Math.round(FAR_IDEAL)}`);
  const before = line.flow.window;
  await messages(100);
  assert(line.flow.window > 0.9 * before, `after messages ${Math.round(line.flow.window / KB)} KB may be on their way, ${Math.round(before / KB)} before`);
}

function testSpeedIsRemembered() {
  let now = 0;
  const flow = new Flow(() => now);
  const carried = (bytes) => {
    const share = new Share({ flow, most: 48 });
    share.take(bytes);
    now += 200;
    share.confirm(1);
  };
  carried(2 * MB);
  const best = flow.window;
  for (let i = 0; i < 9; i++) carried(CHUNK);
  assert(flow.window === best, 'what a line carries was forgotten within ten round trips');
  now += 60_000;
  carried(CHUNK);
  assert(flow.window === best, 'a break made it forget what the line carries');
  for (let i = 0; i < 20; i++) carried(CHUNK);
  assert(flow.window < best / 2, 'what a line carried long ago still counts');
}

async function testBusyPageSlowsNothing() {
  // Half a second in which a page does nothing: early in the first file, and later in it.
  for (const at of [300, 1500]) {
    const line = new Line(FAR);
    line.send(12 * MB);
    // eslint-disable-next-line no-await-in-loop
    await line.busy(at, 500);
    // eslint-disable-next-line no-await-in-loop
    await line.run();
    const best = FAR_IDEAL + 500;
    assert(line.now < 1.2 * best, `a page busy for half a second after ${at} ms made a file take ${Math.round(line.now)} ms, at best ${Math.round(best)}`);
    assert(line.queued <= FAR_QUEUE, `after a page was busy ${Math.round(line.queued / KB)} KB waited in front of the line, more than ${Math.round(FAR_QUEUE / KB)}`);
  }
}

async function testRoomIsGivenBack() {
  const line = new Line(FAR);
  const first = line.send(100 * MB);
  await line.run(1000);
  const next = new Share({ flow: line.flow, most: 48 });
  assert(!next.room(CHUNK), 'there was still room beside a large file');
  let woken = false;
  next.wait().then(() => { woken = true; });
  const confirmed = first.confirmedBytes;
  line.over = first;
  first.close();
  await settled();
  assert(woken && next.room(CHUNK), 'a transfer that is over kept its room');
  // What it had on its way still arrives, and counts for nothing any more.
  first.confirm(1000);
  assert(first.confirmedBytes === confirmed && next.room(CHUNK), 'a transfer that is over was still counted');

  line.flow.forget();
  assert(line.flow.window === 128 * KB, 'on a road not known yet more than 128 KB could be on their way');
  next.take(2 * CHUNK);
  assert(!next.room(1), 'more could go than may be on its way');
}

async function testWithoutFlow() {
  const share = new Share({ most: 3 });
  for (let i = 0; i < 3; i++) {
    assert(share.room(CHUNK), `chunk ${i + 1} of 3 had to wait`);
    share.take(CHUNK);
  }
  assert(!share.room(1), 'a fourth chunk did not wait');
  let woken = false;
  share.wait().then(() => { woken = true; });
  share.confirm(0);
  await settled();
  assert(!woken, 'nothing was confirmed, and yet a chunk could go');
  share.confirm(2);
  await settled();
  assert(woken && share.room(CHUNK), 'two confirmed chunks left no room');
  assert(share.confirmedBytes === 2 * CHUNK && share.bytes === CHUNK, 'confirmed and pending bytes are not counted');

  const unlimited = new Share();
  for (let i = 0; i < 100; i++) unlimited.take(CHUNK);
  assert(unlimited.room(CHUNK) && unlimited.bytes === 0, 'a device that confirms nothing was waited for');
}

async function testPageBesideTheRelay() {
  // 16 Mbit/s, by way of the relay.
  const line = new Line({ rate: 2000, trip: 90 });
  const waits = () => (line.free - line.now) * line.rate;
  line.flow.through(true, false);
  const file = line.send(60 * MB);
  await line.run(3000);
  assert(file.bytes === 48 * CHUNK && waits() > 40 * CHUNK, `${file.bytes / CHUNK} chunks were on their way through the relay, not 48`);
  // The page is opened. What waits already goes first, then no more than on any other road.
  line.flow.through(true, true);
  await line.run(3000 + (48 * CHUNK) / line.rate);
  line.queued = 0;
  const [from, before] = [line.now, file.confirmedBytes];
  await line.run(from + 10_000);
  const queue = 12 * line.rate + 3 * CHUNK;
  assert(line.queued <= queue, `beside a page ${Math.round(line.queued / KB)} KB waited in front of the line, more than ${Math.round(queue / KB)}`);
  const share = (file.confirmedBytes - before) / (10_000 * line.rate);
  assert(share > 0.95, `beside a page a file took ${Math.round(100 * share)} % of what the line carries`);
  // It is closed: what waits for room hears of it at once, and not when something is confirmed.
  line.flow.through(true, false);
  await settled();
  assert(file.bytes === 48 * CHUNK, `once the page was closed ${file.bytes / CHUNK} chunks were on their way, not 48`);
  // Once more, and to the end.
  line.flow.through(true, true);
  await line.run();
  assert(file.confirmedBytes === 60 * MB && line.flow._out === 0, 'what went before the page was opened was counted twice, or not at all');
  // A chunk on an empty road, of which the speed is known: on a direct one frames would follow.
  const next = new Share({ flow: line.flow, most: 48 });
  assert(next.take(CHUNK) === 0, 'frames that say nothing went through the relay');
  next.close();
  line.flow.through(false, false);
  assert(new Share({ flow: line.flow, most: 48 }).take(CHUNK) === 14, 'and none went on the same road without it');
}

export async function runFlowTest() {
  console.log('--- STARTING WHAT IS ON ITS WAY TEST (STAGE 51) ---');

  await testLongLineIsFilled();
  await testLongerRoadFillsFaster();
  await testNearLineHoldsLittle();
  await testTransfersShareByWeight();
  await testTogetherNoMoreThanTheWindow();
  await testMessagePassesFile();
  await testLongerRoadIsNoticed();
  await testLateAnswerIsNoRoad();
  await testNoBurstAfterwards();
  await testQueueIsNoRoad();
  await testSecondFileFillsTheRoad();
  testAnotherRoad();
  testFramesThatSayNothing();
  await testSenderPushes();
  await testBusyPageSlowsNothing();
  await testMessagesSayNothingOfTheLine();
  testSpeedIsRemembered();
  await testRoomIsGivenBack();
  await testWithoutFlow();
  await testPageBesideTheRelay();

  console.log('--- WHAT IS ON ITS WAY TEST (STAGE 51) PASSED ---');
}
