/**
 * Everyone sends to everyone (client/circle.js)
 *
 * 1. Two guests are introduced once the host has it on and both have joined in: each pair has an id
 *    and a secret of its own, the same on both sides, one of the two leads, and the host tells
 *    nobody of a guest that did not join in.
 * 2. One that leaves, says no or is gone for good is gone from the others, and only it; it can join
 *    in later. Turned off, nobody has anybody.
 * 3. What two say to find each other goes to the other one of that pair and nobody else, and is no
 *    more than a description, an address or the wish to go through the host.
 * 4. A word lost with a connection is made good: turned off, joined or left while one was away. A
 *    pair stays through a break, and each is told when the other is back.
 * 5. A guest meets no more others than a room has, and takes no introduction it cannot read.
 * 6. Two RelayChannels through the host: they agree, carry frames both ways intact and in order also
 *    where a connection takes less at a time, and the host has none of it to read.
 * 7. A new session takes the place of the one before: nothing of the old one gets into it, or ends
 *    it. Too long a message, a host that cannot pass on and one that is gone end it on both sides.
 */

import { CircleGuest, CircleHost, PassSocket, inPieces } from '../circle.js';
import { RelayChannel, RELAY_MAX_FRAME_BYTES } from '../relay.js';
import { MSG_PASS, PASS_HEADER_BYTES } from '../receiver.js';

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

const equal = (actual, expected, what) => {
  const [a, b] = [JSON.stringify(actual), JSON.stringify(expected)];
  assert(a === b, `${what}: ${a}, wanted ${b}`);
};
const tick = (ms = 0) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function until(check, what, ms = 3000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`FAIL: timed out waiting for ${what}`);
    await tick(1);
  }
}

// A room, played: the host, its guests and the connection to each, which can be cut. What is said
// arrives a moment later, as over a connection, and is written down with whom it went to.
class Room {
  constructor(names, { most = 256 * 1024 } = {}) {
    this.said = [];
    this.frames = [];
    this.full = new Set();
    this.most = most;
    this.underway = 0;
    this.host = new CircleHost({
      say: (l, message) => {
        const copy = JSON.parse(JSON.stringify(message));
        this.said.push([l.name, copy]);
        this.soon(l, () => (copy.t === 'pass' ? l.guest.passed(copy) : l.guest.take(copy)));
      },
      push: (l, frame) => {
        if (!l.up || this.full.has(l)) return false;
        for (const piece of inPieces(frame, this.most)) this.soon(l, () => l.guest.carried(piece.slice()));
        return true;
      },
      name: (l) => l.name,
      changed: () => {},
    });
    this.guests = names.map((name) => this.join(name));
  }

  soon(l, does) {
    if (!l.up) return;
    this.underway += 1;
    setTimeout(() => {
      this.underway -= 1;
      if (l.up) does();
    });
  }

  // Everything said has arrived, and what was said because of it.
  async quiet() {
    do await tick(); while (this.underway);
  }

  join(name) {
    const l = { name, up: true, met: [], ended: [] };
    l.guest = new CircleGuest({
      say: (message) => {
        const copy = JSON.parse(JSON.stringify(message));
        this.soon(l, () => (copy.t === 'pass' ? this.host.pass(l, copy) : this.host.answer(l, copy.on === true)));
      },
      push: (frame) => {
        if (!l.up) return false;
        for (const piece of inPieces(frame, this.most)) {
          this.frames.push(piece.slice());
          this.soon(l, () => this.host.carry(l, piece.slice()));
        }
        return true;
      },
      buffered: () => 0,
      connect: (side) => {
        const link = { side, signals: [], here: [], sessions: [] };
        l.met.push(link);
        return link;
      },
      signal: (link, p) => link.signals.push(p),
      through: goThrough,
      reachable: (link, here) => link.here.push(here),
      end: (link) => l.ended.push(link),
      changed: () => {},
    });
    l.guest.follow(true);
    this.host.follow(l, true);
    return l;
  }

  cut(l) {
    l.up = false;
    this.host.follow(l, false);
    l.guest.follow(false);
  }

  mend(l) {
    l.up = true;
    this.host.follow(l, true);
    l.guest.follow(true);
  }

  // Who a guest is connected with.
  static with(l) {
    return l.met.filter((link) => !l.ended.includes(link)).map((link) => link.side.name).sort();
  }
}

// Both ends of the pair of two guests, the one that leads first.
function pairOf(x, y) {
  const alive = (l) => l.met.filter((link) => !l.ended.includes(link));
  for (const a of alive(x)) {
    const b = alive(y).find((link) => link.side.id === a.side.id);
    if (b) return a.side.first ? [a, b] : [b, a];
  }
  return null;
}

async function allIn(room) {
  room.host.turn(true);
  await room.quiet();
  for (const l of room.guests) l.guest.answer(true);
  await room.quiet();
}

async function testIntroductions() {
  const room = new Room(['Ana', 'Bo', 'Cy']);
  const [ana, bo, cy] = room.guests;
  await room.quiet();
  equal(room.said, [], 'the host says nothing while it is off');
  assert(!ana.guest.on, 'and a guest has not heard of it');
  room.host.turn(true);
  await room.quiet();
  assert(room.guests.every((l) => l.guest.on && l.guest.joined === null), 'each guest hears that it is on, and has not answered');
  equal(room.guests.map((l) => room.host.stateOf(l)), ['asked', 'asked', 'asked'], 'what the host knows of them');
  ana.guest.answer(true);
  await room.quiet();
  equal([Room.with(ana), room.host.stateOf(ana)], [[], 'in'], 'the first that joins in has nobody yet');
  bo.guest.answer(true);
  cy.guest.answer(false);
  await room.quiet();
  equal([Room.with(ana), Room.with(bo), Room.with(cy)], [['Bo'], ['Ana'], []], 'two that joined in are connected, the third is not');
  equal(room.host.stateOf(cy), 'out', 'the host knows that it said no');
  assert(!room.said.some(([name, message]) => name === 'Cy' && message.with.length), 'one that said no is told of nobody');
  // With its quotation marks: the ids and secrets are made at random, and now and then one holds these two letters.
  assert(!JSON.stringify(room.said.filter(([name]) => name !== 'Cy')).includes('"Cy"'), 'and nobody is told of it');
  const [first, second] = pairOf(ana, bo);
  assert(first.side.first && !second.side.first, 'one of the two leads');
  assert(first.side === ana.met[0].side, 'the one that was in first');
  assert(first.side.secret === second.side.secret && /^[A-Za-z0-9_-]{22}$/.test(first.side.secret), 'both have the same secret');
  assert(first.side.secret !== first.side.id, 'which is not what the pair is called by');
  assert(first.side.here && second.side.here, 'and know that the other one is there');
  cy.guest.answer(true);
  await room.quiet();
  equal(room.guests.map(Room.with), [['Bo', 'Cy'], ['Ana', 'Cy'], ['Ana', 'Bo']], 'the third joins in later');
  const pairs = [pairOf(ana, bo), pairOf(ana, cy), pairOf(bo, cy)];
  assert(new Set(pairs.map(([a]) => a.side.id)).size === 3 && new Set(pairs.map(([a]) => a.side.secret)).size === 3, 'each pair has an id and a secret of its own');
  assert(ana.met.length === 2, 'and nobody is introduced twice');
}

async function testLeaving() {
  const room = new Room(['Ana', 'Bo', 'Cy']);
  const [ana, bo, cy] = room.guests;
  await allIn(room);
  const before = pairOf(ana, cy)[0].side.id;
  bo.guest.answer(false);
  await room.quiet();
  equal(room.guests.map(Room.with), [['Cy'], [], ['Ana']], 'one that leaves is gone from the others, and only it');
  equal(pairOf(ana, cy)[0].side.id, before, 'the others stay as they are');
  bo.guest.answer(true);
  await room.quiet();
  equal(room.guests.map(Room.with), [['Bo', 'Cy'], ['Ana', 'Cy'], ['Ana', 'Bo']], 'and it can join in again');
  room.host.gone(cy);
  await room.quiet();
  equal([Room.with(ana), Room.with(bo)], [['Bo'], ['Ana']], 'one that is gone for good is gone from the others');
  room.host.turn(false);
  await room.quiet();
  equal([Room.with(ana), Room.with(bo), ana.guest.on, room.host.stateOf(ana)], [[], [], false, ''], 'turned off, nobody has anybody');
  room.host.turn(true);
  await room.quiet();
  equal([Room.with(ana), Room.with(bo)], [['Bo'], ['Ana']], 'a yes counts for as long as the room');
  // One link that this device ended by itself is not made again by the next word.
  const [link] = ana.met.slice(-1);
  ana.guest.ended(link);
  bo.guest.answer(true);
  await room.quiet();
  equal(ana.met.at(-1), link, 'a connection that is over is not made again');
}

async function testSignals() {
  const room = new Room(['Ana', 'Bo', 'Cy']);
  const [ana, bo, cy] = room.guests;
  await allIn(room);
  const [first, second] = pairOf(ana, bo);
  first.side.signal({ sdp: { type: 'offer', sdp: 'v=0' }, app: { type: 'ready' }, secret: 'x' });
  first.side.signal({ relay: true });
  await room.quiet();
  equal(second.signals, [{ sdp: { type: 'offer', sdp: 'v=0' } }, { relay: true }], 'what one says goes to the other, and only what they may say');
  const others = () => room.guests.flatMap((l) => l.met).filter((link) => link !== second && link.signals.length);
  equal(others().length, 0, 'and to nobody else');
  // A guest that is not in a pair has no part in it.
  room.host.pass(cy, { t: 'pass', id: first.side.id, p: { relay: true } });
  room.host.pass(ana, { t: 'pass', id: first.side.id, p: 'relay' });
  room.host.pass(ana, { t: 'pass', id: 'nothing', p: { relay: true } });
  room.host.pass(ana, { t: 'pass', id: first.side.id });
  room.host.carry(cy, new Uint8Array(PASS_HEADER_BYTES));
  await room.quiet();
  equal([second.signals.length, others().length], [2, 0], 'a stranger to the pair, and what is no signal, get nowhere');
}

async function testLostWords() {
  const room = new Room(['Ana', 'Bo', 'Cy']);
  const [ana, bo, cy] = room.guests;
  await allIn(room);
  // A break: the pair stays, and each knows how it goes.
  const link = pairOf(ana, bo).find((one) => bo.met.includes(one));
  const { id } = link.side;
  room.cut(ana);
  await room.quiet();
  equal([link.side.here, link.here], [false, [true, false]], 'the other one is told of a break');
  room.mend(ana);
  await room.quiet();
  equal([link.side.here, link.here], [true, [true, false, true]], 'and that it is over');
  assert(pairOf(ana, bo)[0].side.id === id && ana.met.length === 2, 'the two are not introduced again');
  // Turned off while one is away: it hears when it is back.
  room.cut(cy);
  room.host.turn(false);
  await room.quiet();
  assert(cy.guest.on, 'one that is away has not heard that it was turned off');
  room.mend(cy);
  await room.quiet();
  equal([cy.guest.on, Room.with(cy)], [false, []], 'and hears when it is back');
  room.host.turn(true);
  await room.quiet();
  // Left while the connection was away: the host hears when it is back.
  ana.up = false;
  ana.guest.follow(false);
  ana.guest.answer(false);
  await room.quiet();
  equal(room.host.stateOf(ana), 'in', 'the host has not heard a no said without a connection');
  ana.up = true;
  ana.guest.follow(true);
  await room.quiet();
  equal([room.host.stateOf(ana), Room.with(bo)], ['out', ['Cy']], 'and hears it once there is one');
  // The host's page has forgotten, as after a no that was lost: the guest says it again.
  ana.guest.answer(true);
  await room.quiet();
  equal(Room.with(ana), ['Bo', 'Cy'], 'it joins in once more');
  room.host.answer(ana, false);
  await room.quiet();
  equal([room.host.stateOf(ana), Room.with(ana)], ['in', ['Bo', 'Cy']], 'a yes that the host lost is said again');
}

async function testLimits() {
  const room = new Room(['Ana']);
  const [{ guest, met }] = room.guests;
  await allIn(room);
  const id = (n) => String(n).padStart(22, 'x');
  const one = (n, more) => ({ id: id(n), first: true, key: id(100 + n), name: `D${n}`, here: false, ...more });
  guest.take({ t: 'circle', on: true, in: true, with: [one(1, { id: 'short' }), one(2, { key: 5 }), null, one(3, { name: 7 }), one(4, { name: 'n'.repeat(500), first: 'yes' })] });
  equal(met.map(({ side }) => [side.id, side.name.length, side.first]), [[id(3), 0, true], [id(4), 64, false]], 'an introduction that cannot be read is left out, a long name cut');
  guest.take({ t: 'circle', on: true, in: true, with: Array.from({ length: 40 }, (_, n) => one(n + 10)) });
  equal(met.length, 2 + 7, 'no more others than a room has');
  guest.take({ t: 'circle', on: true, in: true, with: 'all' });
  assert(met.length === 9, 'and nobody from what is no list');
  // Nothing before the person has said yes.
  const other = new Room(['Bo']);
  other.guests[0].guest.take({ t: 'circle', on: true, in: true, with: [one(1)] });
  equal(other.guests[0].met, [], 'a guest whose person said nothing meets nobody');
}

function testPieces() {
  const frame = Uint8Array.from({ length: PASS_HEADER_BYTES + 1000 }, (_, i) => i & 0xff);
  frame[0] = MSG_PASS;
  frame[PASS_HEADER_BYTES - 1] = 2;
  assert(inPieces(frame, frame.length)[0] === frame, 'a frame that fits goes as it is');
  const pieces = inPieces(frame, 300);
  assert(pieces.length === 4 && pieces.every((piece) => piece.length <= 300 && piece[0] === MSG_PASS), 'one that does not goes in pieces that do');
  equal(pieces.map((piece) => piece[PASS_HEADER_BYTES - 1]), [1, 1, 1, 2], 'all but the last with more to come');
  const whole = pieces.flatMap((piece) => [...piece.subarray(PASS_HEADER_BYTES)]);
  equal(whole, [...frame.subarray(PASS_HEADER_BYTES)], 'and nothing of it is lost');
  equal(inPieces(frame, PASS_HEADER_BYTES + 500).map((piece) => piece[PASS_HEADER_BYTES - 1]), [1, 2], 'the last is the last where they come out even, too');
}

const bytes = (n, seed) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 0xff);
const same = (x, y) => x.byteLength === y.byteLength && x.every((v, i) => v === y[i]);

function goThrough(link, session) {
  link.sessions.push(session);
  link.channel = new RelayChannel(link.side.socket(session), { session, role: link.side.first ? 'a' : 'b' });
}

// The one that leads opens it through the host; the other one follows.
async function through(first, second) {
  const session = first.side.newSession();
  goThrough(first, session);
  await until(() => second.sessions.includes(session) && first.channel.readyState === 'open' && second.channel.readyState === 'open', 'the two to talk through the host');
  return [first.channel, second.channel];
}

async function testThroughTheHost() {
  // Connections that take 64 KB at a time, as every browser does.
  const room = new Room(['Ana', 'Bo'], { most: 64 * 1024 });
  await allIn(room);
  const [first, second] = pairOf(...room.guests);
  const [a, b] = await through(first, second);
  assert(a.certificates.local === b.certificates.remote && a.certificates.remote === b.certificates.local, 'both have the same to work a security code out of');
  const got = { a: [], b: [] };
  a.onmessage = (e) => got.a.push(Uint8Array.from(e.data));
  b.onmessage = (e) => got.b.push(Uint8Array.from(e.data));
  const sent = [bytes(1, 1), bytes(RELAY_MAX_FRAME_BYTES, 2), new Uint8Array(0), bytes(70 * 1024, 3), bytes(300, 4)];
  for (const frame of sent) a.send(frame);
  b.send(bytes(100 * 1024, 9));
  await until(() => got.b.length === sent.length && got.a.length === 1, 'frames both ways');
  sent.forEach((frame, i) => assert(same(got.b[i], frame), `frame ${i} intact and in its turn`));
  assert(same(got.a[0], bytes(100 * 1024, 9)), 'and the other way');
  assert(room.frames.every((frame) => frame.length <= 64 * 1024), 'no frame larger than a connection takes');
  // 32 bytes in a row of what was sent, anywhere in what the host passed on.
  const passed = room.frames.map((frame) => Buffer.from(frame).toString('latin1')).join('');
  assert(!passed.includes(Buffer.from(sent[4].subarray(0, 32)).toString('latin1')), 'the host has nothing to read');
}

async function testSessions() {
  const room = new Room(['Ana', 'Bo']);
  const [ana] = room.guests;
  await allIn(room);
  const [first, second] = pairOf(...room.guests);
  const [a1, b1] = await through(first, second);
  const old = room.frames.length;
  a1.send(bytes(50, 1));
  await until(() => room.frames.length > old, 'a frame of the first session');
  const late = room.frames.at(-1);
  // The next session takes its place on both sides.
  const [a2, b2] = await through(first, second);
  await until(() => a1.readyState === 'closed' && b1.readyState === 'closed', 'the first session to be over');
  const got = [];
  b2.onmessage = (e) => got.push(Uint8Array.from(e.data));
  a2.send(bytes(10, 5));
  await until(() => got.length === 1, 'the second to go on');
  assert(same(got[0], bytes(10, 5)), 'with nothing of the first in it');
  // The end of the first one, come late, does not end the second.
  const shut = late.slice(0, PASS_HEADER_BYTES + 22);
  shut[PASS_HEADER_BYTES - 1] = 3;
  shut.set(new TextEncoder().encode(first.sessions[0]), PASS_HEADER_BYTES);
  room.host.carry(first === ana.met[0] ? ana : room.guests[1], shut);
  await room.quiet();
  assert(a2.readyState === 'open' && b2.readyState === 'open', 'the end of the first session does not end the second');

  // The connection of one of them to the host is gone: over on both sides.
  room.cut(ana);
  await until(() => a2.readyState === 'closed' && b2.readyState === 'closed', 'both to know that the way is gone');
  room.mend(ana);
  await room.quiet();

  // A host that cannot pass on says so to the one that sent.
  const [a3] = await through(first, second);
  const receiver = room.guests.find((l) => l.met.includes(second));
  room.full.add(receiver);
  a3.send(bytes(10, 6));
  await until(() => a3.readyState === 'closed', 'the one that sent to hear that it did not get on');
  room.full.clear();
  const [a4, b4] = await through(first, second);
  a4.close();
  await until(() => a4.readyState === 'closed' && b4.readyState === 'closed', 'one that is closed to be over on both sides');
}

async function testSocket() {
  const line = (out) => ({ id: 'x'.repeat(22), push: (frame) => { out.push(frame.slice()); return out.open !== false; }, buffered: () => 7 });
  const session = 's'.repeat(22);
  // One that cannot say its first word is closed at once.
  const shut = Object.assign([], { open: false });
  const none = new PassSocket(line(shut), session, true);
  let code = 0;
  none.onclose = (e) => { code = e.code; };
  await tick();
  assert(none.readyState === 3 && code === 1006 && none.bufferedAmount === 0, 'without a way it is over at once');

  const out = [];
  const socket = new PassSocket(line(out), session, true);
  const seen = [];
  socket.onmessage = (e) => seen.push(e.data);
  socket.onclose = (e) => seen.push(e.code);
  const frame = (kind, content) => {
    const made = new Uint8Array(PASS_HEADER_BYTES + content.length);
    made[0] = MSG_PASS;
    made[PASS_HEADER_BYTES - 1] = kind;
    made.set(content, PASS_HEADER_BYTES);
    return made;
  };
  const word = (text) => new TextEncoder().encode(text);
  socket.send(new Uint8Array(5));
  assert(out.length === 1 && socket.readyState === 0, 'nothing goes before the other one is there');
  socket.take(frame(2, word('early')));
  socket.take(frame(0, word('t'.repeat(22))));
  await tick();
  equal([socket.readyState, seen.length], [0, 0], 'what belongs to another session is let go');
  socket.take(frame(0, word(session)));
  await tick();
  assert(socket.readyState === 1 && typeof seen[0] === 'string' && socket.bufferedAmount === 7, 'the same session: both are there');
  socket.take(frame(7, word('?')));
  socket.take(frame(1, word('in ')));
  socket.take(frame(2, word('pieces')));
  equal(new TextDecoder().decode(seen[1]), 'in pieces', 'pieces are put together, and a kind it does not know is let go');
  // More than a message holds ends it, whatever it comes in.
  for (let i = 0; i < 3 && socket.readyState === 1; i += 1) socket.take(frame(1, new Uint8Array(60 * 1024)));
  await tick();
  assert(socket.readyState === 3 && seen.at(-1) === 1009, 'too long a message ends it');
  assert(out.at(-1)[PASS_HEADER_BYTES - 1] === 3, 'and the other one is told');
  const said = out.length;
  socket.close();
  socket.cut();
  socket.take(frame(2, word('late')));
  equal([out.length, seen.length], [said, 3], 'then nothing goes or comes any more');
}

export async function runCircleTest() {
  await testIntroductions();
  await testLeaving();
  await testSignals();
  await testLostWords();
  await testLimits();
  testPieces();
  await testThroughTheHost();
  await testSessions();
  await testSocket();
  console.log('PASS: everyone sends to everyone (introduced once both said yes, lost words made good, sealed through the host)');
}
