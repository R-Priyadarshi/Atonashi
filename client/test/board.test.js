/**
 * ATONASHI — The shared page (Stage 52, client/board.js, client/board-session.js, crypto.js)
 *
 * 1. However the same changes arrive, and however often, every device ends with the same page:
 *    a room of four drawing, writing, erasing, undoing and pointing at random over connections of
 *    every speed, some of which break and come back.
 * 2. Nothing goes to a device that has not opened the page, and what was taken off is not sent.
 * 3. Two who open a page at once end on one; a page that others have seen is not carried along.
 * 4. Several who change one text at once end with one, and a writer who leaves does not hold it.
 * 5. Undo takes back what was done here and nothing else.
 * 6. Nothing another device says can break the page or fill the memory.
 * 7. A picture goes only so far ahead of what the other device has, a line drawn meanwhile does not
 *    wait behind it, and one that is not needed there stops.
 * 8. A message opens as it was, on the connection and in the direction it was sealed for, and its
 *    length says nothing about the words in it.
 */

import { Board, LINE_POINTS, TEXT_MOST, jpegSize, randomName, steps, toWire } from '../board.js';
import { BoardSession } from '../board-session.js';
import {
  createLinkNonce, deriveLinkSecret, deriveBoardKey, deriveFingerprintKey, openBoardMessage, sealBoardMessage,
} from '../crypto.js';

function assert(condition, message) {
  if (!condition) throw new Error(`the shared page: ${message}`);
}

// The same numbers each time, so that what fails once fails again.
function dice(seed) {
  let state = seed >>> 0;
  return (sides) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return Math.floor((((state ^ (state >>> 12)) >>> 0) / 2 ** 32) * sides);
  };
}

class Clock {
  constructor() {
    this.now = 0;
    this.jobs = [];
    this.count = 0;
    this.setTimeout = (run, ms) => {
      this.count += 1;
      this.jobs.push({ id: this.count, at: this.now + ms, run });
      return this.count;
    };
    this.clearTimeout = (id) => { this.jobs = this.jobs.filter((job) => job.id !== id); };
  }

  next() {
    if (!this.jobs.length) return false;
    let first = 0;
    this.jobs.forEach((job, i) => { if (job.at < this.jobs[first].at || (job.at === this.jobs[first].at && job.id < this.jobs[first].id)) first = i; });
    const [job] = this.jobs.splice(first, 1);
    this.now = Math.max(this.now, job.at);
    job.run();
    return true;
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** A room: the first device made it, and each of the others is connected to that one. */
class Room {
  constructor(guests, roll = dice(1)) {
    this.clock = new Clock();
    this.roll = roll;
    this.sent = [];
    this.devices = [];
    for (let i = 0; i <= guests; i += 1) this.devices.push(this.device(i));
    this.ends = [];
    for (let i = 1; i <= guests; i += 1) {
      const near = { of: 0, to: i, up: true, slow: 1 + roll(60) };
      const far = { of: i, to: 0, up: true, slow: 1 + roll(60) };
      Object.assign(near, { far, clear: 0, turn: 0 });
      Object.assign(far, { far: near, clear: 0, turn: 0 });
      this.devices[0].links.push(near);
      this.devices[i].links.push(far);
      this.ends.push([near, far]);
    }
  }

  device(i) {
    const device = { i, links: [], painted: [], questions: new Map(), over: [] };
    const send = (l, bytes) => {
      const piece = bytes[0] === 1;
      assert(piece ? bytes.length <= 16_000 + 5 : bytes.length % 256 === 0 && bytes.length <= 12_288, `a message of ${bytes.length} bytes`);
      if (!l.up) return;
      this.sent.push({ from: l.of, to: l.to, bytes: bytes.length, message: piece ? 'piece' : JSON.parse(decoder.decode(bytes)) });
      const { turn } = l;
      // One after the other, as they were said.
      l.clear = Math.max(l.clear, this.clock.now + l.slow + this.roll(20));
      this.clock.setTimeout(() => {
        if (l.up && l.turn === turn) this.devices[l.to].session.take(l.far, bytes);
      }, l.clear - this.clock.now);
    };
    device.session = new BoardSession({
      send,
      room: () => Promise.resolve(),
      maker: () => i === 0,
      token: (l) => l.token || `device ${l.to}`,
      relayed: (l) => l.slow > 40,
      asked: (l, ask) => { if (ask) device.questions.set(l, ask); else device.questions.delete(l); },
      opened: () => {},
      ended: (l, why) => device.over.push([l.to, why]),
      paint: (change) => device.painted.push(change),
      render: () => {},
    }, this.clock);
    return device;
  }

  /** The person at a device answers the question it shows. */
  answer(device, yes) {
    const [l] = device.questions.keys();
    device.questions.delete(l);
    device.session.answer(l, yes);
  }

  down([near, far]) {
    for (const l of [near, far]) {
      l.up = false;
      l.turn += 1;
      l.clear = 0;
    }
    this.devices[near.of].session.linkGone(near);
    this.devices[far.of].session.linkGone(far);
  }

  up([near, far]) {
    near.up = true;
    far.up = true;
    // The two notice it one after the other, and each may be the first.
    const both = [[near.of, near], [far.of, far]];
    if (this.roll(2)) both.reverse();
    this.devices[both[0][0]].session.linkReady(both[0][1]);
    this.clock.setTimeout(() => { if (near.up) this.devices[both[1][0]].session.linkReady(both[1][1]); }, this.roll(80));
  }

  // Until nobody has anything more to say. What waits for a message to leave goes on after it.
  async settle() {
    for (let left = 200_000; left > 0; left -= 1) {
      if (this.clock.next()) await null;
      else await new Promise(setImmediate);
      if (!this.clock.jobs.length) {
        await new Promise(setImmediate);
        if (!this.clock.jobs.length) return;
      }
    }
    throw new Error('the shared page: the devices never stop talking');
  }

  /** The first device opens a page and all the others open it too. */
  async all(tall = false) {
    const [maker, ...guests] = this.devices;
    maker.session.open(tall);
    for (const l of maker.links) maker.session.ask(l);
    await this.settle();
    for (const guest of guests) this.answer(guest, true);
    await this.settle();
  }
}

// All that a page holds, as one text: two pages that read alike look alike.
function read(board) {
  const items = [...board.items.values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
  const { picture } = board;
  return JSON.stringify([board.id, board.width, items.map(({ o, ...rest }) => Object.entries(rest).sort()), [...board.off].sort(),
    picture && [picture.id, picture.at, picture.width, picture.height, picture.bytes ? [...picture.bytes].join() : '']]);
}

// The first thing that is not alike on two pages, for whoever has to find out why.
function difference(one, other) {
  for (const id of new Set([...one.items.keys(), ...other.items.keys(), ...one.off.keys(), ...other.off.keys()])) {
    const [a, b] = [one, other].map((board) => JSON.stringify(board.items.get(id) || { off: board.off.get(id) }));
    if (a !== b) return `${id}\n${a.slice(0, 400)}\n${b.slice(0, 400)}`;
  }
  return `pictures ${[one, other].map(({ picture }) => picture && `${picture.id} at ${picture.at}`).join(' and ')}`;
}

// The smallest JPEG that says how large it is.
function jpeg(width, height, filler = 40) {
  const bytes = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255];
  while (bytes.length < filler) bytes.push(bytes.length % 200);
  return new Uint8Array(bytes);
}

/* ---------- 1. Everybody ends with the same page ---------- */

function atRandom(room, device, roll) {
  const { session } = device;
  const { board } = session;
  if (!board) return;
  const place = () => [roll(board.width + 400) - 200, roll(board.height + 400) - 200];
  const ids = [...board.items.keys()];
  const what = roll(20);
  if (what < 7) {
    let line = session.draw(roll(5), ...place());
    const wait = () => 5 + roll(40);
    let left = 1 + roll(12);
    const go = () => {
      if (session.board !== board || !line) return;
      if (left === 0) { session.drawn(); return; }
      left -= 1;
      line = session.drawOn(line, Array.from({ length: 2 + 2 * roll(6) }, () => roll(6000)));
      room.clock.setTimeout(go, wait());
    };
    room.clock.setTimeout(go, wait());
  } else if (what < 11) {
    const texts = [...board.items.values()].filter((item) => item.s !== undefined && !session.busy(item));
    const old = texts.length && roll(2) ? texts[roll(texts.length)] : null;
    const item = old || session.write(roll(5), ...place());
    const was = old && { s: item.s, x: item.x, y: item.y, i: item.i };
    if (old) session.change(item, { o: 1 });
    let left = 1 + roll(5);
    const go = () => {
      if (session.board !== board) return;
      if (left === 0) { session.written(item, was); return; }
      left -= 1;
      session.change(item, roll(6) ? { s: `${item.s}${'नमस्ते hello '[roll(13)]}` } : { s: '' });
      room.clock.setTimeout(go, 5 + roll(60));
    };
    go();
  } else if (what < 14) {
    session.rub(ids.filter(() => roll(8) === 0));
    if (roll(2)) session.rub(ids.filter(() => roll(8) === 0));
    session.rubbedOut();
  } else if (what < 17) {
    session.undo();
  } else if (what === 17) {
    if (roll(4) === 0) session.clear();
  } else if (what === 18) {
    session.setPicture(roll(4) ? jpeg(1 + roll(900), 1 + roll(900), 40 + roll(60_000)) : null);
  } else {
    session.point(roll(5), roll(3) ? { x: roll(8000), y: roll(6000) } : null);
  }
}

async function sameForAll(seeds) {
  let things = 0;
  let breaks = 0;
  for (const seed of seeds) {
    const roll = dice(seed);
    const room = new Room(3, roll);
    await room.all(seed % 2 === 0);
    for (let turn = 0; turn < 90; turn += 1) {
      atRandom(room, room.devices[roll(4)], roll);
      const ends = room.ends[roll(3)];
      if (roll(12) === 0 && ends[0].up) {
        room.down(ends);
        breaks += 1;
        room.clock.setTimeout(() => room.up(ends), roll(400));
      }
      for (let k = roll(12); k > 0; k -= 1) {
        room.clock.next();
        await null;
      }
    }
    await room.settle();
    const pages = room.devices.map(({ session }) => read(session.board));
    things += room.devices[0].session.board.items.size;
    pages.forEach((page, i) => assert(page === pages[0], `with seed ${seed}, device ${i} has another page than the one that made the room: ${page === pages[0] ? '' : difference(room.devices[i].session.board, room.devices[0].session.board)}`));
    for (const { session } of room.devices) {
      assert(session.others === 3, `with seed ${seed}, a device sees ${session.others} others`);
      const counted = [...session.board.items.values()].reduce((sum, item) => sum + (item.p ? item.p.length / 2 : 0), 0);
      assert(session.board.points === counted, `with seed ${seed}, ${session.board.points} places were counted, and there are ${counted}`);
      assert([...session.board.items.values()].every((item) => !session.busy(item)), 'a text nobody writes is still held');
    }
  }
  assert(things > seeds.length * 5 && breaks > seeds.length, `the pages were nearly empty: ${things} things, ${breaks} breaks`);
}

/* ---------- 2. Nothing before it is opened ---------- */

async function nothingBefore() {
  const room = new Room(2);
  const [maker, one, two] = room.devices;
  maker.session.open(false);
  maker.session.draw(0, 100, 100);
  maker.session.drawn();
  const erased = maker.session.draw(1, 4242, 200);
  maker.session.drawn();
  maker.session.rub([erased.id]);
  maker.session.setPicture(jpeg(10, 10));
  for (const l of maker.links) maker.session.ask(l);
  await room.settle();
  assert(room.sent.length === 2 && room.sent.every(({ message }) => message.t === 'ask'), `before anybody opened it: ${JSON.stringify(room.sent)}`);
  assert(one.questions.size === 1 && !one.session.board, 'the page opened by itself');
  // Something said without having opened it is not taken, and does not reach the other.
  one.session._say(one.links[0], { t: 'put', items: [{ id: 'aaaaaaaa.1', at: 1, n: 0, i: 0, p: [1, 1] }] });
  await room.settle();
  assert(maker.session.board.items.size === 1, 'something came from a device that has not opened the page');
  room.sent.length = 0;
  room.answer(one, true);
  room.answer(two, false);
  await room.settle();
  assert(!room.sent.some(({ to }) => to === 2), 'a device that said no was told something');
  assert(!JSON.stringify(room.sent).includes('4242'), 'what was taken off before was sent to a device that came later');
  assert(read(one.session.board) === read(maker.session.board), 'the page did not arrive');
  assert(maker.over.join() === '2,no' && !maker.session.with('asked').length, `no was not heard: ${maker.over}`);
  // What comes later is told how many see it, and the one there hears of it first.
  room.sent.length = 0;
  maker.session.ask(maker.links[1]);
  await room.settle();
  assert(two.questions.get(two.links[0]).others === 1, 'the question does not say that another device sees it');
  room.answer(two, true);
  await room.settle();
  assert(one.session.others === 2 && two.session.others === 2 && maker.session.others === 2, 'the count of who sees it is wrong');
  const heard = room.sent.findIndex(({ to, message }) => to === 1 && message.t === 'who' && message.others === 1);
  const got = room.sent.findIndex(({ to, message }) => to === 2 && message.t === 'put');
  assert(heard >= 0 && got > heard, 'something reached the new device before the other heard of it');
  // One goes: the others are told, and nothing more goes to it.
  one.session.close();
  await room.settle();
  assert(!one.session.board && two.session.others === 1 && maker.over.at(-1).join() === '1,left', 'one closed the page');
  room.sent.length = 0;
  maker.session.draw(2, 5, 5);
  maker.session.drawn();
  await room.settle();
  assert(room.sent.length > 0 && room.sent.every(({ to }) => to === 2), 'a device that closed the page was told more');
}

/* ---------- 3. Two pages at once ---------- */

async function twoPages() {
  // Both press at once. Each has drawn a line already: both are on the one page they end with.
  for (const [seed, tall] of [[1, true], [2, false], [3, true], [4, false]]) {
    const room = new Room(1, dice(seed));
    const [maker, guest] = room.devices;
    maker.session.open(false);
    maker.session.draw(0, 7900, 100);
    maker.session.ask(maker.links[0]);
    guest.session.open(tall);
    guest.session.draw(1, 100, tall ? 7900 : 5900);
    guest.session.ask(guest.links[0]);
    const { id } = maker.session.board;
    await room.settle();
    assert(maker.questions.size + guest.questions.size === 0, 'both opened a page, and one is still asked');
    assert(guest.session.board.id === id && read(guest.session.board) === read(maker.session.board), 'two who opened a page at once have two');
    const { board } = guest.session;
    assert(board.items.size === 2 && [...board.items.values()].every(({ p }) => p[0] <= board.width && p[1] <= board.height), 'a line was lost, or lies beside the page');
  }
  // The other device was not ready yet for the question of the one that made the room, and asks itself.
  const room5 = new Room(1);
  const [asker, late] = room5.devices;
  asker.session.open(false);
  room5.ends[0][0].up = false;
  asker.session.ask(asker.links[0]);
  await room5.settle();
  room5.ends[0][0].up = true;
  late.session.open(false);
  late.session.ask(late.links[0]);
  await room5.settle();
  assert(asker.session.others === 1 && late.session.others === 1 && late.session.board.id === asker.session.board.id, 'a question that was lost leaves two devices waiting for each other');
  // A page left over from before stays between those who saw it.
  const room = new Room(2);
  await room.all();
  const [maker, one, two] = room.devices;
  maker.session.draw(0, 1234, 100);
  maker.session.drawn();
  await room.settle();
  maker.session.close();
  await room.settle();
  assert(one.session.board && one.session.others === 0, 'the page closed with the one that made it');
  maker.session.open(false);
  maker.session.ask(maker.links[0]);
  await room.settle();
  assert(one.questions.size === 1 && one.session.board.items.size === 1, 'a page still open was replaced without asking');
  room.answer(one, true);
  await room.settle();
  assert(maker.session.board.empty && one.session.board.id === maker.session.board.id, 'an older page went along to a new one');
  // A page closed here is not opened again by a device that did not hear of it.
  const room2 = new Room(1);
  await room2.all();
  room2.down(room2.ends[0]);
  room2.devices[1].session.close();
  room2.up(room2.ends[0]);
  await room2.settle();
  assert(room2.devices[1].questions.size === 0 && !room2.devices[1].session.board, 'a closed page came back');
  assert(room2.devices[0].session.others === 0 && room2.devices[0].session.peers.size === 0, 'a device that closed the page is still counted');
  // Its owner may think better of it: asked anew it is a question like any other, and once open
  // again it goes on after a lost connection.
  room2.devices[0].session.ask(room2.devices[0].links[0]);
  await room2.settle();
  assert(room2.devices[1].questions.size === 1, 'a device that closed the page can never be asked to it again');
  room2.answer(room2.devices[1], true);
  await room2.settle();
  room2.down(room2.ends[0]);
  room2.devices[1].session.draw(2, 300, 300);
  room2.up(room2.ends[0]);
  await room2.settle();
  assert(room2.devices[0].session.others === 1 && read(room2.devices[0].session.board) === read(room2.devices[1].session.board), 'a page opened again did not go on after a lost connection');
  // Another device on the same connection gets nothing of it.
  const room3 = new Room(1);
  await room3.all();
  room3.down(room3.ends[0]);
  room3.ends[0][0].token = 'somebody else';
  room3.sent.length = 0;
  room3.devices[0].session.linkReady(room3.ends[0][0]);
  await room3.settle();
  assert(room3.sent.length === 0 && room3.devices[0].session.peers.size === 0, 'another device was asked onto the page');
  // A guest asks while others have a page open: it is brought there, once it knows of them.
  const room4 = new Room(2);
  const [host, first, second] = room4.devices;
  host.session.open(false);
  host.session.ask(host.links[0]);
  await room4.settle();
  room4.answer(first, true);
  await room4.settle();
  second.session.open(true);
  second.session.draw(3, 50, 7000);
  second.session.ask(second.links[0]);
  await room4.settle();
  room4.answer(host, true);
  await room4.settle();
  assert(second.questions.get(second.links[0])?.others === 1 && !host.session.board.items.size, 'the second device was not asked again, now that another sees it');
  // It would rather not: neither waits for the other, and its own page is still there to ask to.
  room4.answer(second, false);
  await room4.settle();
  assert(!second.session.peers.size && second.session.board.items.size === 1 && !host.session.peers.has(host.links[1]), 'after a refusal a device still waits');
  second.session.ask(second.links[0]);
  await room4.settle();
  room4.answer(host, true);
  // Who sees the page changes while it makes up its mind.
  room4.devices[0].session.close();
  await room4.settle();
  assert(!second.questions.size && first.session.board && !first.session.others, 'a question to a page that is closed still stands');
  host.session.open(false);
  for (const l of host.links) host.session.ask(l);
  await room4.settle();
  assert(second.questions.get(second.links[0])?.others === 0, 'a question tells of somebody who does not see the page');
  room4.answer(first, true);
  await room4.settle();
  assert(second.questions.get(second.links[0])?.others === 1, 'a question that waits does not hear who sees the page by now');
  room4.answer(second, true);
  await room4.settle();
  const pages = room4.devices.map(({ session }) => read(session.board));
  assert(pages[1] === pages[0] && pages[2] === pages[0] && host.session.board.items.size === 1, 'three devices, and not one page');
}

/* ---------- 4. Two hands on one text ---------- */

async function sameText() {
  const room = new Room(2);
  await room.all();
  const [maker, one, two] = room.devices.map(({ session }) => session);
  const text = maker.write(0, 100, 100);
  maker.change(text, { s: 'At noon' });
  maker.written(text, null);
  await room.settle();
  const copy = (session) => session.board.items.get(text.id);
  const same = async (what) => {
    await room.settle();
    const pages = room.devices.map(({ session }) => read(session.board));
    assert(pages[1] === pages[0] && pages[2] === pages[0], `${what}: ${[maker, one, two].map((session) => JSON.stringify(copy(session)?.s))}`);
  };
  // All three change it at the same moment: one holds, the same on each.
  for (const [i, session] of [maker, one, two].entries()) session.change(copy(session), { s: `At ${i}` });
  await same('three changes at once');
  // One empties it while another rubs it out, and both think better of it.
  const mine = copy(one);
  const was = { s: mine.s, x: mine.x, y: mine.y, i: mine.i };
  one.change(mine, { o: 1 });
  one.change(mine, { s: '' });
  await same('being emptied');
  one.written(mine, was);
  two.rub([text.id]);
  await same('emptied, and rubbed out');
  assert(!copy(maker), 'it is still there');
  one.undo();
  two.undo();
  await same('both undone');
  assert(copy(maker).s === was.s, `it came back as ${JSON.stringify(copy(maker).s)}`);
  // The writer leaves in the middle of a word: nobody else is kept from it.
  one.change(copy(one), { o: 1 });
  await room.settle();
  assert(maker.busy(copy(maker)) && two.busy(copy(two)), 'a text another device is writing is not held');
  one.close();
  await room.settle();
  assert(copy(two).o === 0 && !maker.busy(copy(maker)) && !two.busy(copy(two)), 'a text is held by a device that left');
  assert(two.change(copy(two), { s: 'At one' }), 'it cannot be changed');
  await room.settle();
  assert(copy(maker).s === 'At one', 'the change did not arrive');
}

/* ---------- 5. Undo ---------- */

async function undo() {
  const room = new Room(1);
  await room.all();
  const [me, you] = room.devices.map(({ session }) => session);
  const same = async (what) => {
    await room.settle();
    assert(read(me.board) === read(you.board), `${what}: the two pages differ`);
  };
  const mine = me.draw(0, 10, 10);
  me.drawOn(mine, [20, 20, 30, 30]);
  me.drawn();
  const yours = you.draw(1, 500, 500);
  you.drawn();
  await same('two lines');
  assert(me.board.linesNear(0, 25, 40, 25, 60).join() === mine.id && !me.board.linesNear(300, 0, 300, 90, 60).length, 'the line under a place');
  me.rub([mine.id]);
  me.rub([yours.id]);
  me.rubbedOut();
  await same('one gesture of the eraser');
  assert(me.board.empty && you.board.off.size === 2, 'two lines rubbed out');
  me.undo();
  await same('the eraser undone');
  assert(me.board.items.get(yours.id).p.join() === '500,500' && you.board.items.get(mine.id).p.join() === '10,10,20,20,30,30', 'the lines came back otherwise');
  me.undo();
  await same('my line undone');
  assert(!me.board.items.has(mine.id) && me.board.items.has(yours.id), 'undo took off another line than mine');
  me.undo();
  await same('nothing left to undo');
  assert(me.board.items.has(yours.id), 'undo went on to what another device did');
  // A text: new, then changed, then emptied.
  const text = me.write(2, 100, 100);
  me.change(text, { s: 'Turn left at the well' });
  me.written(text, null);
  await same('a text');
  const was = { s: text.s, x: text.x, y: text.y, i: text.i };
  me.change(text, { o: 1 });
  me.change(text, { s: 'Turn right' });
  await same('a text being written');
  assert(you.busy(you.board.items.get(text.id)) && !me.busy(text), 'who writes a text');
  me.written(text, was);
  await same('a changed text');
  me.undo();
  await same('its change undone');
  assert(you.board.items.get(text.id).s === 'Turn left at the well', `undone to ${you.board.items.get(text.id).s}`);
  me.change(text, { o: 1 });
  me.change(text, { s: ' ' });
  me.written(text, was);
  await same('emptied');
  assert(!you.board.items.has(text.id), 'an empty text stayed');
  me.undo();
  await same('emptied, and undone');
  assert(you.board.items.get(text.id).s === 'Turn left at the well', 'an emptied text did not come back');
  // Clear takes all, the picture too, and one undo brings all of it back.
  me.setPicture(jpeg(64, 48, 40_000));
  await same('a picture');
  assert(you.board.picture.bytes.length === 40_000 && you.board.picture.width === 64, 'the picture did not arrive whole');
  const before = you.board.items.size;
  you.clear();
  await same('cleared');
  assert(me.board.empty, 'something was left on a cleared page');
  you.undo();
  await same('cleared, and undone');
  assert(me.board.items.size === before && me.board.picture.bytes.length === 40_000, 'clearing was not undone whole');
  // A picture another device has replaced since is not taken away by an undo here.
  me.setPicture(jpeg(5, 5));
  await same('another picture');
  you.setPicture(jpeg(6, 6));
  await same('and another');
  me.undo();
  await same('mine undone, which is no longer there');
  assert(me.board.picture.width === 6, 'undo took away the picture of the other device');
  // A long line goes on as another, and is one to undo.
  const count = me.board.items.size;
  let line = me.draw(0, 0, 0);
  const long = [];
  for (let k = 1; k <= LINE_POINTS * 2.5; k += 1) long.push(k % 8000, (k * 7) % 6000);
  line = me.drawOn(line, long);
  me.drawn();
  await same('a long line');
  assert(line && me.board.items.size === count + 3, `a long line became ${me.board.items.size - count}`);
  me.undo();
  await same('a long line undone');
  assert(me.board.items.size === count, 'a part of a long line stayed');
}

// Words that another device has changed since are not taken back, nor any it is changing.
async function undoOfChangedWords() {
  const room = new Room(1);
  await room.all();
  const [me, you] = room.devices.map(({ session }) => session);
  const copy = (session, { id }) => session.board.items.get(id);
  const settled = async (text, want, what) => {
    await room.settle();
    assert(read(me.board) === read(you.board) && copy(you, text)?.s === want, `${what}: ${JSON.stringify([me, you].map((session) => copy(session, text)?.s))}`);
  };
  // `edit`: opens them, types and is done, as the page on the screen does it.
  const edit = (session, text, s) => {
    const item = copy(session, text);
    const was = { s: item.s, x: item.x, y: item.y, i: item.i };
    session.change(item, { o: 1 });
    if (s !== was.s) session.change(item, { s });
    session.written(item, was);
  };
  const first = me.draw(0, 10, 10);
  me.drawn();
  const text = me.write(0, 100, 100);
  me.change(text, { s: 'Milk' });
  me.written(text, null);
  await settled(text, 'Milk', 'a text');
  edit(me, text, 'Milk, bread');
  await settled(text, 'Milk, bread', 'changed here');
  edit(you, text, 'Milk, bread, eggs');
  await settled(text, 'Milk, bread, eggs', 'changed there');
  // Neither the change nor the text: what was done before them goes.
  me.undo();
  await settled(text, 'Milk, bread, eggs', 'undone here');
  assert(!me.board.items.has(first.id), 'undo stopped at words it may not take back');
  you.undo();
  await settled(text, 'Milk, bread', 'undone there');
  // Opened there and left as it was, it is still what was written here; while it is open it is not.
  edit(me, text, 'Milk, tea');
  await settled(text, 'Milk, tea', 'changed here again');
  edit(you, text, 'Milk, tea');
  await settled(text, 'Milk, tea', 'looked at there');
  me.undo();
  await settled(text, 'Milk, bread', 'undone after a look');
  for (const [what, there] of [['while it is written on', { o: 1 }], ['once it was moved down', { y: 1800 }], ['once it was moved aside', { x: 900 }]]) {
    const next = me.write(0, 100, 900);
    me.change(next, { s: 'Soap' });
    me.written(next, null);
    await settled(next, 'Soap', 'one more');
    you.change(copy(you, next), there);
    await room.settle();
    me.undo();
    await settled(next, 'Soap', `undone ${what} there`);
  }
}

// What was done on a wide page can be taken back once it has become a tall one.
async function undoOnAnotherShape() {
  const room = new Room(1);
  const [maker, guest] = room.devices;
  const me = guest.session;
  me.open(false);
  const line = me.draw(0, 7900, 10);
  me.drawOn(line, [7000, 5900]);
  me.drawn();
  const text = me.write(0, 7500, 100);
  me.change(text, { s: 'Exit' });
  me.written(text, null);
  const was = { s: text.s, x: text.x, y: text.y, i: text.i };
  me.change(text, { x: 100, o: 1 });
  me.written(text, was);
  me.rub([line.id]);
  me.rubbedOut();
  maker.session.open(true);
  maker.session.ask(maker.links[0]);
  await room.settle();
  room.answer(guest, true);
  await room.settle();
  assert(me.board.tall && me.board.id === maker.session.board.id, 'the page did not become the other one');
  for (const what of ['the eraser', 'a move']) {
    me.undo();
    await room.settle();
    assert(read(me.board) === read(maker.session.board), `${what} undone on another shape: the two pages differ`);
  }
  assert(me.board.items.get(line.id)?.p.join() === '6000,10,6000,5900' && me.board.items.get(text.id).x === 6000, 'what lay beyond the edge does not lie on it');
}

/* ---------- 6. Nothing it is told can break it ---------- */

async function hostile() {
  const room = new Room(1);
  await room.all();
  const [me, you] = room.devices.map(({ session }) => session);
  const line = me.draw(0, 10, 10);
  me.drawn();
  const text = me.write(0, 10, 10);
  me.change(text, { s: 'mine' });
  me.written(text, null);
  await room.settle();
  const before = read(me.board);
  const good = { id: 'aaaaaaaa.1', at: 5, n: 0, i: 0 };
  const w = 'aaaaaaaa';
  const lots = Array.from({ length: LINE_POINTS * 2 + 2 }, () => 0);
  for (const message of [
    null, 7, 'put', [], {}, { t: 'put' }, { t: 'put', items: {} }, { t: 'put', items: [null, 1, 'x', []] },
    ...[{ p: [] }, { p: [1] }, { p: 'x' }, { p: [1.5, 2] }, { p: [1, null] }, { p: [-1, 0] }, { p: [8001, 0] }, { p: [10, 10, 7999, 0] }, { p: lots }, { p: [0, 1e300] },
      { p: [1, 1], id: '__proto__' }, { p: [1, 1], id: 'aaaaaaaa.' }, { p: [1, 1], at: 0 }, { p: [1, 1], at: 2 ** 50 }, { p: [1, 1], n: 1 }, { p: [1, 1], n: -2 }, { p: [1, 1], i: 9 },
      { v: 1, w, x: 1, y: 1, s: 'x'.repeat(TEXT_MOST + 1), o: 0 }, { v: 1, w, x: 1, y: 1, s: 5, o: 0 }, { v: 1, w: 'x', x: 1, y: 1, s: '', o: 0 }, { v: 1, w, x: 1, y: 6001, s: '', o: 0 }, { v: 1, w, x: 1, y: 1, s: '', o: 2 },
    ].map((bad) => ({ t: 'put', items: [{ ...good, ...bad }] })),
    { t: 'grow' }, { t: 'grow', id: line.id, n: 0, k: 0, p: [1, 1] }, { t: 'grow', id: line.id, n: 0, k: 2, p: [1, 1] }, { t: 'grow', id: line.id, n: 2, k: 1, p: [1, 1] }, { t: 'grow', id: line.id, n: 0, k: 1, p: [9000, 0] },
    { t: 'grow', id: text.id, n: 0, k: 1, p: [1, 1] }, { t: 'grow', id: line.id, n: 0, k: 1, p: lots },
    { t: 'gone' }, { t: 'gone', ids: [line.id] }, { t: 'gone', ids: [[line.id, 2]] }, { t: 'gone', ids: [['x', 1]] }, { t: 'gone', ids: [[line.id, 1.5]] }, { t: 'gone', ids: [[line.id]] },
    { t: 'picture' }, { t: 'picture', id: 'aaaaaaaa.2', at: 9, size: -1 }, { t: 'picture', id: 'aaaaaaaa.2', at: 9, size: 2 ** 31 }, { t: 'picture', id: 'aaaaaaaa.2', at: 9, size: 1.5 },
    { t: 'who', others: 1 }, { t: 'who', others: -1 }, { t: 'who' }, { t: 'left', page: 'x' }, { t: 'in' }, { t: 'no' }, { t: 'ask' }, { t: 'ask', page: 5 }, { t: 'nonsense' },
  ]) me.take(room.devices[0].links[0], encoder.encode(JSON.stringify(message)));
  for (const bytes of [[], [1], [1, 0, 0, 0, 0, 9], [123], [255, 254]]) me.take(room.devices[0].links[0], Uint8Array.from(bytes));
  await room.settle();
  assert(read(me.board) === before && me.others === 1 && read(you.board) === before, 'a message that says nothing changed the page');
  assert({}.x === undefined && !Object.prototype.p, 'a message reached the objects of the page');
  // Lines end as they do here, and a text holds no commands.
  me.take(room.devices[0].links[0], encoder.encode(JSON.stringify({ t: 'put', items: [{ ...good, v: 1, w, x: 1, y: 1, s: 'a\r\nb\u0000\u001b[2J\tc', o: 0 }] })));
  assert(me.board.items.get(good.id).s === 'a\nb[2J\tc', JSON.stringify(me.board.items.get(good.id).s));
  // Pieces of a picture come in order or not at all, and what they make is a JPEG of a size to show.
  const announce = (size, id, at = 90) => me.take(room.devices[0].links[0], encoder.encode(JSON.stringify({ t: 'picture', id, at, size })));
  const piece = (from, bytes) => {
    const out = new Uint8Array(5 + bytes.length);
    out[0] = 1;
    new DataView(out.buffer).setUint32(1, from);
    out.set(bytes, 5);
    me.take(room.devices[0].links[0], out);
  };
  for (const [i, bytes] of [jpeg(5000, 10), jpeg(0, 10), Uint8Array.from({ length: 50 }, () => 65), Uint8Array.from([0xff, 0xd8, 0xff])].entries()) {
    announce(bytes.length, `aaaaaaab.${i}`);
    piece(0, bytes);
    assert(!me.board.picture, `picture ${i} was taken`);
  }
  const whole = jpeg(9, 9, 50);
  announce(50, 'aaaaaaac.1');
  piece(10, whole.subarray(10, 30));
  piece(0, jpeg(9, 9, 60));
  piece(0, whole.subarray(0, 40));
  assert(!me.board.picture, 'a piece out of place was taken');
  piece(40, whole.subarray(40));
  assert(me.board.picture.width === 9, 'a picture in two pieces');
  // The pieces after an announcement are of that picture, also when it is an older one.
  announce(50, 'aaaaaaac.2', 95);
  announce(50, 'aaaaaaac.3', 80);
  piece(0, jpeg(3, 3, 50));
  assert(me.board.picture.width === 9, 'the pieces of an older picture were taken for a later one');
  // However much comes, it ends somewhere.
  const flood = Array.from({ length: 9000 }, (_, i) => ({ id: `bbbbbbbb.${i.toString(36)}`, at: 100 + i, n: 0, i: 1, p: [1, 1] }));
  me.board.put(flood);
  assert(me.board.items.size === 8000 && me.board.full && me.draw(0, 1, 1) === null && me.write(0, 1, 1) === null, `${me.board.items.size} things on the page`);
  me.board.gone(Array.from({ length: 9000 }, (_, i) => [`cccccccc.${i.toString(36)}`, 1]));
  assert(me.board.off.size === 0, 'what was never there fills the memory');
  const wide = new Board();
  const full = Array.from({ length: LINE_POINTS * 2 }, () => 0);
  wide.put(Array.from({ length: 800 }, (_, i) => ({ id: `dddddddd.${i.toString(36)}`, at: 1 + i, n: 0, i: 1, p: full })));
  assert(wide.points === 600_000, `${wide.points} places`);
}

function small() {
  const size = jpegSize(jpeg(640, 480));
  assert(size.width === 640 && size.height === 480, `a JPEG of ${JSON.stringify(size)}`);
  for (const bytes of [[], [0xff], [0xff, 0xd8], [0x89, 0x50, 0x4e, 0x47], [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]]) assert(jpegSize(Uint8Array.from(bytes)) === null, `${bytes} is no JPEG`);
  const names = new Set(Array.from({ length: 2000 }, () => randomName(8)));
  assert(names.size === 2000 && [...names].every((name) => /^[a-z0-9]{8}$/.test(name)), 'names');
  const line = { id: 'a', p: [5, 5, 7, 4, 7, 9] };
  assert(steps(line.p).join() === '5,5,2,-1,0,5' && steps(line.p, 1).join() === '2,-1,0,5' && toWire(line).p.join() === '5,5,2,-1,0,5', 'steps');
}

/* ---------- 7. A picture on its way ---------- */

async function pictures() {
  const room = new Room(1);
  await room.all();
  const [maker, guest] = room.devices;
  const pieces = (from) => room.sent.filter((one) => one.from === from && one.message === 'piece').length;
  // The guest's word of how much it has is held back.
  const { io } = guest.session;
  const { send } = io;
  const unsaid = [];
  io.send = (l, message) => unsaid.push([l, message]);
  maker.session.setPicture(jpeg(1600, 1200, 400_000));
  await room.settle();
  assert(pieces(0) === 8, `${pieces(0)} pieces went without a word from the other device`);
  maker.session.draw(0, 5, 5);
  maker.session.drawn();
  await room.settle();
  assert(guest.session.board.items.size === 1 && !guest.session.board.picture, 'a line drawn meanwhile waits for the picture');
  io.send = send;
  for (const [l, message] of unsaid) send(l, message);
  await room.settle();
  assert(pieces(0) === 25 && read(guest.session.board) === read(maker.session.board), `the picture came in ${pieces(0)} pieces of 25`);
  // Both put one on at once, and the guest's is the later: the maker's stops when it hears so.
  room.sent.length = 0;
  maker.session.io.room = () => new Promise((resolve) => { room.clock.setTimeout(resolve, 100); });
  maker.session.setPicture(jpeg(10, 10, 400_000));
  guest.session.setPicture(null);
  guest.session.setPicture(jpeg(20, 20, 400_000));
  await room.settle();
  assert(pieces(0) < 5 && pieces(1) === 25, `${pieces(0)} pieces went of a picture that was not needed, and ${pieces(1)} of the other`);
  assert(maker.session.board.picture.width === 20 && read(guest.session.board) === read(maker.session.board), 'the later picture does not hold');
}

/* ---------- 8. The lock ---------- */

// What somebody who sees the sealed messages pass can tell of the words: when somebody writes, and
// not how long they are.
async function evenly() {
  const room = new Room(1);
  await room.all();
  const { session } = room.devices[1];
  const item = session.write(0, 1000, 1000);
  room.sent.length = 0;
  for (const letter of 'Meet me at platform nine at a quarter to eleven, and bring the key.') {
    session.change(item, { s: item.s + letter });
    await room.settle();
  }
  const sizes = new Set(room.sent.map(({ bytes }) => bytes));
  assert(room.sent.length === 67 && sizes.size === 1, `${room.sent.length} messages of ${[...sizes]} bytes as somebody writes`);
}

async function sealed() {
  const [a, b, c] = [createLinkNonce(), createLinkNonce(), createLinkNonce()];
  const pqSecret = crypto.getRandomValues(new Uint8Array(32));
  const secret = await deriveLinkSecret(null, a, b, { pqSecret });
  const key = await deriveBoardKey(secret, a, b);
  const words = encoder.encode('{"t":"put"}');
  const message = await sealBoardMessage(key, 0x01020304, words);
  const opened = await openBoardMessage(await deriveBoardKey(secret, a, b), message);
  assert(opened.number === 0x01020304 && decoder.decode(opened.bytes) === '{"t":"put"}', 'a message opens as it was');
  assert(message.length === words.length + 20 && !Buffer.from(message).includes('put'), 'what a message shows');
  const refuses = async (what, run) => {
    let opens = true;
    try { await run(); } catch { opens = false; }
    assert(!opens, what);
  };
  await refuses('it opens in the other direction', async () => openBoardMessage(await deriveBoardKey(secret, b, a), message));
  await refuses('it opens on another connection', async () => openBoardMessage(await deriveBoardKey(secret, a, c), message));
  await refuses('it opens with the key of a fingerprint', async () => openBoardMessage(await deriveFingerprintKey(secret, a, b), message));
  for (const at of [0, 3, 4, message.length - 1]) {
    await refuses(`it opens with byte ${at} changed`, () => {
      const changed = message.slice();
      changed[at] ^= 1;
      return openBoardMessage(key, changed);
    });
  }
  await refuses('a cut message opens', () => openBoardMessage(key, message.subarray(0, 12)));
  for (const number of [-1, 2 ** 32, 1.5]) await refuses(`message ${number} was sealed`, () => sealBoardMessage(key, number, words));
}

/** `from`: the first of the numbers the random rooms begin with. */
export async function runBoardTest({ from = 1, rooms = 40 } = {}) {
  small();
  await nothingBefore();
  await twoPages();
  await sameText();
  await undo();
  await undoOfChangedWords();
  await undoOnAnotherShape();
  await hostile();
  await pictures();
  await sameForAll(Array.from({ length: rooms }, (_, i) => from + i));
  await evenly();
  await sealed();
  console.log('PASS: the shared page (every device the same, nothing before it is opened, sealed)');
}
