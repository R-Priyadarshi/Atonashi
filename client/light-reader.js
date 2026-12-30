/**
 * ATONASHI — Reads the codes another screen flashes (Stage 53).
 *
 * vendor/jsQR.js looks for any code in one picture and gives up on a grainy or slightly soft one,
 * which is what most webcams make. This reader knows more: the code is one of a few sizes, it lies
 * almost where it lay a thirtieth of a second ago, and it has marks in known places all over. Each
 * mark is found on its own, so the code is read where it is, tilted and seen through a bent lens.
 */

import { CodeKind, LOGS, POWERS, times } from './light-code.js';

// Tiles across the shorter side, for what counts as dark; less contrast than this is a blank wall.
const TILES = 40;
const LEAST_CONTRAST = 32;
// How much a place must look like a mark, from 0 to 1: a blurred one still does, chance does not.
const ALIKE = 0.62;

/* ---------- The three large corners ---------- */

// Dark or light, by what is midway between the darkest and the lightest nearby.
function darkOf(gray, width, height) {
  const step = Math.max(6, Math.round(Math.min(width, height) / TILES));
  const cols = Math.ceil(width / step);
  const rows = Math.ceil(height / step);
  let low = new Uint8Array(cols * rows).fill(255);
  let high = new Uint8Array(cols * rows);
  for (let y = 1; y < height; y += 2) {
    for (let x = 1, at = y * width + 1; x < width; x += 2, at += 2) {
      // Four together, so that a grain is not taken for the darkest.
      const v = gray[at] + gray[at - 1] + gray[at - width] + gray[at - width - 1] >> 2;
      const tile = Math.floor(y / step) * cols + Math.floor(x / step);
      if (v < low[tile]) low[tile] = v;
      if (v > high[tile]) high[tile] = v;
    }
  }
  const spread = (from, better) => {
    let plane = from;
    for (const by of [1, cols]) {
      const next = plane.slice();
      for (let i = 0; i < plane.length; i += 1) {
        for (const d of [-2, -1, 1, 2]) {
          const k = i + d * by;
          if (k < 0 || k >= plane.length || (by === 1 && Math.floor(k / cols) !== Math.floor(i / cols))) continue;
          if (better(plane[k], next[i])) next[i] = plane[k];
        }
      }
      plane = next;
    }
    return plane;
  };
  low = spread(low, (a, b) => a < b);
  high = spread(high, (a, b) => a > b);
  const middle = low.map((v, i) => (high[i] - v < LEAST_CONTRAST ? 0 : v + high[i] >> 1));
  const dark = new Uint8Array(width * height);
  for (let y = 0, at = 0; y < height; y += 1) {
    const row = Math.floor(y / step) * cols;
    for (let x = 0; x < width; x += 1, at += 1) dark[at] = gray[at] < middle[row + Math.floor(x / step)] ? 1 : 0;
  }
  return dark;
}

// A line through a corner's middle is dark, light, dark, light, dark, as 1 : 1 : 3 : 1 : 1.
function inProportion([a, b, c, d, e]) {
  const unit = (a + b + c + d + e) / 7;
  const slack = unit * 0.6;
  return unit >= 1.4 && [a, b, d, e].every((run) => Math.abs(run - unit) < slack) && Math.abs(c - 3 * unit) < 2 * slack;
}

function cornersIn(dark, width, height) {
  // The same proportion along a line through (x, y): where its middle is, from there, and a unit.
  const across = (x, y, step, most) => {
    const at = y * width + x;
    const room = [step === 1 ? x : y, step === 1 ? width - 1 - x : height - 1 - y];
    const [before, after] = [-step, step].map((by, k) => {
      const runs = [0, 0, 0];
      let i = 0;
      for (let ring = 0; ring < 3; ring += 1) {
        for (; i <= room[k] && dark[at + i * by] === (ring === 1 ? 0 : 1); i += 1) runs[ring] += 1;
        if (runs[ring] > most) return null;
      }
      return runs;
    });
    if (!before || !after) return null;
    const runs = [before[2], before[1], before[0] + after[0] - 1, after[1], after[2]];
    return inProportion(runs) ? { shift: (after[0] - before[0]) / 2, unit: runs.reduce((sum, run) => sum + run, 0) / 7 } : null;
  };
  const found = [];
  const edges = [];
  for (let y = 1; y < height; y += 2) {
    edges.length = 0;
    for (let x = 0, at = y * width, was = 0; x <= width; x += 1, at += 1) {
      const is = x < width ? dark[at] : 0;
      if (is === was) continue;
      was = is;
      edges.push(x);
      if (is || edges.length < 6) continue;
      const e = edges.slice(-6);
      if (!inProportion([e[1] - e[0], e[2] - e[1], e[3] - e[2], e[4] - e[3], e[5] - e[4]])) continue;
      const unit = (e[5] - e[0]) / 7;
      const mx = e[2] + e[3] - 1 >> 1;
      const down = across(mx, y, width, unit * 5);
      if (!down || down.unit > unit * 1.8 || down.unit < unit / 1.8) continue;
      const my = Math.round(y + down.shift);
      const level = dark[my * width + mx] ? across(mx, my, 1, unit * 5) : null;
      if (!level) continue;
      const one = { x: mx + level.shift, y: my, unit: (level.unit + down.unit) / 2, n: 1 };
      const same = found.find((other) => Math.hypot(other.x - one.x, other.y - one.y) < 2 * other.unit);
      if (!same) found.push(one);
      else {
        for (const key of ['x', 'y', 'unit']) same[key] = (same[key] * same.n + one[key]) / (same.n + 1);
        same.n += 1;
      }
    }
  }
  return found.sort((a, b) => b.n - a.n).slice(0, 12);
}

// The three that are the corners of a code of one of `kinds`: the one between, the one along its
// top and the one down its side. They were met on more lines than what only looks like a corner.
function threeOf(found, kinds) {
  let best = null;
  for (const a of found) {
    for (const b of found) {
      for (const c of found) {
        const [bx, by, cx, cy] = [b.x - a.x, b.y - a.y, c.x - a.x, c.y - a.y];
        const turn = bx * cy - by * cx;
        if (a === b || a === c || turn <= 0) continue;
        const [top, side] = [Math.hypot(bx, by), Math.hypot(cx, cy)];
        const units = [a.unit, b.unit, c.unit];
        if (Math.max(top, side) > 1.6 * Math.min(top, side) || Math.max(...units) > 1.7 * Math.min(...units)) continue;
        const wrong = Math.abs(bx * cx + by * cy) / (top * side) + Math.abs(top - side) / (top + side);
        const span = 1.5 * (top + side) / (a.unit + b.unit + c.unit);
        const far = (kind) => Math.abs(Math.log(span / (kind.size - 7)));
        const kind = kinds.reduce((one, other) => (far(other) < far(one) ? other : one));
        const merit = (a.n + b.n + c.n) * (1 - wrong);
        if (wrong < 0.6 && far(kind) < 0.22 && (!best || merit > best.merit)) best = { merit, kind, three: [a, b, c] };
      }
    }
  }
  return best;
}

/* ---------- How the code lies in the picture ---------- */

/** Where each module is, from places that are known: a tilted plane that fits them all best. */
class Lie {
  constructor(size, scale) {
    this.size = size;
    this.scale = scale;
    this.places = [];
  }

  add(u, v, x, y) {
    this.places.push([u / this.size - 0.5, v / this.size - 0.5, x / this.scale, y / this.scale]);
  }

  fit() {
    // Least squares for the eight numbers of the plane; without a hint of it, it is not tilted.
    const m = Array.from({ length: 8 }, (_, i) => new Float64Array(9).fill(0).map((__, k) => (i === k && i > 5 ? 1e-5 : 0)));
    const take = (row, value) => {
      for (let i = 0; i < 8; i += 1) {
        if (!row[i]) continue;
        for (let k = 0; k < 8; k += 1) m[i][k] += row[i] * row[k];
        m[i][8] += row[i] * value;
      }
    };
    for (const [u, v, x, y] of this.places) {
      take([u, v, 1, 0, 0, 0, -u * x, -v * x], x);
      take([0, 0, 0, u, v, 1, -u * y, -v * y], y);
    }
    for (let i = 0; i < 8; i += 1) {
      let p = i;
      for (let k = i + 1; k < 8; k += 1) if (Math.abs(m[k][i]) > Math.abs(m[p][i])) p = k;
      if (Math.abs(m[p][i]) < 1e-12) return false;
      [m[i], m[p]] = [m[p], m[i]];
      for (let k = 0; k < 8; k += 1) {
        if (k === i) continue;
        const by = m[k][i] / m[i][i];
        if (by) for (let j = i; j < 9; j += 1) m[k][j] -= by * m[i][j];
      }
    }
    this.h = m.map((row, i) => row[8] / row[i]);
    return true;
  }

  at(u, v) {
    const [a, b, c, d, e, f, g, h] = this.h;
    const p = u / this.size - 0.5;
    const q = v / this.size - 0.5;
    const w = (g * p + h * q + 1) / this.scale;
    return [(a * p + b * q + c) / w, (d * p + e * q + f) / w];
  }
}

/* ---------- What the modules say ---------- */

// Puts a block right from its check bytes, where bytes at the places in `weak` may be wrong and
// others too, as far as the check bytes reach: twice the others and the weak ones together.
function repair(part, check, weak) {
  const n = part.length;
  const signs = new Uint8Array(check);
  for (let i = 0; i < check; i += 1) {
    let sum = 0;
    for (let k = 0; k < n; k += 1) sum = (sum ? POWERS[LOGS[sum] + i] : 0) ^ part[k];
    signs[i] = sum;
  }
  if (signs.every((v) => v === 0)) return true;
  // Berlekamp and Massey: a polynomial that is zero at every wrong place.
  let where = new Uint8Array(check + 1);
  where[0] = 1;
  for (const place of weak) for (let k = check; k > 0; k -= 1) where[k] ^= times(where[k - 1], POWERS[n - 1 - place]);
  let old = where.slice();
  let length = weak.length;
  for (let r = weak.length; r < check; r += 1) {
    let off = 0;
    for (let k = 0; k <= Math.min(r, length); k += 1) off ^= times(where[k], signs[r - k]);
    old.copyWithin(1, 0);
    old[0] = 0;
    if (!off) continue;
    const next = where.map((v, k) => v ^ times(off, old[k]));
    if (2 * length <= r + weak.length) {
      old = where.map((v) => times(v, POWERS[255 - LOGS[off]]));
      length = r + 1 + weak.length - length;
    }
    where = next;
  }
  if (length > check || where.findLastIndex((v) => v !== 0) !== length) return false;
  // Forney: by how much each is wrong.
  const much = new Uint8Array(check);
  for (let i = 0; i < check; i += 1) for (let k = 0; k <= Math.min(i, length); k += 1) much[i] ^= times(where[k], signs[i - k]);
  const value = (poly, log, step = 1, from = 0) => {
    let sum = 0;
    for (let k = from; k < poly.length; k += step) if (poly[k]) sum ^= POWERS[(LOGS[poly[k]] + (k - from) * log) % 255];
    return sum;
  };
  let wrong = 0;
  for (let k = 0; k < n; k += 1) {
    const log = (255 - (n - 1 - k) % 255) % 255;
    if (value(where, log)) continue;
    const slope = value(where, log, 2, 1);
    if (!slope) return false;
    wrong += 1;
    const by = value(much, log);
    if (by) part[k] ^= POWERS[(LOGS[by] + 255 - LOGS[slope] + n - 1 - k) % 255];
  }
  return wrong === length;
}

// The letters in a code's data, as places in the alphabet of 45, or null.
function lettersIn(data) {
  let at = 0;
  const take = (bits) => {
    let value = 0;
    for (let i = 0; i < bits; i += 1, at += 1) value = value << 1 | (data[at >> 3] >> 7 - (at & 7) & 1);
    return value;
  };
  if (take(4) !== 2) return null;
  const count = take(11);
  if (15 + Math.floor(count / 2) * 11 + count % 2 * 6 > data.length * 8) return null;
  const letters = [];
  while (letters.length + 1 < count) {
    const two = take(11);
    letters.push(Math.floor(two / 45), two % 45);
  }
  if (letters.length < count) letters.push(take(6));
  return letters.every((v) => v < 45) ? letters : null;
}

// Every block put right, first from the check bytes alone, then giving up the bytes whose modules
// were hardest to tell; `shades` is above zero where a module is darker than those round it.
function dataIn(kind, shades) {
  const { path, empty, deal, blocks, check, room } = kind;
  const parts = blocks.map((n) => new Uint8Array(n + check));
  const doubts = blocks.map((n) => new Float32Array(n + check));
  deal.forEach(([k, i], at) => {
    let byte = 0;
    let least = Infinity;
    for (let bit = at * 8; bit < at * 8 + 8; bit += 1) {
      const shade = shades[path[bit]];
      byte = byte << 1 | (shade > 0 ? 1 : 0) ^ empty[path[bit]];
      least = Math.min(least, Math.abs(shade));
    }
    parts[k][i] = byte;
    doubts[k][i] = least;
  });
  const data = new Uint8Array(room);
  let from = 0;
  for (const [k, part] of parts.entries()) {
    const weakest = Array.from(part.keys()).sort((a, b) => doubts[k][a] - doubts[k][b]);
    const right = [0, 0.5, 0.75].some((share) => {
      const tried = part.slice();
      if (!repair(tried, check, weakest.slice(0, Math.floor(check * share)))) return false;
      data.set(tried.subarray(0, blocks[k]), from);
      return true;
    });
    if (!right) return null;
    from += blocks[k];
  }
  return data;
}

// How much darker each module is than those round it, freed of what its neighbours spill on it:
// the softer the picture, the more. `spill` is how much of that to each of the four beside it.
function shadesOf(cells, size, spill) {
  const crisp = new Float32Array(size * size);
  for (let v = 0, at = 0; v < size; v += 1) {
    for (let u = 0; u < size; u += 1, at += 1) {
      const here = cells[at];
      const sides = (u ? cells[at - 1] : here) + (u < size - 1 ? cells[at + 1] : here) + (v ? cells[at - size] : here) + (v < size - 1 ? cells[at + size] : here);
      crisp[at] = here * (1 + 4 * spill) - sides * spill;
    }
  }
  // The mean of the modules round each, from sums of everything above and to the left.
  const sums = new Float64Array((size + 1) ** 2);
  for (let v = 0; v < size; v += 1) {
    let row = 0;
    for (let u = 0; u < size; u += 1) {
      row += crisp[v * size + u];
      sums[(v + 1) * (size + 1) + u + 1] = sums[v * (size + 1) + u + 1] + row;
    }
  }
  const shades = new Float32Array(size * size);
  for (let v = 0; v < size; v += 1) {
    const [t, b] = [Math.max(0, v - 5), Math.min(size, v + 6)];
    for (let u = 0; u < size; u += 1) {
      const [l, r] = [Math.max(0, u - 5), Math.min(size, u + 6)];
      const sum = sums[b * (size + 1) + r] - sums[t * (size + 1) + r] - sums[b * (size + 1) + l] + sums[t * (size + 1) + l];
      shades[v * size + u] = sum / ((b - t) * (r - l)) - crisp[v * size + u];
    }
  }
  return shades;
}

/* ---------- The reader ---------- */

export class CodeReader {
  /** `versions`: the sizes of code that are looked for. */
  constructor(versions) {
    this.kinds = versions.map((version) => new CodeKind(version));
    this.last = null;
  }

  /**
   * Looks for a code in `picture`: { data, width, height } in RGBA, a part of what the camera
   * sees that begins at (x, y) there and is drawn at `scale`. null where there is none; otherwise
   * { corners, size, letters }: where it lies in what the camera sees, how many modules a side it
   * has, and what it says, as places in the alphabet of 45, or null where that could not be read,
   * as in a picture taken while the code changed.
   */
  read({ data, width, height, x = 0, y = 0, scale = 1 }) {
    const gray = new Uint8Array(width * height);
    for (let i = 0, k = 0; i < gray.length; i += 1, k += 4) gray[i] = data[k] + 2 * data[k + 1] + data[k + 2] >> 2;
    const picture = { gray, width, height };
    const { last } = this;
    let lie = null;
    if (last) {
      // Where it lay in the last picture, in this one.
      const by = scale / last.scale;
      const guess = { at: (u, v) => last.lie.at(u, v).map((place, i) => (place - (i ? y - last.y : x - last.x) * last.scale) * by) };
      lie = this.settle(picture, last.lie.kind, guess);
    }
    lie ||= this.search(picture);
    this.last = lie && { lie, x, y, scale };
    if (!lie) return null;
    const { size } = lie.kind;
    const cells = this.cellsOf(picture, lie);
    const said = dataIn(lie.kind, shadesOf(cells, size, 0.15)) || dataIn(lie.kind, shadesOf(cells, size, 0.4));
    return {
      corners: [[0, 0], [size, 0], [size, size], [0, size]].map(([u, v]) => lie.at(u, v)).map(([a, b]) => ({ x: a / scale + x, y: b / scale + y })),
      size,
      letters: said && lettersIn(said),
    };
  }

  search(picture) {
    const { gray, width, height } = picture;
    const best = threeOf(cornersIn(darkOf(gray, width, height), width, height), this.kinds);
    if (!best) return null;
    const { kind, three } = best;
    const far = kind.size - 3.5;
    const from = (u, v, x, y) => {
      const lie = new Lie(kind.size, Math.max(width, height));
      [[3.5, 3.5], [far, 3.5], [3.5, far]].forEach((place, i) => lie.add(...place, three[i].x, three[i].y));
      lie.add(u, v, x, y);
      return lie.fit() ? lie : null;
    };
    // A corner that looks smaller is further away: that tells the tilt, and so about where the
    // fourth is. The last mark is there, and it tells the tilt itself.
    const [a, b, c] = three.map(({ unit }) => unit ** (-2 / 3));
    const place = (key) => (b * three[1][key] + c * three[2][key] - a * three[0][key]) / (b + c - a);
    const guess = from(far, far, place('x'), place('y'));
    if (!guess) return null;
    const last = kind.marks.at(-1) + 0.5;
    const mark = this.markAt(gray, width, height, guess, last, last, 2, 8);
    return this.settle(picture, kind, (mark && from(last, last, ...mark)) || guess);
  }

  /**
   * Finds every mark near where `guess` has it: the three large corners and the last mark first,
   * which tell where the others must be. null where too few of them are there.
   */
  settle({ gray, width, height }, kind, guess) {
    const { size, marks } = kind;
    const last = marks.length - 1;
    // [column, row, place, place, how far from its middle to its rim, in modules]
    const wanted = [];
    for (let j = 0; j <= last; j += 1) {
      for (let i = 0; i <= last; i += 1) {
        const ends = [i, j].map((k) => (k === 0 ? 3.5 : size - 3.5));
        const large = i + j === 0 || (i + j === last && i * j === 0);
        if (large) wanted.unshift([i, j, ...ends, 3]);
        else wanted.push([i, j, marks[i] + 0.5, marks[j] + 0.5, 2]);
      }
    }
    wanted.splice(3, 0, wanted.pop());
    const lie = new Lie(size, Math.max(width, height));
    lie.kind = kind;
    lie.off = Array.from({ length: (last + 1) ** 2 }, () => null);
    let view = guess;
    const seen = [];
    for (const [k, [i, j, u, v, rim]] of wanted.entries()) {
      if (k === 3 && seen.length < 3) return null;
      if (k === 4 && seen.length === 4 && lie.fit()) view = lie;
      const mark = this.markAt(gray, width, height, view, u, v, rim, k < 4 ? 3 : 2);
      if (!mark) continue;
      lie.add(u, v, ...mark);
      seen.push([i, j, u, v, mark]);
    }
    if (seen.length < 3 + (wanted.length - 3) * 0.6 || !lie.fit()) return null;
    // What is left between the plane and a mark is the lens; it is spread over what lies between.
    for (const [i, j, u, v, [x, y]] of seen) {
      const at = lie.at(u, v);
      lie.off[j * (last + 1) + i] = [x - at[0], y - at[1]];
    }
    return lie;
  }

  // The best place for a mark within `reach` modules of where it should be, or null.
  markAt(gray, width, height, view, u, v, rim, reach) {
    const here = view.at(u, v);
    const right = view.at(u + 1, v);
    const down = view.at(u, v + 1);
    const [ax, ay, bx, by] = [right[0] - here[0], right[1] - here[1], down[0] - here[0], down[1] - here[1]];
    const points = [];
    for (let j = -rim; j <= rim; j += 1) {
      for (let i = -rim; i <= rim; i += 1) points.push([i * ax + j * bx, i * ay + j * by, Math.max(Math.abs(i), Math.abs(j)) === rim - 1]);
    }
    const lights = points.filter(([, , light]) => light).length;
    const even = Math.sqrt(lights * (points.length - lights));
    // How much what is seen there goes with the mark's light and dark, however faint it is.
    const alike = (x, y) => {
      let light = 0;
      let sum = 0;
      let squares = 0;
      for (const [dx, dy, isLight] of points) {
        const [px, py] = [Math.round(x + dx), Math.round(y + dy)];
        if (px < 0 || py < 0 || px >= width || py >= height) return 0;
        const v = gray[py * width + px];
        if (isLight) light += v;
        sum += v;
        squares += v * v;
      }
      const n = points.length;
      const spread = Math.sqrt(Math.max(0, squares * n - sum * sum));
      return spread < n * LEAST_CONTRAST / 4 ? 0 : (light * n - sum * lights) / (even * spread);
    };
    let best = { x: here[0], y: here[1], alike: 0 };
    for (let step = 0.5, span = reach; step > 0.1; span = step, step /= 2) {
      const from = best;
      for (let j = -span; j <= span; j += step) {
        for (let i = -span; i <= span; i += step) {
          const [x, y] = [from.x + i * ax + j * bx, from.y + i * ay + j * by];
          const one = alike(x, y);
          if (one > best.alike) best = { x, y, alike: one };
        }
      }
    }
    return best.alike > ALIKE ? [best.x, best.y] : null;
  }

  // How light each module is in the picture.
  cellsOf({ gray, width, height }, lie) {
    const { size, marks } = lie.kind;
    const n = marks.length;
    // A mark that was not found is bent as the others are on average.
    const known = lie.off.filter(Boolean);
    const mean = [0, 1].map((k) => known.reduce((sum, off) => sum + off[k], 0) / known.length);
    const off = lie.off.map((v) => v || mean);
    const cells = new Float32Array(size * size);
    const [mx, my] = lie.at(size / 2, size / 2);
    const [rx, ry] = lie.at(size / 2 + 0.24, size / 2);
    const [dx, dy] = lie.at(size / 2, size / 2 + 0.24);
    const spots = [[0, 0], [0, 0], [rx - mx, ry - my], [mx - rx, my - ry], [dx - mx, dy - my], [mx - dx, my - dy]];
    // Between which two marks a module lies, and how far along.
    const between = Array.from({ length: size }, (_, i) => {
      let k = 0;
      while (k < n - 2 && i > marks[k + 1]) k += 1;
      return [k, Math.min(1.2, Math.max(-0.2, (i - marks[k]) / (marks[k + 1] - marks[k])))];
    });
    for (let v = 0; v < size; v += 1) {
      const [j, q] = between[v];
      for (let u = 0; u < size; u += 1) {
        const [i, p] = between[u];
        const [a, b, c, d] = [off[j * n + i], off[j * n + i + 1], off[(j + 1) * n + i], off[(j + 1) * n + i + 1]];
        const at = lie.at(u + 0.5, v + 0.5);
        const x = at[0] + (a[0] * (1 - p) + b[0] * p) * (1 - q) + (c[0] * (1 - p) + d[0] * p) * q;
        const y = at[1] + (a[1] * (1 - p) + b[1] * p) * (1 - q) + (c[1] * (1 - p) + d[1] * p) * q;
        let sum = 0;
        for (const [sx, sy] of spots) {
          const px = Math.min(width - 1, Math.max(0, Math.round(x + sx)));
          const py = Math.min(height - 1, Math.max(0, Math.round(y + sy)));
          sum += gray[py * width + px];
        }
        cells[v * size + u] = sum / spots.length;
      }
    }
    return cells;
  }
}
