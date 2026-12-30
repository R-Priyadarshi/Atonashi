/**
 * ATONASHI — No howl between two devices in one room (Stage 52)
 *
 * COVERS:
 * 1. What people say is never turned down, by one of them or by two at once.
 * 2. Between two devices in one room a voice does not come round for long, however loud one of them
 *    plays, and is turned down no further than that needs. It is said once it stays soft.
 * 3. In a room whose walls send it back too, and in one with tones of its own, where a howl grows
 *    out of nothing while nobody says a word: it is stopped as well.
 * 4. Of three devices in one room a voice comes round by two ways at once: that is seen as well.
 * 5. Once the devices are apart it is soon as loud as before; silence changes nothing.
 * 6. Beeps and an instrument are never taken for that. What repeats by itself, a steady tone, a
 *    beat, a metronome or a tune of plain tones, is left alone once that is certain, and nobody is
 *    told of a device nearby. A howl is still stopped then, and with a hum in the room.
 * 7. What comes again faintly is turned down at the second look, a howl at the first; more firmly
 *    each time in a row; and up again slowly while anything still comes round.
 * 8. The two seconds are put together from what a browser gives, whatever rate its sound has, and
 *    nothing is left running.
 * 9. A page that cannot set how loud it plays knows that, on an iPhone of today, which takes it back
 *    a moment later, and on one from before, which never takes it.
 */

import { Howl, cameRound } from '../howl.js';

const RATE = 4000;
const SIZE = 8192;
const LOOK = RATE / 2;

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

// The same numbers each time.
function dice(seed) {
  let at = seed;
  return () => {
    at = (Math.imul(at, 1664525) + 1013904223) >>> 0;
    return at / 2 ** 32;
  };
}

// Something like speech: syllables of a voice that rises and falls, hisses among them, with short
// pauses in between and longer ones now and then, in a room that is never quite silent.
function speech(seconds, seed) {
  const next = dice(seed);
  const out = new Float64Array(seconds * RATE);
  let i = 0;
  let turn = 0;
  while (i < out.length) {
    const length = (0.09 + next() * 0.22) * RATE;
    const hiss = next() < 0.25;
    const loud = 0.05 + next() * 0.25;
    let pitch = 90 + next() * 130;
    const bend = (next() - 0.5) * 60;
    const colour = 3 + next() * 9;
    for (let k = 0; k < length && i < out.length; k += 1, i += 1) {
      pitch += bend / length;
      turn += (2 * Math.PI * pitch) / RATE;
      let x = next() - 0.5;
      if (!hiss) {
        x *= 0.1;
        for (let h = 1; h * pitch < RATE / 2; h += 1) x += Math.cos(h * turn) / (1 + (h - colour / 2) ** 2);
      }
      out[i] = x * loud * Math.sin((Math.PI * k) / length);
    }
    i += Math.floor((next() < 0.15 ? 0.3 + next() * 0.6 : next() * 0.09) * RATE);
  }
  return out.map((x) => x + (next() - 0.5) * 4e-3);
}

// Next to silence.
function hush(seconds, seed) {
  const next = dice(seed);
  return new Float64Array(seconds * RATE).map(() => (next() - 0.5) * 1e-3);
}

// What a loudspeaker and a room make of a click, brought to where the loudest of its tones is as
// loud as what is played.
function room(click) {
  let most = 0;
  for (let hz = 300; hz < 1900; hz += 3) {
    let [re, im] = [0, 0];
    click.forEach((x, i) => {
      re += x * Math.cos((2 * Math.PI * hz * i) / RATE);
      im += x * Math.sin((2 * Math.PI * hz * i) / RATE);
    });
    most = Math.max(most, Math.hypot(re, im));
  }
  return click.map((x) => x / most);
}

// Tones of their own that die away.
function tones(seed) {
  const next = dice(seed);
  const out = new Float64Array(300);
  for (let k = 0; k < 12; k += 1) {
    const [turn, long, loud, from] = [(2 * Math.PI * (350 + next() * 1500)) / RATE, 15 + next() * 50, 0.3 + next(), next() * 6];
    out.forEach((x, i) => { out[i] = x + loud * Math.exp(-i / long) * Math.sin(turn * i + from); });
  }
  return room(out);
}

// The click itself, and what the walls send back of it for a tenth of a second.
function walls(seed) {
  const next = dice(seed);
  return room(Float64Array.from({ length: 400 }, (_, i) => (i ? (next() - 0.5) * 0.8 * Math.exp(-i / 90) : 1)));
}

/**
 * `voice` as a microphone hears it that also hears the other device, by one way or several: each
 * [`after` how many samples, `gain(second)` times as loud, through what (`tones`)]; and the guard
 * over it, or none. For each second, how loud what comes back is against the voice.
 */
function inOneRoom(voice, ways, howl) {
  const sound = new Float64Array(voice.length);
  const played = new Float64Array(voice.length);
  const times = [];
  const back = [];
  const near = [];
  let since = 0;
  let own = 0;
  let round = 0;
  for (let i = 0; i < voice.length; i += 1) {
    let comes = 0;
    for (const [after, gain, through = [0.6, 0.24, 0.1]] of ways) {
      const loud = gain(i / RATE);
      if (loud) for (let j = 0; j < Math.min(through.length, i - after); j += 1) comes += loud * through[j] * played[i - after - j];
    }
    sound[i] = Math.tanh(voice[i] + comes);
    played[i] = sound[i] * (howl ? howl.times : 1);
    own += voice[i] ** 2;
    round += (sound[i] - voice[i]) ** 2;
    if ((i + 1) % LOOK) continue;
    if ((i + 1) % (2 * LOOK) === 0) {
      back.push(Math.sqrt(round / (own + 1e-3)));
      own = 0;
      round = 0;
    }
    if (howl) {
      // As the page does it (howl._look).
      const n = Math.min(SIZE, i + 1 - since);
      if (n >= howl.needs) {
        const last = new Float64Array(SIZE);
        last.set(sound.subarray(i + 1 - n, i + 1), SIZE - n);
        if (howl.next(cameRound(last, n))) since = i + 1 + howl._after;
      }
      near.push(howl.near);
    }
    times.push(howl ? howl.times : 1);
  }
  return { times, back, near };
}

const alone = (voice, howl = new Howl()) => inOneRoom(voice, [], howl);
const usual = (list) => list.reduce((sum, x) => sum + x, 0) / list.length;
const shown = (list) => list.map((x) => x.toFixed(2)).join(' ');

function testSpeech() {
  const [one, other] = [speech(90, 1), speech(90, 2)];
  for (const [who, voice] of [['one', one], ['the other', other], ['both at once', one.map((x, i) => x + other[i])]]) {
    const { times } = alone(voice);
    assert(Math.min(...times) === 1, `${who} is turned down to ${Math.min(...times)}`);
  }
}

function testOneRoom() {
  const voice = speech(24, 3);
  for (const after of [0.15, 0.46, 0.86]) {
    for (const loud of [0.5, 1.5, 15]) {
      const how = `${after * 1000} ms later, ${loud} times as loud`;
      const way = [[after * RATE, () => loud]];
      if (loud > 1) {
        const { back } = inOneRoom(voice, way);
        assert(Math.min(...back.slice(8)) > 0.9, `${how}, it howls where nothing is done: ${shown(back)}`);
      }
      const { times, back, near } = inOneRoom(voice, way, new Howl());
      const late = back.slice(8).sort((a, b) => b - a);
      assert(late[1] < 0.6, `${how}: this much of it still comes round: ${shown(back)}`);
      const held = usual(times.slice(16));
      assert(held < 1 && held * loud > 0.02, `${how}: turned down to ${held.toFixed(3)}`);
      assert(near.at(-1), `${how}: it is said`);
    }
  }
}

function testRooms() {
  const [nothing, voice] = [hush(20, 8), speech(20, 9)];
  const rooms = [[walls(1), 0.15, 1.5], [walls(2), 0.3, 4], [walls(3), 0.46, 1.5], [tones(1), 0.15, 2], [tones(2), 0.15, 5], [tones(3), 0.3, 5], [tones(4), 0.46, 2]];
  rooms.forEach(([through, after, loud], i) => {
    const how = `room ${i + 1}, ${after * 1000} ms later, at its loudest tone ${loud} times as loud`;
    const way = [[after * RATE, () => loud, through]];
    const grown = inOneRoom(nothing, way).back.slice(12);
    assert(Math.min(...grown) > 5, `${how}: it howls where nothing is done: ${shown(grown)}`);
    const { back } = inOneRoom(nothing, way, new Howl());
    assert(back.filter((x) => x > 5).length <= 6 && Math.max(...back.slice(12)) < 1, `${how}: the howl is stopped: ${shown(back)}`);
    const talked = inOneRoom(voice, way, new Howl()).back;
    assert(talked.filter((x) => x > 1).length <= 6 && Math.max(...talked.slice(12)) < 1, `${how}: and while somebody talks: ${shown(talked)}`);
  });
}

function testThree() {
  const { times, back } = inOneRoom(speech(24, 10), [[600, () => 0.8], [664, () => 0.8]], new Howl());
  assert(Math.max(...back.slice(8)) < 0.6 && Math.max(...times.slice(16)) < 0.6, `two ways at once: ${shown(back)} at ${shown(times.slice(16))}`);
}

function testApart() {
  const { times, near } = inOneRoom(speech(40, 4), [[0.2 * RATE, (second) => (second < 15 ? 3 : 0)]], new Howl());
  assert(times[29] < 0.3 && times.slice(54).every((x) => x === 1), `as loud as before once apart: ${shown(times.slice(28))}`);
  assert(near[29] && !near.at(-1), 'and nothing is said any more');

  const howl = new Howl();
  Object.assign(howl, { times: 0.2, near: true });
  assert(cameRound(new Float64Array(SIZE)) === null, 'nothing to be told from silence');
  for (let i = 0; i < 50; i += 1) assert(!howl.next(null) && howl.times === 0.2 && howl.near, 'silence changes nothing');
}

function testNotes() {
  const next = dice(7);
  const tone = (hz, seconds, fade) => Float64Array.from({ length: seconds * RATE }, (_, i) => {
    const x = 0.2 * Math.sin((2 * Math.PI * hz * i) / RATE);
    return fade ? x * Math.exp((-2 * i) / RATE) * Math.min(1, i / 40) : x;
  });
  const line = (seconds, sounds) => {
    const out = hush(seconds, 11);
    for (const [at, sound] of sounds) sound.forEach((x, i) => { if (at + i < out.length) out[at + i] += x; });
    return out;
  };
  const beeps = [0.15, 0.3, 0.6].map((long) => [`beeps of ${long * 1000} ms`,
    line(30, Array.from({ length: 9 }, (_, i) => [Math.floor((3 + i * 3 + next()) * RATE), tone(1000, long)]))]);
  // A tune, each note with two tones above it: played on an instrument, whose pitch is never quite
  // steady, or made of plain tones.
  const tune = (seconds, wanders) => {
    const out = hush(seconds, 13);
    for (let at = 0; at < out.length; at += Math.floor((0.3 + next() * 0.7) * RATE)) {
      const hz = 220 * 2 ** (Math.floor(next() * 13) / 12);
      let [turn, off, to] = [0, 0, 0];
      for (let i = 0; i < Math.min(RATE, out.length - at); i += 1) {
        if (i % 200 === 0) to = (next() - 0.5) * wanders;
        off += (to - off) / 200;
        turn += (2 * Math.PI * hz * (1 + off)) / RATE;
        out[at + i] += 0.2 * Math.exp((-2 * i) / RATE) * Math.min(1, i / 40) * (Math.sin(turn) + Math.sin(2 * turn) / 2 + Math.sin(3 * turn) / 3);
      }
    }
    return out;
  };
  for (const [what, sound] of [...beeps, ['an instrument', tune(60, 0.04)]]) {
    const { times } = alone(sound);
    assert(Math.min(...times) === 1, `${what}: turned down to ${Math.min(...times)}`);
  }

  // By themselves these are as steady as a howl, or come again and again.
  const beat = speech(0.4, 5).map((x, i) => x * Math.exp(-i / 300));
  const tick = tone(1500, 0.03).map((x, i) => 2 * x * Math.exp(-i / 30));
  const always = {
    'a steady tone': line(30, [[0, tone(440, 30)]]),
    'a tune of plain tones': tune(30, 0),
    'a beat': new Float64Array(30 * RATE).map((_, i) => beat[i % beat.length]),
    'a metronome': line(30, Array.from({ length: 60 }, (_, i) => [i * 0.5 * RATE, tick])),
  };
  for (const [what, sound] of Object.entries(always)) {
    const { times, near } = alone(sound);
    assert(Math.min(...times) === 0 && times.filter((x) => x < 1).length <= 20 && times.at(-1) === 1, `${what} is left alone in the end: ${shown(times)}`);
    assert(!near.includes(true), `${what}: nobody is told of a device nearby`);
  }
  // A note that trembles, held for two minutes, pieces of it lost or put in all the way: it is taken for
  // a howl again and again, but is never kept from being heard.
  const lost = dice(12);
  let [at, jump] = [0, 0];
  const { times } = alone(new Float64Array(120 * RATE).map((_, i) => {
    if (i >= jump) {
      at += (lost() - 0.5) * 0.1;
      jump = i + lost() * 0.5 * RATE;
    }
    at += 1 / RATE;
    return 0.2 * Math.sin(2 * Math.PI * 700 * at + 1.9 * Math.sin(2 * Math.PI * 5.3 * at) + 2.7 * Math.sin(2 * Math.PI * 3.1 * at));
  }));
  assert(times.at(-1) === 1 && times.filter((x) => x < 0.5).length < 180, `a note on a weak connection comes back: ${shown(times)}`);

  // It is heard while a hum goes on, and after the tone.
  const hum = line(30, [[0, tone(50, 30).map((x, i) => x / 8 + Math.sign(x) * 0.004 + (i % 80 ? 0 : 0.03))]]);
  const voice = speech(30, 12);
  const { back } = inOneRoom(hum.map((x, i) => x + voice[i]), [[0.2 * RATE, () => 15]], new Howl());
  assert(back.slice(8).filter((x) => x > 0.9).length <= 1, `a hum does not make it give up: ${shown(back)}`);
  const after = line(60, [[0, tone(440, 10)]]).map((x, i) => x + (i > 12 * RATE ? voice[i % voice.length] : 0));
  const late = inOneRoom(after, [[0.15 * RATE, (second) => (second > 14 ? 3 : 0)]], new Howl()).back;
  assert(late.slice(45).every((x) => x < 0.6), `nor does a tone for long: ${shown(late.slice(12))}`);
}

// Step by step, with looks made up for it: at what time it comes again, how alike it is there and how
// much of it is left where it is known to come.
function testSteps() {
  const near = (x, y) => Math.abs(x - y) < 1e-9;
  let howl = new Howl();
  const look = (after, alike, { left = 0.05, loud = 0.1, alone: one = true } = {}) => howl.next({ after, alike, loud, alone: one, about: () => left });

  for (const after of [800, 1200, 900]) assert(!look(after, 0.2) && howl.times === 1, 'at another time each look: that is nothing');
  assert(look(905, 0.2) && near(howl.times, 0.75), `at the same time twice: turned down (${howl.times})`);
  assert(look(700, 0.1, { left: 0.3 }) && near(howl.times, 0.75 * 0.25), `twice in a row: more firmly (${howl.times})`);
  look(700, 0.1, { left: 0.1 });
  assert(near(howl.times, 0.75 * 0.25 * 1.03), 'up again slowly while a trace of it comes round');
  look(700, 0.1);
  assert(near(howl.times, 0.75 * 0.25 * 1.03 * 1.3) && !howl.near, 'and quickly once it does not; nobody is told yet');
  for (let i = 0; i < 4; i += 1) look(700, 0.1, { left: 0.1 });
  assert(howl.near, 'soft for a while: that is said');

  // A tone, alike all around: what nothing is played of for a moment, and goes on, is its own sound.
  howl = new Howl();
  const tone = { alone: false, left: 1 };
  assert(look(500, 1, tone) && look(500, 1, tone) && howl.times > 0, 'a tone is turned down twice');
  assert(look(500, 1, tone) && howl.times === 0, 'then nothing is played');
  assert(look(500, 1, tone) && howl.times === 1 && !howl.near, 'it goes on: left alone');
  assert(!look(500, 1, tone) && howl.times === 1, 'as long as it does');
  const gone = (looks) => { for (let i = 0; i < looks; i += 1) look(500, 0.1, { alone: false }); };
  gone(10);
  assert(!look(500, 1, tone) && howl.times === 1, 'also where it is less alike for a while, as pieces of it are lost');
  assert(look(500, 1, { ...tone, loud: 0.25 }) && howl.times < 1, 'but not where it gets much louder');
  gone(20);
  assert(howl.times === 1 && look(500, 1, tone) && howl.times < 1, 'nor once it was gone');

  howl = new Howl();
  for (let i = 0; i < 4; i += 1) look(500, 1, tone);
  look(900, 0.1);
  assert(howl.times === 1 && look(500, 1, tone) && howl.times < 1, 'nor once something else stands alone');
}

function testListening() {
  const kept = ['DelayNode', 'AnalyserNode'].map((name) => [name, globalThis[name]]);
  const { setInterval: every, clearInterval: noMore } = globalThis;
  let looks = null;
  globalThis.setInterval = (look) => { looks = look; return 1; };
  globalThis.clearInterval = () => { looks = null; };
  globalThis.DelayNode = class {
    constructor(_, { delayTime, maxDelayTime }) {
      assert(maxDelayTime > delayTime, 'a delay the node can hold');
      this.late = delayTime;
    }

    connect(ear) { ear.late = this.late; return ear; }
  };
  globalThis.AnalyserNode = class {
    constructor(ctx, { fftSize }) { Object.assign(this, { ctx, fftSize }); }

    getFloatTimeDomainData(into) {
      assert(into.length === this.fftSize, 'the newest samples are among those taken');
      const { sampleRate, currentTime, sound } = this.ctx;
      const end = Math.round((currentTime - this.late) * sampleRate);
      for (let i = 0; i < into.length; i += 1) into[i] = sound[end - into.length + i] || 0;
    }
  };
  try {
    for (const [sampleRate, much] of [[44100, 0.07], [48000, 0.07], [96000, 0.07], [48000, 1.2]]) {
      const what = `${sampleRate}, ${much} times as loud`;
      const slow = speech(5, 6);
      for (let i = 800; i < slow.length; i += 1) slow[i] = Math.tanh(slow[i] + slow[i - 800] * much);
      const sound = new Float32Array(5 * sampleRate).map((_, i) => slow[Math.floor((i * RATE) / sampleRate)]);
      const joined = new Set();
      const source = { connect: (to) => { joined.add(to); return to; }, disconnect: (from) => joined.delete(from) };
      const ctx = { sampleRate, sound, currentTime: 1 };
      const told = [];
      const howl = new Howl((times) => told.push(times));
      howl.listen(ctx, source);
      const found = [];
      const { next } = howl;
      howl.next = (one) => { found.push(one); return next.call(howl, one); };
      ctx.currentTime = 1.7;
      looks();
      assert(!found.length, `${what}: too little was heard yet`);
      ctx.currentTime = 3.3;
      looks();
      assert(found[0].alike > 0.15 && found[0].alone && Math.abs(found[0].after - 800) <= 2, `${what}: comes again after ${found[0].after / 4} ms, ${found[0].alike.toFixed(2)} alike`);
      if (much < 1) {
        assert(!told.length, `${what}: one look is not enough (alike ${found[0].alike.toFixed(2)})`);
        ctx.currentTime = 3.8;
        looks();
      }
      assert(told.length === 1 && told[0] < 1 && howl.times === told[0], `${what}: turned down (${told})`);
      // It takes 0.2 s to come round, and 0.8 s have to be heard.
      const before = found.length;
      ctx.currentTime += 0.95;
      looks();
      assert(found.length === before, `${what}: what was played before says nothing any more`);
      ctx.currentTime += 0.1;
      looks();
      assert(found.length === before + 1, `${what}: and then it looks again`);
      const now = Math.round(ctx.currentTime * sampleRate);
      const last = sound.subarray(now - 4096, now).reduce((most, x) => Math.max(most, Math.abs(x)), 0);
      assert(howl.peak >= last && last > 0, `${what}: how loud it is at the moment`);
      const ears = joined.size;
      howl.listen(ctx, source);
      assert(joined.size === ears && ears === (sampleRate > 64000 ? 8 : 4), `${what}: ${joined.size} ears`);
      howl.stop();
      assert(!looks && !joined.size && howl.peak === 0, `${what}: nothing is left running`);
    }
  } finally {
    globalThis.setInterval = every;
    globalThis.clearInterval = noMore;
    for (const [name, was] of kept) {
      if (was) globalThis[name] = was;
      else delete globalThis[name];
    }
  }
}

async function testCanTurnDown() {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'Audio');
  const takesBack = class {
    volume = 1;

    constructor() { queueMicrotask(() => { this.volume = 1; }); }
  };
  const browsers = {
    computer: [class { volume = 1; }, true],
    'iPhone-now': [takesBack, false],
    'iPhone-before': [class { get volume() { return 1; } set volume(_) {} }, false],
    'none-at-all': [undefined, false],
  };
  try {
    for (const [name, [Audio, can]] of Object.entries(browsers)) {
      globalThis.Audio = Audio;
      const { canTurnDown } = await import(`../howl.js?as=${name}`);
      assert(canTurnDown() === can, `${name} can set how loud it plays: ${!can}`);
    }
  } finally {
    if (was) Object.defineProperty(globalThis, 'Audio', was);
    else delete globalThis.Audio;
  }
}

export async function runHowlTest() {
  testSpeech();
  testOneRoom();
  testRooms();
  testThree();
  testApart();
  testNotes();
  testSteps();
  testListening();
  await testCanTurnDown();
  console.log('PASS: no howl between two devices in one room (speech left alone, a voice coming round turned down, a howl stopped, back once apart)');
}
