/**
 * ATONASHI — Work done beside the page (Stage 53, client/helper.js)
 *
 * COVERS:
 * 1. Jobs go to the worker and each answer comes back to its own job, in whatever order; what goes
 *    wrong with one is told to that one.
 * 2. Where a browser starts no worker, or one that cannot be fetched, the page does the same work.
 * 3. One that stops later leaves no job waiting for ever, and the next is done by the page.
 * 4. The worker's side: an answer with its job's number and what is handed over, or why there is none.
 */

import { Helper, answer } from '../helper.js';

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

const refusal = (promise) => promise.then(() => '', (err) => err.message);

// A worker that is told by hand when to answer.
class Played {
  constructor() { this.sent = []; }

  postMessage(message, moved) { this.sent.push({ ...message, moved }); }

  reply(id, answered, error) { this.onmessage({ data: { id, answer: answered, error } }); }
}

const inPage = { calls: 0 };
const work = async ({ what }) => { inPage.calls += 1; return { answer: `${what} by the page` }; };

async function testWorker() {
  const worker = new Played();
  const helper = new Helper(() => worker, work);
  assert(worker.sent.length === 1, 'an empty job finds out whether it runs');
  const [first, second, third] = ['a', 'b', 'c'].map((what) => helper.do({ what }));
  await Promise.resolve();
  assert(worker.sent.length === 1, 'nothing is given to it before that');
  worker.reply(1);
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  assert(worker.sent.slice(1).map((job) => job.what).join('') === 'abc', 'then all that waited');
  const [a, b, c] = worker.sent.slice(1).map((job) => job.id);
  worker.reply(c, 'C');
  worker.reply(b, undefined, 'no such picture');
  worker.reply(a, 'A');
  assert(await first === 'A' && await third === 'C', 'each answer to its own job');
  assert(await refusal(second) === 'no such picture', 'and what went wrong to the one it went wrong with');
  worker.reply(99, 'late');
  assert(!helper.waiting.size, 'and nothing of them is kept');

  const picture = { data: new Uint8ClampedArray(8) };
  const seen = helper.do({ what: 'look', picture });
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  assert(worker.sent.at(-1).moved[0] === picture.data.buffer, 'a picture is handed over, not copied');
  const waiting = refusal(seen);
  worker.onerror();
  assert(await waiting === 'The worker stopped', 'one that stops leaves nobody waiting');
  assert(await helper.do({ what: 'd' }) === 'd by the page', 'and the page does the next');
}

async function testNone() {
  inPage.calls = 0;
  const none = new Helper(() => { throw new Error('refused'); }, work);
  assert(await none.do({ what: 'x' }) === 'x by the page', 'a browser that starts none');
  const worker = new Played();
  const lost = new Helper(() => worker, work);
  const job = lost.do({ what: 'y' });
  worker.onerror();
  assert(await job === 'y by the page' && inPage.calls === 2, 'one whose file never came');
}

async function testWorkersSide() {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'self');
  const out = [];
  Object.defineProperty(globalThis, 'self', { value: { postMessage: (message, moved) => out.push([message, moved]) }, configurable: true });
  try {
    const buffer = new ArrayBuffer(4);
    answer(async ({ what }) => {
      if (what === 'bad') throw new TypeError('not a picture');
      return { answer: what, moved: what === 'big' ? [buffer] : undefined };
    });
    for (const [id, what] of [[1, undefined], [2, 'big'], [3, 'bad']]) await globalThis.self.onmessage({ data: { id, what } });
    assert(out[0][0].id === 1 && !('error' in out[0][0]), 'the empty job is answered');
    assert(out[1][0].answer === 'big' && out[1][1][0] === buffer, 'the answer, with what is handed over');
    assert(out[2][0].id === 3 && out[2][0].error === 'not a picture', 'or why there is none');
  } finally {
    delete globalThis.self;
    if (was) Object.defineProperty(globalThis, 'self', was);
  }
}

export async function runHelperTest() {
  await testWorker();
  await testNone();
  await testWorkersSide();
  console.log('PASS: work beside the page (each answer to its job, none started, one that stops)');
}
