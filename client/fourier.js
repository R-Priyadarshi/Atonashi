/**
 * ATONASHI — The Fourier transform (Stage 52), for what listens to a sound (howl.js) and what makes
 * another of it (disguise.js).
 */

const SIZE = 8192;
const turns = Float64Array.from({ length: SIZE / 2 }, (_, i) => (2 * Math.PI * i) / SIZE);
const COS = turns.map(Math.cos);
const SIN = turns.map(Math.sin);

/** Of these values, a power of two of them and no more than 8192, in place. */
export function transform(re, im) {
  const size = re.length;
  for (let i = 1, j = 0; i < size; i += 1) {
    let bit = size >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let half = 1; half < size; half *= 2) {
    for (let k = 0; k < half; k += 1) {
      const c = COS[(k * SIZE) / 2 / half];
      const s = SIN[(k * SIZE) / 2 / half];
      for (let a = k; a < size; a += 2 * half) {
        const b = a + half;
        const x = re[b] * c + im[b] * s;
        const y = im[b] * c - re[b] * s;
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
    }
  }
}
