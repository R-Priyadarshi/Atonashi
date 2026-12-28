/**
 * ATONASHI — Seven words among three people (Stage 52)
 *
 * The seven words of a sealed file or note, split so that any two of three people can open it
 * together and one alone learns nothing about them. This is Shamir's way (1979): the words are
 * a number S, and each person holds one point, at x = 1, 2 or 3, of the line y = S + A·x, in
 * whole numbers modulo a prime. A is drawn here for each split and kept nowhere. Two points
 * give the line back, and with it S; one point lies on a line through every S there is, each as
 * likely as the next. The sealed file itself is the same either way.
 *
 * A point is written as eight words. The prime is the first one above all that seven words can
 * say, and the room in the eighth says whose point it is and catches a slip: the words are the
 * number N = y + PRIME · (x − 1 + 3 · c), with the first c that makes N divisible by CHECK. One
 * wrong word, or two that changed places, is noticed all but about once in four hundred times,
 * and what a slip gives opens nothing anyway.
 */

import { SEAL_WORDS } from './sealed.js';
import { WORDS } from './spoken-code.js';

const PEOPLE = 3;
const SHARE_WORDS = SEAL_WORDS + 1;
const BASE = BigInt(WORDS.length);
const MOST = BASE ** BigInt(SEAL_WORDS);
const PRIME = MOST + 25n;
const CHECK = 431n;
const PLACE = new Map(WORDS.map((word, i) => [word, BigInt(i)]));

const toNumber = (words) => words.reduce((n, word) => n * BASE + PLACE.get(word), 0n);

function toWords(number, count) {
  const words = [];
  for (let n = number; words.length < count; n /= BASE) words.unshift(WORDS[Number(n % BASE)]);
  return words;
}

// A number below the prime, each as likely as any other: 73 random bits, drawn again when above.
function draw() {
  let n = 0n;
  for (const byte of crypto.getRandomValues(new Uint8Array(10))) n = n * 256n + BigInt(byte);
  n %= 1n << 73n;
  return n < PRIME ? n : draw();
}

/** The eight words of each of the three people, for these seven. */
function splitWords(words) {
  const secret = toNumber(words);
  const slope = draw();
  return Array.from({ length: PEOPLE }, (_, i) => {
    let n = (secret + slope * BigInt(i + 1)) % PRIME + PRIME * BigInt(i);
    while (n % CHECK) n += PRIME * BigInt(PEOPLE);
    return toWords(n, SHARE_WORDS);
  });
}

/** What one person's eight words say, { person, y }, or null when they do not fit together. */
function readShare(words) {
  const n = toNumber(words);
  if (n % CHECK || n >= PRIME * CHECK * BigInt(PEOPLE)) return null;
  return { person: Number((n / PRIME) % BigInt(PEOPLE)) + 1, y: n % PRIME };
}

/** The seven words that two people's shares give, or null when they give none. */
function joinShares(one, other) {
  const [a, b] = one.person < other.person ? [one, other] : [other, one];
  const apart = b.person - a.person;
  if (!apart) return null;
  let secret = (a.y * BigInt(b.person) - b.y * BigInt(a.person)) % PRIME;
  if (secret < 0n) secret += PRIME;
  // Halved modulo the prime, which is odd: an odd number is made even by adding it.
  if (apart === 2) secret = (secret % 2n ? secret + PRIME : secret) / 2n;
  return secret < MOST ? toWords(secret, SEAL_WORDS) : null;
}

export { PEOPLE, SHARE_WORDS, joinShares, readShare, splitWords };
