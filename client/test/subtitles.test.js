/**
 * ATONASHI — Subtitles in a call (Stage 53, client/subtitles.js)
 *
 * COVERS:
 * 1. Only a browser that writes a voice down on the device is ever asked to: not one that does not
 *    say so, and not Brave, which says so and cannot. Every ear is told to stay on the device.
 * 2. The languages: the page's own first, then the ones the person reads, each with its name.
 * 3. A language that is not on the device yet is fetched, and the person told what is in the way
 *    when it cannot be, also when it never comes.
 * 4. Each voice has an ear of its own. What it says comes with who says it, bit by bit and then for
 *    good; another microphone gets another ear, and one that left is not listened to any more.
 * 5. An ear the browser ends is opened again; one that breaks off again and again is given up, and
 *    that is told once.
 */

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

const { setTimeout: later, clearTimeout: noLonger } = globalThis;
const tick = (ms = 0) => new Promise((resolve) => { later(resolve, ms); });

let ears = [];
let state = 'available';
let install = async () => true;
let refuses = false;
const asked = [];

class Ear {
  static async available(wanted) {
    asked.push(['available', wanted]);
    if (state === 'broken') throw new Error('no');
    return state;
  }

  static async install(wanted) {
    asked.push(['install', wanted]);
    return install();
  }

  start(track) {
    if (refuses) throw new Error('not now');
    this.track = track;
    ears.push(this);
  }

  abort() {
    this.aborted = true;
    this.onend();
  }

  // `parts`: [text, whether it is final] each.
  hears(...parts) {
    this.onresult({ resultIndex: 0, results: parts.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal })) });
  }
}
Ear.prototype.processLocally = false;

const put = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

async function browser(name, { ear = Ear, navigator = {} } = {}) {
  put('SpeechRecognition', ear);
  put('navigator', { languages: ['de-AT', 'pt', 'en-GB'], userAgent: '', ...navigator });
  return import(`../subtitles.js?as=${encodeURIComponent(name)}`);
}

async function testWhere() {
  assert((await browser('Chrome')).canWriteDown, 'Chrome on a computer');
  assert(!(await browser('Brave', { navigator: { brave: {} } })).canWriteDown, 'not Brave');
  assert(!(await browser('Firefox', { ear: null })).canWriteDown, 'not one that cannot at all');
  const sends = class { start() {} };
  assert(!(await browser('Safari', { ear: sends })).canWriteDown, 'not one that sends the voice away');
  class Halfway { static install() {} }
  Halfway.prototype.processLocally = false;
  assert(!(await browser('halfway', { ear: Halfway })).canWriteDown, 'not one that cannot say whether it can');
  const older = class { static available() {} static install() {} };
  assert(!(await browser('older', { ear: older })).canWriteDown, 'nor one that cannot be told to keep it here');
}

async function testLanguages({ spokenLanguages, fetchLanguage, CANNOT_WRITE_DOWN }) {
  const all = spokenLanguages();
  const tags = all.map(([tag]) => tag);
  assert(tags.slice(0, 3).join() === 'en-US,de-DE,pt-BR' && tags.length === 17 && new Set(tags).size === 17, `the likely ones first: ${tags}`);
  const names = Object.fromEntries(all);
  assert(names['hi-IN'] === 'Hindi' && names['pt-BR'] === 'Portuguese', `by their names: ${names['hi-IN']}, ${names['pt-BR']}`);
  assert(/China/.test(names['zh-CN']) && /Taiwan/.test(names['zh-TW']), 'and where there are two, which');

  let fetching = 0;
  const get = () => fetchLanguage('hi-IN', () => { fetching += 1; });
  asked.length = 0;
  assert(await get() === '' && !fetching, 'one that is there');
  assert(asked.map(([what]) => what).join() === 'available,install', 'is asked for all the same: the answer is for each site');
  assert(asked.every(([, wanted]) => wanted.processLocally === true && wanted.langs.join() === 'hi-IN'), 'on the device, and nowhere else');
  state = 'downloadable';
  const waits = new Set();
  put('setTimeout', (fn, ms, ...rest) => { const wait = later(fn, ms, ...rest); waits.add(wait); return wait; });
  put('clearTimeout', (wait) => { waits.delete(wait); noLonger(wait); });
  assert(await get() === '' && fetching === 1, 'one that has to be fetched');
  assert(!waits.size, 'nothing waits for it any longer once it is there');
  put('clearTimeout', noLonger);
  install = async () => false;
  const why = await get();
  assert(/does not have this language/.test(why), `one that could not be: ${why}`);
  install = async () => { throw new Error('offline'); };
  assert(await get() === why, 'nor one it fell over');
  install = () => new Promise(() => {});
  put('setTimeout', (fn, ms, ...rest) => later(fn, ms >= 600_000 ? 0 : ms, ...rest));
  assert(await get() === why, 'nor one that never comes');
  put('setTimeout', later);
  for (const no of ['unavailable', 'broken']) {
    state = no;
    asked.length = 0;
    assert(await get() === CANNOT_WRITE_DOWN && asked.length === 1, `a browser that says no (${no}) is not asked to fetch it`);
  }
  state = 'available';
}

async function testVoices({ Subtitles }) {
  const said = [];
  let failed = 0;
  const subtitles = new Subtitles('hi-IN', { said: (...what) => said.push(what), failed: () => { failed += 1; } });
  const [mine, theirs, other] = [{}, {}, {}];
  subtitles.hear(new Map([['me', mine], ['them', theirs], ['silent', null]]));
  assert(ears.length === 2 && ears[0].track === mine && ears[1].track === theirs, 'an ear for each voice there is');
  assert(ears.every((ear) => ear.processLocally === true && ear.lang === 'hi-IN' && ear.continuous && ear.interimResults), 'each on the device, in the language, for as long as it goes');
  ears[1].hears(['so ', false], [' far', false]);
  ears[1].hears(['So far, ', true], ['and on', false], [' ', true]);
  assert(JSON.stringify(said) === '[["them","so far",false],["them","So far,",true],["them","and on",false]]', `what is said, by whom: ${JSON.stringify(said)}`);

  // Another microphone, and somebody who left.
  const [first, second] = ears;
  subtitles.hear(new Map([['me', other]]));
  assert(first.aborted && second.aborted && ears.length === 3 && ears[2].track === other, 'another microphone gets another ear');
  said.length = 0;
  first.hears(['late', true]);
  second.hears(['later', true]);
  assert(!said.length, 'the old ones say nothing more');
  subtitles.hear(new Map([['me', other]]));
  assert(ears.length === 3, 'the same voice keeps its ear');

  // The browser ends one after a silence.
  ears[2].onend();
  assert(ears.length === 3, 'not at once');
  await tick(340);
  assert(ears.length === 4 && ears[3].track === other && !failed, 'opened again');
  ears[3].onend();
  subtitles.stop();
  await tick(340);
  assert(ears[3].aborted && ears.length === 4, 'and not once it is over');
}

async function testGivesUp({ Subtitles }) {
  put('setTimeout', (fn, ms, ...rest) => later(fn, ms === 300 ? 0 : ms, ...rest));
  const { performance } = globalThis;
  for (const how of ['it breaks off', 'it does not start', 'it lasts']) {
    ears = [];
    refuses = how === 'it does not start';
    let failed = 0;
    let at = 0;
    put('performance', { now: () => at });
    const subtitles = new Subtitles('en-US', { said() {}, failed: () => { failed += 1; } });
    subtitles.hear(new Map([['me', {}], ['them', {}]]));
    for (let i = 0; i < 12; i += 1) {
      at += how === 'it lasts' ? 5000 : 100;
      const [ear] = ears.filter((one) => !one.ended && !one.aborted);
      if (ear) {
        ear.ended = true;
        ear.onend();
      }
      await tick(1);
    }
    if (how === 'it lasts') assert(!failed, 'an ear that is ended now and then is opened again for ever');
    else assert(failed === 1 && ears.every((ear) => ear.ended || ear.aborted), `given up once, with all of them (${how}): ${failed}`);
    subtitles.stop();
  }
  put('performance', performance);
  refuses = false;
}

export async function runSubtitlesTest() {
  const kept = ['SpeechRecognition', 'navigator', 'setTimeout', 'clearTimeout', 'performance'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  try {
    await testWhere();
    const chrome = await browser('Chrome');
    await testLanguages(chrome);
    await testVoices(chrome);
    await testGivesUp(chrome);
  } finally {
    for (const [name, was] of kept) {
      delete globalThis[name];
      if (was) Object.defineProperty(globalThis, name, was);
    }
  }
  console.log('PASS: subtitles (only on the device, languages, who says what, ears opened again and given up)');
}
