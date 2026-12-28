/**
 * ATONASHI — Seven words among three people (Stage 52)
 *
 * COVERS:
 * 1. The prime is one, and the first above all that seven words can say.
 * 2. Any two of the three, in either order, give the seven words back; the smallest and the
 *    largest words there are too.
 * 3. One share alone says nothing: with every secret it is spread evenly over the whole range,
 *    and a new split of the same words gives other shares.
 * 4. The same person twice, or shares of two splits, never give the words.
 * 5. A wrong word and two words that changed places are noticed, nearly always.
 */

import { PEOPLE, SHARE_WORDS, joinShares, readShare, splitWords } from '../split-words.js';
import { SEAL_WORDS, isSealWords, makeSealWords } from '../sealed.js';
import { WORDS } from '../spoken-code.js';

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

const MOST = BigInt(WORDS.length) ** BigInt(SEAL_WORDS);
const PRIME = MOST + 25n;
const PAIRS = [[0, 1], [0, 2], [1, 2], [1, 0], [2, 0], [2, 1]];

function power(base, exponent, modulus) {
  let result = 1n;
  let b = base % modulus;
  for (let e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * b) % modulus;
    b = (b * b) % modulus;
  }
  return result;
}

// Miller and Rabin's test. With these twelve bases it is a proof for numbers below 3.18e23
// (Sorenson and Webster, 2015).
function isPrime(n) {
  const bases = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n];
  if (bases.some((p) => n % p === 0n)) return bases.includes(n);
  let d = n - 1n;
  let twos = 0;
  for (; d % 2n === 0n; d /= 2n) twos += 1;
  return bases.every((base) => {
    let x = power(base, d, n);
    if (x === 1n || x === n - 1n) return true;
    for (let i = 1; i < twos; i++) {
      x = (x * x) % n;
      if (x === n - 1n) return true;
    }
    return false;
  });
}

function testPrime() {
  let first = MOST;
  while (!isPrime(first)) first += 1n;
  assert(first === PRIME, `the first prime above seven words is 1296^7 + ${first - MOST}`);
}

function testAnyTwo() {
  const smallest = Array(SEAL_WORDS).fill(WORDS[0]);
  const largest = Array(SEAL_WORDS).fill(WORDS[WORDS.length - 1]);
  const secrets = [smallest, largest, ...Array.from({ length: 400 }, makeSealWords)];
  for (const words of secrets) {
    const shares = splitWords(words);
    assert(shares.length === PEOPLE && shares.every((s) => s.length === SHARE_WORDS), 'three people with eight words each');
    const read = shares.map(readShare);
    read.forEach((share, i) => assert(share && share.person === i + 1, `share ${i + 1} says whose it is`));
    // With another modulus than a prime one person's share could tell something of the words.
    assert((read[0].y - 2n * read[1].y + read[2].y) % PRIME === 0n, 'the three shares are on one line, modulo the prime');
    for (const [a, b] of PAIRS) {
      const joined = joinShares(read[a], read[b]);
      assert(isSealWords(joined) && joined.join(' ') === words.join(' '), `people ${a + 1} and ${b + 1} get the words back`);
    }
  }
}

// How far the shares of one person are from being spread evenly: the largest gap between what
// is seen and what an even spread gives (Kolmogorov and Smirnov).
function unevenness(words, person) {
  const at = Array.from({ length: 800 }, () => Number(readShare(splitWords(words)[person]).y * 1000000n / PRIME) / 1e6).sort((a, b) => a - b);
  return at.reduce((worst, y, i) => Math.max(worst, Math.abs(y - (i + 0.5) / at.length)), 0) * Math.sqrt(at.length);
}

function testOneAlone() {
  for (const words of [Array(SEAL_WORDS).fill(WORDS[0]), Array(SEAL_WORDS).fill(WORDS[WORDS.length - 1]), makeSealWords()]) {
    for (let person = 0; person < PEOPLE; person++) {
      // Above 3 once in thirty million times for an even spread.
      const far = unevenness(words, person);
      assert(far < 3, `the share of person ${person + 1} is spread evenly (${far.toFixed(2)})`);
    }
    const [one] = splitWords(words);
    const [again] = splitWords(words);
    assert(one.join(' ') !== again.join(' '), 'a new split gives other shares');
  }
}

function testWrongPairs() {
  for (let i = 0; i < 200; i++) {
    const words = makeSealWords();
    const first = splitWords(words).map(readShare);
    const second = splitWords(words).map(readShare);
    assert(joinShares(first[0], first[0]) === null, 'the same person twice gives nothing');
    assert(joinShares(first[1], second[1]) === null, 'nor the same person of two splits');
    const mixed = joinShares(first[0], second[1]);
    assert(!mixed || mixed.join(' ') !== words.join(' '), 'shares of two splits do not give the words');
  }
}

function testSlips() {
  let slips = 0;
  let noticed = 0;
  for (let i = 0; i < 400; i++) {
    const share = splitWords(makeSealWords())[i % PEOPLE];
    for (let place = 0; place < SHARE_WORDS; place++) {
      const wrong = share.slice();
      while (wrong[place] === share[place]) wrong[place] = WORDS[Math.floor(Math.random() * WORDS.length)];
      const swapped = share.slice();
      const next = (place + 1 + Math.floor(Math.random() * (SHARE_WORDS - 1))) % SHARE_WORDS;
      [swapped[place], swapped[next]] = [swapped[next], swapped[place]];
      for (const typed of [wrong, swapped]) {
        if (typed.join(' ') === share.join(' ')) continue;
        slips += 1;
        if (!readShare(typed)) noticed += 1;
      }
    }
  }
  assert(noticed / slips > 0.99, `slips are noticed (${noticed} of ${slips})`);
}

export async function runSplitWordsTest() {
  testPrime();
  testAnyTwo();
  testOneAlone();
  testWrongPairs();
  testSlips();
  console.log('PASS: seven words among three people (any two, never one)');
}
