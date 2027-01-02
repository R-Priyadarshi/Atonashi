/**
 * A part that is fetched later is fetched once, and again only when it was lost.
 */

import { fetchedOnce } from '../fetched-later.js';

function equal(got, want, what) {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
}

export async function runFetchedLaterTest() {
  const asked = [];
  let there = false;
  const fetchPart = fetchedOnce(async (attempt) => {
    asked.push(attempt);
    if (!there) throw new Error('lost');
    return { part: asked.length };
  });
  const said = () => fetchPart().then(() => 'there', (err) => err.message);

  equal(await Promise.all([said(), said()]), ['lost', 'lost'], 'two who ask at once');
  equal(asked, [''], 'asked for once by both, at its own address');
  equal(await said(), 'lost', 'asked for again and lost again');
  there = true;
  const [first, second] = [await fetchPart(), await fetchPart()];
  equal(asked, ['', '?attempt=1', '?attempt=2'], 'each time at an address of its own, and not again once it is there');
  equal(first === second && first.part, 3, 'everyone gets the same');

  console.log('PASS: what is fetched later is fetched once, and again at a new address when it was lost');
}
