/**
 * ATONASHI — Draws QR codes that flash by (Stage 53).
 *
 * vendor/qrcode-generator.js tries eight masks for every code, which no phone does ten times a
 * second. Codes sent by light are all of one size, so all that is not data is worked out once: the
 * patterns every reader looks for, and where each bit goes. A code then takes about a millisecond.
 *
 * ISO/IEC 18004, level L, letters and digits, always the same mask.
 */

// size: modules a side. check: check bytes of each block. blocks: data bytes of each.
const block = (n, size) => Array(n).fill(size);
const KINDS = Object.freeze({
  10: { size: 57, check: 18, blocks: [...block(2, 68), ...block(2, 69)], marks: [6, 28, 50] },
  13: { size: 69, check: 26, blocks: block(4, 107), marks: [6, 34, 62] },
  17: { size: 85, check: 28, blocks: [...block(1, 107), ...block(5, 108)], marks: [6, 30, 54, 78] },
  20: { size: 97, check: 28, blocks: [...block(3, 107), ...block(5, 108)], marks: [6, 34, 62, 90] },
  25: { size: 117, check: 26, blocks: [...block(8, 106), ...block(4, 107)], marks: [6, 32, 58, 84, 110] },
});
const MASK = 3;
const masked = (x, y) => (x + y) % 3 === 0;

/** Powers and logarithms of 2 in the field of 256 elements that the check bytes are made in. */
export const POWERS = new Uint8Array(510);
export const LOGS = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i += 1) {
  POWERS[i] = POWERS[i + 255] = x;
  LOGS[x] = i;
  x = x << 1 ^ (x > 127 ? 0x11d : 0);
}
export const times = (a, b) => (a && b ? POWERS[LOGS[a] + LOGS[b]] : 0);

// What the check bytes are divided by, without its leading 1.
function divisor(degree) {
  let made = [1];
  for (let i = 0; i < degree; i += 1) made = [...made, 0].map((v, k) => v ^ times(made[k - 1] || 0, POWERS[i]));
  return made.slice(1);
}

// `value` with the rest of its division by `by` behind it, as the size and the mask are written.
function withRest(value, by, bits) {
  let rest = value << bits;
  for (let i = 31 - Math.clz32(rest); i >= bits; i -= 1) if (rest >> i & 1) rest ^= by << i - bits;
  return value << bits | rest;
}

export class CodeKind {
  constructor(version) {
    const { size, check, blocks, marks } = KINDS[version];
    this.size = size;
    this.check = check;
    this.blocks = blocks;
    this.marks = marks;
    this.room = blocks.reduce((sum, n) => sum + n, 0);
    this.divisor = divisor(check);
    // All blocks are dealt out in turn, a byte of each: [block, place in it] of every byte.
    this.deal = [];
    const round = (i) => blocks.forEach((n, k) => { if (i < n) this.deal.push([k, i]); });
    for (let i = 0; i < blocks.at(-1); i += 1) round(i);
    for (let i = 0; i < check; i += 1) blocks.forEach((n, k) => this.deal.push([k, n + i]));
    // Every module: 1 is dark, 2 is one the data goes into.
    this.empty = new Uint8Array(size * size).fill(2);
    const set = (x, y, dark) => { this.empty[y * size + x] = dark ? 1 : 0; };

    // The three corners, with the light line round them, and the smaller marks.
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
      for (let y = Math.max(0, cy - 4); y <= Math.min(size - 1, cy + 4); y += 1) {
        for (let x = Math.max(0, cx - 4); x <= Math.min(size - 1, cx + 4); x += 1) {
          set(x, y, ![2, 4].includes(Math.max(Math.abs(x - cx), Math.abs(y - cy))));
        }
      }
    }
    const last = marks.at(-1);
    for (const cy of marks) {
      for (const cx of marks) {
        if ((cx === 6 && (cy === 6 || cy === last)) || (cx === last && cy === 6)) continue;
        for (let y = -2; y <= 2; y += 1) for (let x = -2; x <= 2; x += 1) set(cx + x, cy + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
      }
    }
    for (let i = 8; i < size - 8; i += 1) {
      set(i, 6, i % 2 === 0);
      set(6, i, i % 2 === 0);
    }
    // The level and the mask, twice; the one module that is always dark; the size, twice.
    const form = withRest(1 << 3 | MASK, 0x537, 10) ^ 0x5412;
    for (let i = 0; i < 15; i += 1) {
      const dark = form >> i & 1;
      set(8, i < 6 ? i : i < 8 ? i + 1 : size - 15 + i, dark);
      set(i < 8 ? size - 1 - i : i < 9 ? 7 : 14 - i, 8, dark);
    }
    set(8, size - 8, 1);
    const wide = withRest(version, 0x1f25, 12);
    for (let i = 0; i < 18; i += 1) {
      const across = size - 11 + i % 3;
      const down = Math.floor(i / 3);
      set(across, down, wide >> i & 1);
      set(down, across, wide >> i & 1);
    }

    // The data runs up and down in columns of two, from the lower right.
    this.path = [];
    for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
      if (right === 6) right = 5;
      for (let i = 0; i < size; i += 1) {
        const y = up ? size - 1 - i : i;
        for (const x of [right, right - 1]) if (this.empty[y * size + x] === 2) this.path.push(y * size + x);
      }
    }
    // An empty code already has the mask, which a dark bit turns round.
    for (const at of this.path) this.empty[at] = masked(at % size, Math.floor(at / size)) ? 1 : 0;
  }

  /** The code for `letters`, places in the alphabet of 45: a byte for each module, 1 where dark. */
  draw(letters) {
    const { size, check, blocks, room, path } = this;
    const data = new Uint8Array(room);
    let at = 0;
    const put = (value, bits) => {
      for (let i = bits - 1; i >= 0; i -= 1, at += 1) if (value >> i & 1) data[at >> 3] |= 128 >> (at & 7);
    };
    put(2, 4);
    put(letters.length, 11);
    for (let i = 0; i + 1 < letters.length; i += 2) put(letters[i] * 45 + letters[i + 1], 11);
    if (letters.length % 2) put(letters.at(-1), 6);
    if (at > room * 8) throw new RangeError('Too long for this code');
    for (let i = Math.ceil(Math.min(at + 4, room * 8) / 8), pad = 0xec; i < room; i += 1, pad ^= 0xec ^ 0x11) data[i] = pad;

    // Each block with its check bytes.
    const parts = [];
    let from = 0;
    for (const n of blocks) {
      const part = new Uint8Array(n + check);
      part.set(data.subarray(from, from + n));
      const rest = new Uint8Array(n + check);
      rest.set(part);
      for (let i = 0; i < n; i += 1) if (rest[i]) for (let k = 0; k < check; k += 1) rest[i + 1 + k] ^= times(this.divisor[k], rest[i]);
      part.set(rest.subarray(n), n);
      parts.push(part);
      from += n;
    }
    const cells = this.empty.slice();
    let bit = 0;
    for (const [k, i] of this.deal) for (let b = 7; b >= 0; b -= 1, bit += 1) cells[path[bit]] ^= parts[k][i] >> b & 1;
    return { cells, size };
  }
}
