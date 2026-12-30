/**
 * ATONASHI — Scanning a paper: the arithmetic (Stage 53).
 *
 * Finds the four corners of a paper in a photo, tells the shape it really has, lays it flat
 * and gives it the look of a page from a scanner. Pixels in, pixels out: it knows no page and
 * keeps nothing, so it runs in a worker (scan-worker.js) and in the tests alike.
 *
 * Corners are { x, y } in the photo's own pixels, in reading order: top left, top right,
 * bottom right, bottom left.
 */

// The edges are looked for in a small copy, where lines of text are too thin to count.
const FIND_SIDE = 320;
// The corners are then set right on a larger one.
const REFINE_SIDE = 1280;
// A page full of print has many lines, and its own faint edges come after them.
const MOST_LINES = 45;
// Enough for a camera that shows where it looks, several times a second.
const QUICK_LINES = 22;
// The longer side of a finished page, 300 dots to the inch on A4.
export const PAGE_SIDE = 3508;
// What a phone's camera sees, where the photo itself does not tell: its focal length, as a
// share of the photo's longer side.
const USUAL_FOCAL = 0.8;
// Width over height, upright. A shape close to one of these is taken for it.
const SHAPES = Object.freeze([
  { name: 'a4', ratio: 210 / 297, points: [595.28, 841.89] },
  { name: 'letter', ratio: 8.5 / 11, points: [612, 792] },
  { name: 'legal', ratio: 8.5 / 14, points: [612, 1008] },
  { name: 'card', ratio: 53.98 / 85.6, points: [153.01, 242.65] },
]);
const SHAPE_SLACK = 0.045;

/** A smaller copy, each of its pixels the average of those it stands for. */
export function shrink({ data, width, height }, side) {
  const scale = Math.min(1, side / Math.max(width, height));
  if (scale === 1) return { data, width, height, scale };
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor((y * height) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / h));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor((x * width) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / w));
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        for (let i = (sy * width + x0) * 4, end = (sy * width + x1) * 4; i < end; i += 4) {
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const o = (y * w + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: w, height: h, scale: w / width };
}

// The largest value within `r` pixels, along the rows and then the columns; with `sign` -1 the
// smallest.
function reach(plane, w, h, r, sign) {
  const line = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let v = -Infinity;
      for (let i = y * w + Math.max(0, x - r), end = y * w + Math.min(w - 1, x + r); i <= end; i += 1) {
        const u = plane[i] * sign;
        if (u > v) v = u;
      }
      line[y * w + x] = v;
    }
  }
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let v = -Infinity;
      for (let i = Math.max(0, y - r) * w + x, end = Math.min(h - 1, y + r) * w + x; i <= end; i += w) if (line[i] > v) v = line[i];
      out[y * w + x] = v * sign;
    }
  }
  return out;
}

// A soft blur, 1-4-6-4-1 both ways.
function soften(plane, w, h) {
  const line = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const at = (v, n) => Math.max(0, Math.min(n - 1, v));
  for (let y = 0; y < h; y += 1) {
    const o = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = o + x;
      line[i] = x > 1 && x < w - 2
        ? (plane[i - 2] + plane[i + 2] + 4 * (plane[i - 1] + plane[i + 1]) + 6 * plane[i]) / 16
        : (plane[o + at(x - 2, w)] + plane[o + at(x + 2, w)] + 4 * (plane[o + at(x - 1, w)] + plane[o + at(x + 1, w)]) + 6 * plane[i]) / 16;
    }
  }
  for (let y = 0; y < h; y += 1) {
    const [a, b, c, d] = [at(y - 2, h) * w, at(y - 1, h) * w, at(y + 1, h) * w, at(y + 2, h) * w];
    for (let x = 0, o = y * w; x < w; x += 1) out[o + x] = (line[a + x] + line[d + x] + 4 * (line[b + x] + line[c + x]) + 6 * line[o + x]) / 16;
  }
  return out;
}

/**
 * Where the picture changes: how strongly, and towards which side it grows brighter. Looked for
 * in the brightness, once as it is and once with dark writing filled in, and in the colours, so
 * that a white paper shows on a white table (its shadow) and on a coloured cloth alike.
 */
function edgesOf({ data, width: w, height: h }) {
  const n = w * h;
  const light = new Float32Array(n);
  const blue = new Float32Array(n);
  const red = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    light[i] = y;
    blue[i] = b - y;
    red[i] = r - y;
  }
  const filled = reach(reach(light, w, h, 3, 1), w, h, 3, -1);
  const force = new Float32Array(n);
  const dx = new Float32Array(n);
  const dy = new Float32Array(n);
  for (const [plane, weight] of [[filled, 1], [light, 0.55], [blue, 0.9], [red, 0.9]]) {
    const s = soften(plane, w, h);
    for (let y = 1; y < h - 1; y += 1) {
      for (let x = 1; x < w - 1; x += 1) {
        const i = y * w + x;
        const gx = (s[i - w + 1] + 2 * s[i + 1] + s[i + w + 1] - s[i - w - 1] - 2 * s[i - 1] - s[i + w - 1]) / 8;
        const gy = (s[i + w - 1] + 2 * s[i + w] + s[i + w + 1] - s[i - w - 1] - 2 * s[i - w] - s[i - w + 1]) / 8;
        const f = (gx * gx + gy * gy) * weight * weight;
        if (f > force[i]) {
          force[i] = f;
          dx[i] = gx * weight;
          dy[i] = gy * weight;
        }
      }
    }
  }
  for (let i = 0; i < n; i += 1) force[i] = Math.sqrt(force[i]);
  // What counts as an edge depends on the picture: more than the grain of wood or cloth has, and
  // on a smooth white table the faintest line.
  const some = Float32Array.from({ length: Math.floor(n / 7) }, (_, i) => force[i * 7]).sort();
  const least = Math.max(0.45, Math.min(2.5, 1.8 * some[some.length >> 1]));
  // Only its ridge: a pixel stronger than both its neighbours across it.
  const thin = new Float32Array(n);
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const f = force[i];
      if (f < least) continue;
      const ax = Math.abs(dx[i]);
      const ay = Math.abs(dy[i]);
      let step = 1;
      if (ay > 2.414 * ax) step = w;
      else if (ay > 0.414 * ax) step = dx[i] * dy[i] > 0 ? w + 1 : w - 1;
      if (f >= force[i - step] && f > force[i + step]) thin[i] = f;
    }
  }
  // A faint edge counts nearly as much as a stark one: the long lines matter, not the loud ones.
  for (let i = 0; i < n; i += 1) if (thin[i]) thin[i] /= thin[i] + 0.3 * least;
  return { w, h, thin, dx, dy, planes: [filled, blue, red] };
}

// The straight lines with the most edge on them. A line is { c, s, r }: the points with
// c·x + s·y = r.
function linesOf({ w, h, thin, dx, dy }, most) {
  const TURNS = 180;
  const far = Math.ceil(Math.hypot(w, h)) + 2;
  const span = 2 * far + 1;
  const votes = new Float32Array(TURNS * span);
  const cos = new Float64Array(TURNS);
  const sin = new Float64Array(TURNS);
  for (let t = 0; t < TURNS; t += 1) {
    cos[t] = Math.cos((t * Math.PI) / TURNS);
    sin[t] = Math.sin((t * Math.PI) / TURNS);
  }
  // The direction of a faint edge is not known to the degree.
  const WIDE = 9;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const weight = thin[i];
      if (!weight) continue;
      const turn = Math.round((Math.atan2(dy[i], dx[i]) * TURNS) / Math.PI);
      for (let k = -WIDE; k <= WIDE; k += 1) {
        const t = (((turn + k) % TURNS) + TURNS) % TURNS;
        const r = Math.round(x * cos[t] + y * sin[t]) + far;
        votes[t * span + r] += weight * (1 - Math.abs(k) / (WIDE + 1));
      }
    }
  }
  const value = (t, r) => {
    // One turn further is the same line seen from its other side.
    const around = t < 0 || t >= TURNS;
    const tt = (t + TURNS) % TURNS;
    const rr = around ? 2 * far - r : r;
    return rr < 0 || rr >= span ? 0 : votes[tt * span + rr];
  };
  const peaks = [];
  const least = 0.1 * Math.min(w, h);
  for (let t = 0; t < TURNS; t += 1) {
    for (let r = 1; r < span - 1; r += 1) {
      const v = votes[t * span + r];
      if (v < least * 0.5) continue;
      if (v < value(t, r - 1) || v <= value(t, r + 1) || v < value(t - 1, r) || v <= value(t + 1, r)) continue;
      const sum = v + 0.5 * (value(t, r - 1) + value(t, r + 1));
      if (sum >= least) peaks.push({ t, r: r - far, sum });
    }
  }
  peaks.sort((a, b) => b.sum - a.sum);
  const kept = [];
  for (const p of peaks) {
    const same = kept.some((q) => {
      const direct = Math.abs(p.t - q.t);
      const turned = direct > TURNS / 2;
      // A frame printed close to the paper's edge is another line.
      return (turned ? TURNS - direct : direct) <= 7 && Math.abs(turned ? p.r + q.r : p.r - q.r) <= 3;
    });
    if (same) continue;
    kept.push(p);
    if (kept.length === most) break;
  }
  return kept.map((p) => straighter({ c: cos[p.t], s: sin[p.t], r: p.r }, { w, h, thin, dx, dy }));
}

// The same line, laid through the middle of the edge pixels it stands for.
function straighter(line, { w, h, thin, dx, dy }) {
  let { c, s, r } = line;
  for (let round = 0; round < 2; round += 1) {
    let n = 0;
    let mx = 0;
    let my = 0;
    const pts = [];
    const along = Math.abs(s) > Math.abs(c);
    for (let k = 0; k < (along ? w : h); k += 1) {
      const mid = along ? (r - c * k) / s : (r - s * k) / c;
      for (let d = -2; d <= 2; d += 1) {
        const x = along ? k : Math.round(mid) + d;
        const y = along ? Math.round(mid) + d : k;
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = y * w + x;
        const weight = thin[i];
        if (!weight || Math.abs(c * dx[i] + s * dy[i]) < 0.95 * Math.hypot(dx[i], dy[i])) continue;
        n += weight;
        mx += x * weight;
        my += y * weight;
        pts.push([x, y, weight]);
      }
    }
    if (pts.length < 8) break;
    mx /= n;
    my /= n;
    let xx = 0;
    let xy = 0;
    let yy = 0;
    for (const [x, y, weight] of pts) {
      xx += weight * (x - mx) * (x - mx);
      xy += weight * (x - mx) * (y - my);
      yy += weight * (y - my) * (y - my);
    }
    const turn = 0.5 * Math.atan2(2 * xy, xx - yy) + Math.PI / 2;
    const nc = Math.cos(turn);
    const ns = Math.sin(turn);
    // Never a different line than the one it started from.
    if (Math.abs(nc * c + ns * s) < 0.99) break;
    const sign = nc * c + ns * s < 0 ? -1 : 1;
    c = nc * sign;
    s = ns * sign;
    r = c * mx + s * my;
  }
  return { c, s, r };
}

function crossing(a, b) {
  const d = a.c * b.s - a.s * b.c;
  if (Math.abs(d) < 0.2) return null;
  return { x: (a.r * b.s - b.r * a.s) / d, y: (a.c * b.r - b.c * a.r) / d };
}

/** Twice the area of a four-sided shape is what its diagonals span. */
export function areaOf([a, b, c, d]) {
  return Math.abs((c.x - a.x) * (d.y - b.y) - (d.x - b.x) * (c.y - a.y)) / 2;
}

/** Four points in reading order, whichever way round they came; null unless they make a shape. */
export function inOrder(points) {
  const mx = points.reduce((sum, p) => sum + p.x, 0) / 4;
  const my = points.reduce((sum, p) => sum + p.y, 0) / 4;
  const round = [...points].sort((p, q) => Math.atan2(p.y - my, p.x - mx) - Math.atan2(q.y - my, q.x - mx));
  let first = 0;
  for (let i = 1; i < 4; i += 1) if (round[i].x + round[i].y < round[first].x + round[first].y) first = i;
  const out = [0, 1, 2, 3].map((i) => round[(first + i) % 4]);
  for (let i = 0; i < 4; i += 1) {
    const [a, b, c] = [out[i], out[(i + 1) % 4], out[(i + 2) % 4]];
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) <= 0) return null;
  }
  return out;
}

/**
 * A line measured once, from one end of the picture to the other: at each step whether there is
 * an edge that runs along it, which side of it is brighter, and how the two sides differ, summed
 * up from the start, so that any stretch of it can be read off at once.
 */
function measured(line, { w, h, thin, dx, dy, planes }) {
  const { c, s, r } = line;
  const reachOf = [0, w - 1].flatMap((x) => [0, h - 1].map((y) => c * y - s * x));
  const from = Math.floor(Math.min(...reachOf)) - 24;
  const size = Math.ceil(Math.max(...reachOf)) + 24 - from;
  const sums = { seen: 1, on: 1, bright: 1, light: 1, blue: 1, red: 1 };
  for (const key of Object.keys(sums)) sums[key] = new Float32Array(size + 1);
  for (let k = 0; k < size; k += 1) {
    for (const key of Object.keys(sums)) sums[key][k + 1] = sums[key][k];
    const t = from + k + 0.5;
    const px = c * r - s * t;
    const py = s * r + c * t;
    if (px < 1 || py < 1 || px > w - 2 || py > h - 2) continue;
    sums.seen[k + 1] += 1;
    for (const off of [0, 1, -1, 2, -2]) {
      const i = Math.round(py + s * off) * w + Math.round(px + c * off);
      if (!thin[i]) continue;
      const across = (c * dx[i] + s * dy[i]) / Math.hypot(dx[i], dy[i]);
      if (Math.abs(across) < 0.92) continue;
      sums.on[k + 1] += 1;
      sums.bright[k + 1] += Math.sign(across);
      break;
    }
    const at = (off) => Math.max(0, Math.min(h - 1, Math.round(py + s * off))) * w + Math.max(0, Math.min(w - 1, Math.round(px + c * off)));
    const [one, other] = [at(3), at(-3)];
    sums.light[k + 1] += planes[0][one] - planes[0][other];
    sums.blue[k + 1] += planes[1][one] - planes[1][other];
    sums.red[k + 1] += planes[2][one] - planes[2][other];
  }
  return { ...line, from, size, sums };
}

// The stretch of a measured line between two of its points.
function stretch({ c, s, from, size, sums, rim }, a, b) {
  const [t0, t1] = [c * a.y - s * a.x, c * b.y - s * b.x].sort((p, q) => p - q);
  const length = t1 - t0;
  // Along the picture's own rim nothing can be told. Rather too much of the paper than a page cut
  // off at its first line of print.
  if (rim) return { length, seen: 1, share: 0.85, bright: 0, step: 0.6 };
  const at = (t) => Math.max(0, Math.min(size, Math.round(t - from)));
  const [k0, k1] = [at(t0), at(t1)];
  const over = (sum, p = k0, q = k1) => sum[q] - sum[p];
  const seen = over(sums.seen);
  const on = over(sums.on);
  // The two sides of a paper's edge differ all along it, on whatever it lies; a line printed on
  // the paper has paper on both sides.
  let step = 0;
  for (let part = 0; part < 4; part += 1) {
    const p = Math.round(k0 + ((k1 - k0) * part) / 4);
    const q = Math.round(k0 + ((k1 - k0) * (part + 1)) / 4);
    const n = Math.max(1, over(sums.seen, p, q));
    step += Math.hypot(over(sums.light, p, q), over(sums.blue, p, q), over(sums.red, p, q)) / n / 4;
  }
  return { length, seen: length ? seen / length : 0, share: seen ? on / seen : 0, bright: on ? over(sums.bright) / on : 0, step: step / (step + 3) };
}

// How much a shape looks like a paper, 0 to about 1. `corners` go round it; side `i` lies on
// `sides[i]`, from corner `i` to the next.
function judge({ w, h }, corners, sides) {
  const area = areaOf(corners) / (w * h);
  if (area < 0.08) return 0;
  const shorter = Math.min(w, h);
  const mx = corners.reduce((sum, p) => sum + p.x, 0) / 4;
  const my = corners.reduce((sum, p) => sum + p.y, 0) / 4;
  let whole = 0;
  let sum = 0;
  let least = 1;
  let inward = 0;
  let beyond = 0;
  let step = 0;
  for (let i = 0; i < 4; i += 1) {
    const [a, b, line] = [corners[i], corners[(i + 1) % 4], sides[i]];
    const side = stretch(line, a, b);
    // Most of each side has to be in the picture, and be there.
    if (side.length < 0.14 * shorter || side.seen < 0.55 || side.share < 0.3) return 0;
    whole += side.length;
    sum += side.share * side.length;
    least = Math.min(least, side.share);
    step += side.step / 4;
    inward += side.bright * side.length * (line.c * mx + line.s * my > line.r ? 1 : -1);
    // The edge of a paper ends at its corner; that of a table or a line of print goes on.
    if (line.rim) continue;
    const ux = (b.x - a.x) / side.length;
    const uy = (b.y - a.y) / side.length;
    const [near, far] = [3, 3 + 0.07 * shorter];
    beyond += stretch(line, { x: b.x + ux * near, y: b.y + uy * near }, { x: b.x + ux * far, y: b.y + uy * far }).share / 8;
    beyond += stretch(line, { x: a.x - ux * near, y: a.y - uy * near }, { x: a.x - ux * far, y: a.y - uy * far }).share / 8;
  }
  const share = sum / whole;
  if (share < 0.5) return 0;
  const bright = inward / whole;
  return (0.6 * share + 0.4 * least)
    // The paper rather than a box printed on it.
    * (0.55 + 0.45 * Math.sqrt(Math.min(1, area))) * (0.5 + 0.5 * step)
    // One side of its edge is brighter all the way round, and it is mostly the inside.
    * (0.8 + 0.2 * Math.abs(bright)) * (bright > 0.2 ? 1.06 : 1)
    * (1 - 0.45 * beyond);
}

// The best shape four of the lines make, or null.
function bestShape(edges, lines) {
  const { w, h } = edges;
  const slack = 0.06 * Math.max(w, h);
  const near = (p) => p && p.x > -slack && p.y > -slack && p.x < w + slack && p.y < h + slack;
  const alike = lines.map((a) => lines.map((b) => Math.abs(a.c * b.c + a.s * b.s)));
  const meets = lines.map((a, i) => lines.map((b, k) => {
    if (k === i || alike[i][k] > 0.64) return null;
    const p = crossing(a, b);
    return near(p) ? p : null;
  }));
  let best = null;
  let mark = 0.36;
  for (let i = 0; i < lines.length; i += 1) {
    for (let j = i + 1; j < lines.length; j += 1) {
      if (alike[i][j] < 0.8) continue;
      const across = lines.map((_, k) => k).filter((k) => meets[i][k] && meets[j][k]);
      for (let n = 0; n < across.length; n += 1) {
        for (let m = n + 1; m < across.length; m += 1) {
          const [k, l] = [across[n], across[m]];
          if (alike[k][l] < 0.8) continue;
          const sides = [lines[k], lines[j], lines[l], lines[i]];
          if (sides.filter((line) => line.rim).length > 2) continue;
          const corners = [meets[i][k], meets[j][k], meets[j][l], meets[i][l]];
          const score = judge(edges, corners, sides);
          if (score <= mark) continue;
          const ordered = inOrder(corners);
          if (!ordered) continue;
          mark = score;
          best = ordered;
        }
      }
    }
  }
  return best && { corners: best, score: mark };
}

/**
 * The corners of the paper in a picture, or null if none is seen. `picture` is { data (RGBA),
 * width, height }; `quick` leaves out the last touch, for a camera that shows where it looks.
 */
export function findPaper(picture, { quick = false } = {}) {
  const small = shrink(picture, FIND_SIDE);
  const edges = edgesOf(small);
  const { w, h } = edges;
  const lines = linesOf(edges, quick ? QUICK_LINES : MOST_LINES).map((line) => measured(line, edges));
  const rims = [[1, 0, 0], [1, 0, w - 1], [0, 1, 0], [0, 1, h - 1]].map(([c, s, r]) => ({ c, s, r, rim: true }));
  // A paper that goes beyond the picture ends at its rim.
  const found = bestShape(edges, lines) || bestShape(edges, [...lines, ...rims]);
  if (!found) return null;
  // A pixel stands for its middle.
  const corners = found.corners.map((p) => ({ x: (p.x + 0.5) / small.scale, y: (p.y + 0.5) / small.scale }));
  return { corners: quick ? corners : setRight(picture, corners), score: found.score };
}

// Each side once more, on a larger copy: where the picture changes most across it, at many
// places along it, and the line through those that agree.
function setRight(picture, corners) {
  const { data, width: w, height: h, scale } = shrink(picture, REFINE_SIDE);
  const light = (x, y) => {
    const i = (Math.max(0, Math.min(h - 1, Math.round(y))) * w + Math.max(0, Math.min(w - 1, Math.round(x)))) * 4;
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  };
  const at = corners.map((p) => ({ x: p.x * scale, y: p.y * scale }));
  const span = Math.ceil((2.2 * Math.max(w, h)) / FIND_SIDE);
  const lines = at.map((a, i) => {
    const b = at[(i + 1) % 4];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const ux = (b.x - a.x) / length;
    const uy = (b.y - a.y) / length;
    const profiles = [];
    for (let p = 0; p < 64; p += 1) {
      const t = 0.04 + (0.92 * (p + 0.5)) / 64;
      const x = a.x + ux * length * t;
      const y = a.y + uy * length * t;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const row = [];
      for (let d = -span - 3; d <= span + 3; d += 1) {
        // Three along the side, so that grain does not count.
        row.push((light(x - uy * d, y + ux * d) + light(x - uy * d + ux * 2, y + ux * d + uy * 2) + light(x - uy * d - ux * 2, y + ux * d - uy * 2)) / 3);
      }
      const step = [];
      for (let d = 0; d <= 2 * span; d += 1) step.push(row[d + 4] + row[d + 5] + row[d + 6] - row[d] - row[d + 1] - row[d + 2]);
      profiles.push({ x, y, step });
    }
    const sign = profiles.reduce((sum, { step }) => sum + Math.sign(step.reduce((m, v) => (Math.abs(v) > Math.abs(m) ? v : m), 0)), 0) < 0 ? -1 : 1;
    let pts = [];
    for (const { x, y, step } of profiles) {
      let top = 0;
      for (let d = 1; d < step.length; d += 1) if (step[d] * sign > step[top] * sign) top = d;
      const v = step[top] * sign;
      if (v < 9) continue;
      const before = (step[top - 1] ?? 0) * sign;
      const after = (step[top + 1] ?? 0) * sign;
      const bend = before - 2 * v + after;
      const off = top - span + (bend < 0 ? Math.max(-0.5, Math.min(0.5, (before - after) / (2 * bend))) : 0);
      pts.push({ x: x - uy * off, y: y + ux * off });
    }
    let line = null;
    for (let round = 0; round < 4 && pts.length >= 12; round += 1) {
      const mx = pts.reduce((sum, p) => sum + p.x, 0) / pts.length;
      const my = pts.reduce((sum, p) => sum + p.y, 0) / pts.length;
      let xx = 0;
      let xy = 0;
      let yy = 0;
      for (const p of pts) {
        xx += (p.x - mx) ** 2;
        xy += (p.x - mx) * (p.y - my);
        yy += (p.y - my) ** 2;
      }
      const turn = 0.5 * Math.atan2(2 * xy, xx - yy) + Math.PI / 2;
      line = { c: Math.cos(turn), s: Math.sin(turn) };
      line.r = line.c * mx + line.s * my;
      const off = pts.map((p) => Math.abs(line.c * p.x + line.s * p.y - line.r));
      const middle = [...off].sort((p, q) => p - q)[off.length >> 1];
      const kept = pts.filter((_, n) => off[n] <= Math.max(1, 2.5 * middle));
      if (kept.length === pts.length) break;
      pts = kept;
    }
    // Too little to go by: the side stays where it was.
    if (!line || pts.length < 12) return { c: -uy, s: ux, r: -uy * a.x + ux * a.y };
    return line;
  });
  const moved = at.map((p, i) => {
    const q = crossing(lines[(i + 3) % 4], lines[i]);
    return q && Math.hypot(q.x - p.x, q.y - p.y) <= 2 * span ? q : p;
  });
  const out = inOrder(moved) || at;
  return out.map((p) => ({ x: (p.x + 0.5) / scale, y: (p.y + 0.5) / scale }));
}

/**
 * How wide the paper is for its height. Seen at an angle its far side looks shorter than it is;
 * a camera sees straight, so its four corners tell the shape (Zhang and He, "Whiteboard
 * scanning and image enhancement", 2007).
 */
export function trueRatio(corners, width, height) {
  const longer = Math.max(width, height);
  const [m1, m2, m4, m3] = corners.map((p) => [(p.x - width / 2) / longer, (p.y - height / 2) / longer, 1]);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const k2 = dot(cross(m1, m4), m3) / dot(cross(m2, m4), m3);
  const k3 = dot(cross(m1, m4), m2) / dot(cross(m3, m4), m2);
  const n2 = m2.map((v, i) => k2 * v - m1[i]);
  const n3 = m3.map((v, i) => k3 * v - m1[i]);
  let focal = USUAL_FOCAL;
  // Seen from well off both ways, the corners tell the camera too.
  if (Math.abs(n2[2]) > 0.12 && Math.abs(n3[2]) > 0.12) {
    const square = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
    if (square > 0.55 ** 2 && square < 1.6 ** 2) focal = Math.sqrt(square);
  }
  const size = (n) => Math.hypot(n[0] / focal, n[1] / focal, n[2]);
  const ratio = size(n2) / size(n3);
  return Number.isFinite(ratio) && ratio > 0 ? Math.max(0.1, Math.min(10, ratio)) : 1;
}

/** The size a shape stands for: { ratio, name, points: [width, height] }, by its width over its height. */
export function shapeOf(ratio) {
  const lying = ratio > 1;
  const upright = lying ? 1 / ratio : ratio;
  let near = null;
  for (const shape of SHAPES) {
    const off = Math.abs(upright / shape.ratio - 1);
    if (off <= SHAPE_SLACK && (!near || off < near.off)) near = { off, shape };
  }
  if (near) {
    const { name, points, ratio: exact } = near.shape;
    return { name, ratio: lying ? 1 / exact : exact, points: lying ? [points[1], points[0]] : [...points] };
  }
  // Any other shape as large as fits on an A4 page.
  const [w, h] = lying ? [841.89, 595.28] : [595.28, 841.89];
  const k = Math.min(w / ratio, h);
  return { name: '', ratio, points: [k * ratio, k] };
}

/** How large the page is made: as sharp as the photo of it is, and no larger than PAGE_SIDE. */
export function pageSize(corners, ratio) {
  const side = (a, b) => Math.hypot(corners[a].x - corners[b].x, corners[a].y - corners[b].y);
  const wide = Math.max(side(0, 1), side(3, 2));
  const tall = Math.max(side(0, 3), side(1, 2));
  let width = Math.max(wide, tall * ratio);
  let height = width / ratio;
  const k = Math.min(1, PAGE_SIDE / Math.max(width, height));
  width = Math.max(16, Math.round(width * k));
  height = Math.max(16, Math.round(height * k));
  return { width, height };
}

// What takes a place on the page to its place in the photo.
function laid([p0, p1, p2, p3]) {
  const px = p0.x - p1.x + p2.x - p3.x;
  const py = p0.y - p1.y + p2.y - p3.y;
  const dx1 = p1.x - p2.x;
  const dy1 = p1.y - p2.y;
  const dx2 = p3.x - p2.x;
  const dy2 = p3.y - p2.y;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (px * dy2 - dx2 * py) / det;
  const k = (dx1 * py - px * dy1) / det;
  return { g, k, ax: p1.x - p0.x + g * p1.x, bx: p3.x - p0.x + k * p3.x, ay: p1.y - p0.y + g * p1.y, by: p3.y - p0.y + k * p3.y, cx: p0.x, cy: p0.y };
}

/** Where on the photo a place on its page is: `u` and `v` are shares of the page's width and height. */
export function onPhoto(corners, u, v) {
  const { g, k, ax, bx, ay, by, cx, cy } = laid(corners);
  const z = g * u + k * v + 1;
  return { x: (ax * u + bx * v + cx) / z, y: (ay * u + by * v + cy) / z };
}

/** The paper laid flat: the part of the picture between its corners, as a page seen from above. */
export function straighten({ data, width: sw, height: sh }, corners, { width, height }) {
  const { g, k, ax, bx, ay, by, cx: left, cy: top } = laid(corners);
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x += 1) {
      const u = (x + 0.5) / width;
      const z = 1 / (g * u + k * v + 1);
      const fx = (ax * u + bx * v + left) * z - 0.5;
      const fy = (ay * u + by * v + top) * z - 0.5;
      const o = (y * width + x) * 4;
      out[o + 3] = 255;
      // What was outside the photo is paper.
      if (fx < -1 || fy < -1 || fx > sw || fy > sh) {
        out[o] = 255;
        out[o + 1] = 255;
        out[o + 2] = 255;
        continue;
      }
      const cx = Math.max(0, Math.min(sw - 1.001, fx));
      const cy = Math.max(0, Math.min(sh - 1.001, fy));
      const x0 = cx | 0;
      const y0 = cy | 0;
      const tx = cx - x0;
      const ty = cy - y0;
      const i = (y0 * sw + x0) * 4;
      const right = x0 + 1 < sw ? 4 : 0;
      const down = y0 + 1 < sh ? sw * 4 : 0;
      const a = (1 - tx) * (1 - ty);
      const b = tx * (1 - ty);
      const c = (1 - tx) * ty;
      const d = tx * ty;
      out[o] = data[i] * a + data[i + right] * b + data[i + down] * c + data[i + down + right] * d;
      out[o + 1] = data[i + 1] * a + data[i + right + 1] * b + data[i + down + 1] * c + data[i + down + right + 1] * d;
      out[o + 2] = data[i + 2] * a + data[i + right + 2] * b + data[i + down + 2] * c + data[i + down + right + 2] * d;
    }
  }
  return { data: out, width, height };
}

/**
 * How bright and of what tint the bare paper is, everywhere on the page: shadows, the lamp's
 * yellow and the darker corners. Known where there is paper to see; under writing and pictures
 * it is what the paper round them has.
 */
function paperUnder({ data, width, height }) {
  const cols = Math.max(4, Math.min(48, Math.round(width / 40)));
  const rows = Math.max(4, Math.min(64, Math.round(height / 40)));
  const map = [0, 1, 2].map(() => new Float32Array(cols * rows));
  const counts = new Uint32Array(256);
  for (let r = 0; r < rows; r += 1) {
    const y0 = Math.floor((r * height) / rows);
    const y1 = Math.max(y0 + 1, Math.floor(((r + 1) * height) / rows));
    for (let c = 0; c < cols; c += 1) {
      const x0 = Math.floor((c * width) / cols);
      const x1 = Math.max(x0 + 1, Math.floor(((c + 1) * width) / cols));
      for (let ch = 0; ch < 3; ch += 1) {
        counts.fill(0);
        let n = 0;
        for (let y = y0; y < y1; y += 2) {
          for (let i = (y * width + x0) * 4 + ch, end = (y * width + x1) * 4; i < end; i += 8) {
            counts[data[i]] += 1;
            n += 1;
          }
        }
        // Brighter than most of the square, and not its one brightest speck.
        let left = Math.max(1, n * 0.12);
        let v = 255;
        while (v > 0 && (left -= counts[v]) > 0) v -= 1;
        map[ch][r * cols + c] = v;
      }
    }
  }
  return map.map((plane) => {
    const back = filled(plane, cols, rows);
    const sorted = Float32Array.from(back).sort();
    const usual = sorted[Math.floor(sorted.length * 0.7)];
    // Darker than any shadow leaves paper: a photo, printed or real, that keeps its own tones.
    for (let i = 0; i < back.length; i += 1) back[i] = Math.max(back[i], usual * 0.42, 24);
    return { plane: soften(back, cols, rows), cols, rows };
  });
}

// A picture or a stamp is wider than its square: the paper beside it counts there too. At the
// rim, light that only falls off is told from something printed up to it by how dark it is.
function filled(plane, w, h) {
  const near = reach(reach(plane, w, h, 2, 1), w, h, 2, -1);
  const wide = new Float32Array((w + 4) * (h + 4)).fill(-Infinity);
  for (let y = 0; y < h; y += 1) wide.set(plane.subarray(y * w, (y + 1) * w), (y + 2) * (w + 4) + 2);
  const own = reach(reach(wide, w + 4, h + 4, 2, 1), w + 4, h + 4, 2, -1);
  return near.map((v, i) => {
    const u = own[(Math.floor(i / w) + 2) * (w + 4) + (i % w) + 2];
    return u > 0.72 * v ? u : v;
  });
}

function paperRow({ plane, cols, rows }, y, width, height, out) {
  const fy = Math.max(0, Math.min(rows - 1.001, ((y + 0.5) * rows) / height - 0.5));
  const r = fy | 0;
  const ty = fy - r;
  const down = r + 1 < rows ? cols : 0;
  for (let x = 0; x < width; x += 1) {
    const fx = Math.max(0, Math.min(cols - 1.001, ((x + 0.5) * cols) / width - 0.5));
    const c = fx | 0;
    const tx = fx - c;
    const i = r * cols + c;
    const right = c + 1 < cols ? 1 : 0;
    out[x] = (plane[i] * (1 - tx) + plane[i + right] * tx) * (1 - ty) + (plane[i + down] * (1 - tx) + plane[i + down + right] * tx) * ty;
  }
}

/**
 * The look of a page from a scanner, in place: white paper without shadows, dark ink.
 * 'colour' keeps the colours, 'grey' leaves them out, 'ink' is black on white, in sixteen
 * shades so that letters stay round; 'photo' leaves the page as the camera saw it.
 */
export function clean(page, look) {
  if (look === 'photo') return page;
  const { data, width, height } = page;
  const paper = paperUnder(page);
  const rows = paper.map(() => new Float32Array(width));
  const LOW = look === 'colour' ? 0.1 : 0.16;
  const HIGH = look === 'colour' ? 0.93 : 0.9;
  for (let y = 0; y < height; y += 1) {
    paper.forEach((p, ch) => paperRow(p, y, width, height, rows[ch]));
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const r = data[i] / rows[0][x];
      const g = data[i + 1] / rows[1][x];
      const b = data[i + 2] / rows[2][x];
      if (look === 'colour') {
        data[i] = ((r - LOW) / (HIGH - LOW)) * 255;
        data[i + 1] = ((g - LOW) / (HIGH - LOW)) * 255;
        data[i + 2] = ((b - LOW) / (HIGH - LOW)) * 255;
      } else {
        const v = ((0.299 * r + 0.587 * g + 0.114 * b - LOW) / (HIGH - LOW)) * 255;
        data[i] = v;
        data[i + 1] = v;
        data[i + 2] = v;
      }
    }
  }
  if (look === 'ink') inkOnly(page);
  return page;
}

// Black where a spot is darker than what lies round it by enough (Sauvola's rule), so that
// faint pencil counts as writing and grey paper does not; sixteen shades across the edge. What is
// darker than NIGHT is black whatever lies round it, or a black bar would be white inside.
const NIGHT = 105;

function inkOnly({ data, width, height }) {
  const r = Math.max(8, Math.round(Math.max(width, height) / 110));
  const sums = new Float64Array(width);
  const squares = new Float64Array(width);
  // Read ahead of what is written over: a copy of the rows still needed.
  const light = new Uint8Array(width * height);
  for (let i = 0; i < light.length; i += 1) light[i] = data[i * 4];
  const add = (y, sign) => {
    if (y < 0 || y >= height) return;
    for (let x = 0, o = y * width; x < width; x += 1) {
      const v = light[o + x];
      sums[x] += sign * v;
      squares[x] += sign * v * v;
    }
  };
  for (let y = 0; y < r; y += 1) add(y, 1);
  for (let y = 0; y < height; y += 1) {
    add(y + r, 1);
    add(y - r - 1, -1);
    const tall = Math.min(height - 1, y + r) - Math.max(0, y - r) + 1;
    let sum = 0;
    let square = 0;
    for (let x = 0; x < Math.min(r, width); x += 1) {
      sum += sums[x];
      square += squares[x];
    }
    for (let x = 0; x < width; x += 1) {
      if (x + r < width) {
        sum += sums[x + r];
        square += squares[x + r];
      }
      if (x - r - 1 >= 0) {
        sum -= sums[x - r - 1];
        square -= squares[x - r - 1];
      }
      const n = tall * (Math.min(width - 1, x + r) - Math.max(0, x - r) + 1);
      const mean = sum / n;
      const spread = Math.sqrt(Math.max(0, square / n - mean * mean));
      const line = Math.max(NIGHT, mean * (1 + 0.22 * (spread / 128 - 1)));
      const shade = Math.max(0, Math.min(15, Math.round(((light[y * width + x] - line) / 44 + 0.5) * 15)));
      const o = (y * width + x) * 4;
      data[o] = shade * 17;
      data[o + 1] = shade * 17;
      data[o + 2] = shade * 17;
    }
  }
}

/** A page turned a quarter to the right, `times` times. */
export function turned(page, times) {
  const t = ((times % 4) + 4) % 4;
  if (!t) return page;
  const { data, width, height } = page;
  const w = t % 2 ? height : width;
  const h = t % 2 ? width : height;
  const from = new Uint32Array(data.buffer, data.byteOffset, width * height);
  const to = new Uint32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [nx, ny] = t === 1 ? [height - 1 - y, x] : (t === 2 ? [width - 1 - x, height - 1 - y] : [y, width - 1 - x]);
      to[ny * w + nx] = from[y * width + x];
    }
  }
  return { data: new Uint8ClampedArray(to.buffer), width: w, height: h };
}

// A paper's edge curls, and a sliver of the table shows beside it: dark from the rim inwards, up to
// where the paper begins. What reaches further in is on the paper, and stays.
function whiteRim({ data, width, height }) {
  const most = Math.round(0.022 * Math.max(width, height));
  const run = (start, step) => {
    let n = 0;
    while (n <= most) {
      const i = (start + n * step) * 4;
      if (Math.min(data[i], data[i + 1], data[i + 2]) > 205) break;
      n += 1;
    }
    if (n > most) return;
    for (let k = 0; k < n; k += 1) data.fill(255, (start + k * step) * 4, (start + k * step) * 4 + 4);
  };
  for (let y = 0; y < height; y += 1) {
    run(y * width, 1);
    run(y * width + width - 1, -1);
  }
  for (let x = 0; x < width; x += 1) {
    run(x, width);
    run((height - 1) * width + x, -width);
  }
}

/** Everything from a photo to a finished page: flat, turned and clean, and the shape it has. */
export function makePage(picture, { corners, turn = 0, look = 'colour' }) {
  const shape = shapeOf(trueRatio(corners, picture.width, picture.height));
  const page = clean(turned(straighten(picture, corners, pageSize(corners, shape.ratio)), turn), look);
  // A card is printed up to its very edge.
  if (look !== 'photo' && shape.name !== 'card') whiteRim(page);
  return { ...page, shape: turn % 2 ? shapeOf(1 / shape.ratio) : shape };
}
