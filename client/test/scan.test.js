/**
 * ATONASHI — Scanning a paper (Stage 53)
 *
 * COVERS (client/scan.js, scan-pdf.js, scan-work.js):
 * 1. The corners of a paper are found on wood, on a white table, on a coloured cloth, darker than
 *    what it lies on, and round a frame printed on it; a paper beyond the picture ends at its
 *    rim; where there is none, none is seen.
 * 2. Its true shape is told from any angle, and A4, Letter and a card are known by it.
 * 3. The page laid flat has everything where the paper had it, and a place on it is found again on
 *    the photo; turning it loses nothing.
 * 4. Shadows and the lamp's tint go, the writing stays dark, black areas stay black; a sliver of
 *    table at the rim goes, what is printed up to the rim stays.
 * 5. The PDF says nothing of who made it, its table is right, its pages come back as they went
 *    in, and nothing else is taken for one.
 *
 * The photos are made here, by a camera whose every corner is known.
 */

import assert from 'node:assert/strict';
import { areaOf, clean, findPaper, inOrder, makePage, onPhoto, pageSize, shapeOf, shrink, straighten, trueRatio, turned } from '../scan.js';
import { layOut, packInk, readPdf, writePdf } from '../scan-pdf.js';
import { work } from '../scan-work.js';

const W = 480;
const H = 360;

// Grain that is the same each time.
function dice(seed) {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Where the corners of a paper `ratio` wide for its height fall, tilted by `tx`, `ty`, `tz` (degrees) and `ox`, `oy` off the middle. */
function seen(ratio, { tx = 0, ty = 0, tz = 0, far = 1.6, focal = 0.8, ox = 0, oy = 0 } = {}) {
  const [a, b, c] = [tx, ty, tz].map((v) => (v * Math.PI) / 180);
  const turn = ([x, y, z]) => {
    [x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)];
    [x, z] = [x * Math.cos(b) + z * Math.sin(b), -x * Math.sin(b) + z * Math.cos(b)];
    [y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
    return [x + ox, y + oy, z + far];
  };
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
    const [px, py, pz] = turn([(x * ratio) / 2, y / 2, 0]);
    return { x: W / 2 + (px / pz) * focal * W, y: H / 2 + (py / pz) * focal * W };
  });
}

/** A photo: `table(x, y)` everywhere, `paper(u, v)` between the corners, grain and all. */
function photo(corners, table, paper, { grain = 4, seed = 7 } = {}) {
  const random = dice(seed);
  const data = new Uint8ClampedArray(W * H * 4);
  const [p0, p1, p2, p3] = corners;
  const inside = (x, y) => corners.length > 0 && corners.every((a, i) => {
    const b = corners[(i + 1) % 4];
    return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) > 0;
  });
  // The point of the paper under a pixel, found by walking there: enough for a test.
  const under = (x, y) => {
    let u = 0.5;
    let v = 0.5;
    const px = p0.x - p1.x + p2.x - p3.x;
    const py = p0.y - p1.y + p2.y - p3.y;
    const [dx1, dy1, dx2, dy2] = [p1.x - p2.x, p1.y - p2.y, p3.x - p2.x, p3.y - p2.y];
    const det = dx1 * dy2 - dx2 * dy1;
    const g = (px * dy2 - dx2 * py) / det;
    const h = (dx1 * py - px * dy1) / det;
    const m = [p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x, p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y];
    const [a, b, c, d] = [m[0] - g * x, m[1] - h * x, m[3] - g * y, m[4] - h * y];
    const [e, f] = [x - m[2], y - m[5]];
    u = (e * d - b * f) / (a * d - b * c);
    v = (a * f - e * c) / (a * d - b * c);
    return [u, v];
  };
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      let sum = [0, 0, 0];
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const c = inside(x + ox, y + oy) ? paper(...under(x + ox, y + oy)) : table(x + ox, y + oy);
        sum = sum.map((v, i) => v + (typeof c === 'number' ? c : c[i]) / 4);
      }
      const noise = (random() + random() - 1) * grain;
      for (let i = 0; i < 3; i += 1) data[(y * W + x) * 4 + i] = sum[i] + noise;
      data[(y * W + x) * 4 + 3] = 255;
    }
  }
  return { data, width: W, height: H };
}

const wood = (x, y) => {
  const v = 1 + 0.13 * Math.sin(y * 0.9 + 3 * Math.sin(x * 0.02)) + 0.08 * Math.sin(y * 2.3 + x * 0.05);
  return [150 * v, 105 * v, 62 * v];
};
// Lines of print, dark in the upper part of each.
const print = (u, v) => (u > 0.1 && u < 0.9 && v > 0.08 && v < 0.85 && (v * 34) % 1 < 0.45 && Math.sin(u * 190) > -0.4 ? 45 : 238);
const framed = (u, v) => {
  const edge = Math.min(u, 1 - u, (v * 297) / 210, ((1 - v) * 297) / 210);
  return edge > 0.045 && edge < 0.057 ? 30 : print(u, v);
};
const worst = (found, corners) => Math.max(...corners.map((p, i) => Math.hypot(p.x - found.corners[i].x, p.y - found.corners[i].y)));

function testFindsThePaper() {
  const a4 = 210 / 297;
  for (const [name, corners, table, paper, most] of [
    ['on wood, from an angle', seen(a4, { tx: 22, ty: -14, tz: 9 }), wood, print, 1.5],
    ['on a white table, by its faint edge alone', seen(a4, { tx: 8, tz: -6 }), () => 231, print, 2],
    ['and not the frame printed on it', seen(a4, { tx: 10, ty: 8, far: 1.45 }), wood, framed, 1.5],
    ['darker than what it lies on', seen(1.586, { far: 2, tz: 12 }), () => 225, () => [70, 90, 140], 1.5],
    ['of the same brightness as a coloured cloth', seen(a4, { ty: 12 }), () => [214, 176, 120], () => [186, 186, 186], 2],
  ]) {
    const got = findPaper(photo(corners, table, paper));
    assert.ok(got, `finds a paper ${name}`);
    assert.ok(worst(got, corners) < most, `finds the paper ${name}: off by ${worst(got, corners).toFixed(2)} px`);
    const quick = findPaper(photo(corners, table, paper), { quick: true });
    assert.ok(quick && worst(quick, corners) < 6, `finds it ${name} at a quick look too`);
  }
  // Larger than the picture: it ends where the picture does.
  const large = [{ x: 30, y: -45 }, { x: 457, y: -38 }, { x: 450, y: 525 }, { x: 22, y: 517 }];
  const cut = findPaper(photo(large, wood, print));
  assert.ok(cut, 'finds a paper that goes beyond the picture');
  assert.ok(Math.abs(cut.corners[0].x - 29) < 5 && cut.corners[0].y < 8 && cut.corners[3].y > H - 8, `and ends it at the rim (${JSON.stringify(cut.corners.map((p) => [Math.round(p.x), Math.round(p.y)]))})`);
  const random = dice(3);
  assert.equal(findPaper(photo([], () => 120 + 40 * random(), null, { grain: 30 })), null, 'sees no paper where there is none');
}

function testShape() {
  for (const [name, ratio] of [['a4', 210 / 297], ['letter', 8.5 / 11], ['card', 85.6 / 53.98]]) {
    for (const how of [{}, { tx: 25 }, { ty: -25 }, { tx: 20, ty: 20, tz: 15 }, { tx: -28, ty: 12, ox: 0.2, oy: -0.1 }, { tx: 18, ty: -9, focal: 0.72 }, { tx: 18, ty: 9, focal: 0.92 }]) {
      const got = trueRatio(seen(ratio, how), W, H);
      assert.ok(Math.abs(got / ratio - 1) < 0.045, `${name} seen from ${JSON.stringify(how)} has its shape (${(got / ratio).toFixed(3)})`);
    }
    const shape = shapeOf(ratio * 1.012);
    assert.equal(shape.name, name, `${name} is known by its shape`);
    assert.ok(Math.abs(shape.ratio - ratio) < 1e-9, 'and given its exact one');
    assert.ok(shape.points[0] > shape.points[1] === ratio > 1, 'lying when it lies');
  }
  const receipt = shapeOf(0.35);
  assert.equal(receipt.name, '');
  assert.ok(receipt.points[1] <= 842 && Math.abs(receipt.points[0] / receipt.points[1] - 0.35) < 1e-6, 'any other shape is as large as fits on A4');
  assert.deepEqual(inOrder([{ x: 9, y: 9 }, { x: 0, y: 0 }, { x: 0, y: 9 }, { x: 9, y: 0 }]), [{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 9, y: 9 }, { x: 0, y: 9 }], 'corners come in reading order');
  assert.equal(inOrder([{ x: 0, y: 0 }, { x: 9, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 9 }]), null, 'a dented shape is no paper');
  assert.equal(areaOf([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 3 }]), 12);
}

function testStraighten() {
  const corners = seen(0.75, { tx: 24, ty: 16, tz: -11 });
  const quarters = (u, v) => [u < 0.5 ? 220 : 40, v < 0.5 ? 220 : 40, 128];
  const size = pageSize(corners, 0.75);
  const page = straighten(photo(corners, wood, quarters, { grain: 0 }), corners, size);
  assert.ok(Math.abs(page.width / page.height - 0.75) < 0.01, 'the page has the shape asked for');
  for (const [u, v, r, g] of [[0.06, 0.06, 220, 220], [0.94, 0.06, 40, 220], [0.06, 0.94, 220, 40], [0.94, 0.94, 40, 40], [0.47, 0.47, 220, 220], [0.53, 0.47, 40, 220], [0.47, 0.53, 220, 40]]) {
    const i = (Math.floor(v * page.height) * page.width + Math.floor(u * page.width)) * 4;
    assert.ok(Math.abs(page.data[i] - r) < 6 && Math.abs(page.data[i + 1] - g) < 6, `what was at ${u}, ${v} of the paper is there on the page`);
  }
  const once = turned(page, 1);
  assert.deepEqual([once.width, once.height], [page.height, page.width]);
  assert.deepEqual([...once.data.slice((once.width - 1) * 4, once.width * 4)], [...page.data.slice(0, 4)], 'a quarter to the right brings the top left to the top right');
  assert.deepEqual(turned(turned(once, 2), 1).data, page.data, 'four quarters and it is as it was');
  const small = shrink(page, 100);
  assert.equal(Math.max(small.width, small.height), 100);
  assert.ok(Math.abs(small.data[(5 * small.width + 5) * 4] - 220) < 6, 'a smaller copy looks the same');
}

function testClean() {
  // Writing on a page with a shadow across it, two centimetres soft, and a yellow lamp over it.
  const w = 700;
  const h = 990;
  const lit = (x, y) => (0.45 + (0.5 * x) / w) * (1 - 0.25 * Math.max(0, Math.min(1, (y - 567) / 66)));
  const written = (x, y) => y % 33 < 9 && x > 70 && x < 630 && x % 11 < 6;
  const page = () => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const v = lit(x, y) * (written(x, y) ? 0.3 : 1);
        data.set([250 * v, 240 * v, 205 * v, 255], (y * w + x) * 4);
      }
    }
    return { data, width: w, height: h };
  };
  const spread = (made, want) => {
    let low = 255;
    let high = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (written(x, y) !== want) continue;
        const i = (y * w + x) * 4;
        low = Math.min(low, made.data[i], made.data[i + 1], made.data[i + 2]);
        high = Math.max(high, made.data[i], made.data[i + 1], made.data[i + 2]);
      }
    }
    return [low, high];
  };
  for (const look of ['colour', 'grey', 'ink']) {
    const made = clean(page(), look);
    assert.ok(spread(made, false)[0] > 220, `${look}: the paper is white everywhere, shadow or not (${spread(made, false)[0]})`);
    assert.ok(spread(made, true)[1] < 95, `${look}: the writing is dark everywhere (${spread(made, true)[1]})`);
    if (look === 'ink') assert.ok(made.data.every((v, i) => i % 4 === 3 || v % 17 === 0), 'ink: sixteen shades');
  }
  const as = page();
  assert.deepEqual(clean(page(), 'photo').data, as.data, 'photo: as the camera saw it');
}

function testInk() {
  // A black bar wider than what the rule looks at, and a pencil line a quarter darker than paper.
  const w = 900;
  const h = 1200;
  const data = new Uint8ClampedArray(w * h * 4);
  const tone = (x, y) => (y > 200 && y < 500 && x > 100 && x < 800 ? 30 : (y > 700 && y < 706 ? 185 : 245));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) data.fill(tone(x, y), (y * w + x) * 4, (y * w + x) * 4 + 3).fill(255, (y * w + x) * 4 + 3, (y * w + x) * 4 + 4);
  const made = clean({ data, width: w, height: h }, 'ink');
  const at = (x, y) => made.data[(y * w + x) * 4];
  assert.equal(at(450, 350), 0, 'ink: a black bar is black in its middle too');
  assert.equal(at(450, 600), 255, 'ink: paper is white');
  assert.ok(at(450, 703) < 190, `ink: a pencil line stays (${at(450, 703)})`);
}

function testOnPhoto() {
  const corners = seen(210 / 297, { tx: 24, ty: -18, ox: 0.1 });
  [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => {
    const p = onPhoto(corners, u, v);
    assert.ok(Math.hypot(p.x - corners[i].x, p.y - corners[i].y) < 1e-6, 'a corner of the page is a corner of the paper');
  });
  // The middle of a page is where its two diagonals cross, however it is seen.
  const { x, y } = onPhoto(corners, 0.5, 0.5);
  const off = ([a, b]) => ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y);
  assert.ok(Math.abs(off([corners[0], corners[2]])) < 1e-6 && Math.abs(off([corners[1], corners[3]])) < 1e-6);
}

function testRim() {
  // The paper's edge curls on the left, and a dark band printed at its top reaches to its rim.
  const corners = [{ x: 60, y: 20 }, { x: 330, y: 20 }, { x: 330, y: 340 }, { x: 60, y: 340 }];
  const picture = photo(corners, () => 40, (u, v) => (u < 0.012 && v > 0.3 ? 40 : (v < 0.12 ? 60 : 240)), { grain: 0 });
  const page = makePage(picture, { corners, look: 'grey' });
  const at = (u, v) => page.data[(Math.floor(v * page.height) * page.width + Math.floor(u * page.width)) * 4];
  assert.ok(at(0.002, 0.6) > 250, 'the sliver of table beside a curled edge is gone');
  assert.ok(at(0.5, 0.03) < 110, 'what is printed up to the rim stays');
  assert.ok(at(0.5, 0.5) > 235);
}

async function testPdf() {
  const page = (w, h, shape, tone) => {
    const data = new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : ((Math.floor(i / 4) % w) * 7 + tone) % 256));
    return { data, width: w, height: h, shape };
  };
  const jpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0x0a, 0x25, 0xff, 0xd9]);
  const ink = page(31, 44, shapeOf(210 / 297), 9);
  ink.ink = await packInk(ink);
  assert.ok(ink.ink && ink.ink.length, 'an ink page is packed');
  const card = { width: 171, height: 108, shape: shapeOf(85.6 / 53.98), jpeg };
  const pages = [ink, { width: 20, height: 30, shape: shapeOf(0.4), jpeg }, card, card, card];
  const blob = writePdf(pages);
  assert.equal(blob.type, 'application/pdf');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const text = Buffer.from(bytes).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4\n') && text.endsWith('%%EOF\n'));
  for (const word of ['Info', 'Date', 'Producer', 'Creator', 'Author', 'Title', '/ID', 'Metadata', 'tonashi']) assert.ok(!text.includes(word), `the PDF says nothing of its ${word}`);
  // Every object stands where the table says it does, and nowhere else.
  const table = Number(/startxref\n(\d+)\n/.exec(text)[1]);
  const rows = text.slice(table).split('\n').slice(3).filter((row) => / 00000 n $/.test(row));
  rows.forEach((row, i) => assert.ok(text.slice(Number(row.slice(0, 10))).startsWith(`${i + 1} 0 obj\n`), `object ${i + 1} is where it is said to be`));
  assert.equal(rows.length, (text.match(/^\d+ 0 obj$/gm) || []).length);

  const sheets = readPdf(bytes);
  assert.deepEqual(sheets.map((s) => s.pictures.length), [1, 1, 2, 1], 'two sides of a card share a page');
  assert.deepEqual(sheets[2].size, [595.28, 841.89], 'an A4 one');
  const [front, back] = sheets[2].pictures;
  assert.ok(Math.abs(front.at[2] - 242.65) < 0.02 && Math.abs(front.at[3] - 153.01) < 0.02, 'in its real size');
  assert.ok(back.at[1] + back.at[3] < front.at[1], 'one below the other');
  assert.deepEqual(new Uint8Array(await sheets[1].pictures[0].blob.arrayBuffer()), jpeg, 'a picture comes back byte for byte');
  const png = Buffer.from(await sheets[0].pictures[0].blob.arrayBuffer());
  assert.equal(png.subarray(0, 8).toString('latin1'), '\x89PNG\r\n\x1a\n');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20), png[24], png[25]], [31, 44, 4, 0], 'an ink page comes back as a PNG of its size');
  const { inflateSync, crc32 } = await import('node:zlib');
  const raw = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  assert.equal(raw.length, 17 * 44);
  if (crc32) assert.equal(png.readUInt32BE(41 + png.readUInt32BE(33)), crc32(png.subarray(37, 41 + png.readUInt32BE(33))), 'with the sum a PNG reader looks for');
  const above = new Uint8Array(16);
  for (let y = 0; y < 44; y += 1) {
    for (let i = 0; i < 16; i += 1) above[i] += raw[y * 17 + 1 + i];
    for (let x = 0; x < 31; x += 1) assert.equal((above[x >> 1] >> (x % 2 ? 0 : 4)) & 15, ink.data[(y * 31 + x) * 4] >> 4);
  }
  assert.deepEqual(layOut(pages, { cards: false }).map((s) => s.pictures.length), [1, 1, 1, 1, 1], 'a card has a page of its own when asked');

  for (const [name, other] of [['another PDF', Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n')], ['nothing', new Uint8Array(0)], ['one cut short', bytes.slice(0, bytes.length >> 1)], ['one with something added', Buffer.from(text.replace('/Type/Page/Parent', '/Type/Page/AA<<>>/Parent'), 'latin1')]]) {
    assert.equal(readPdf(new Uint8Array(other)), null, `${name} is not taken for a scan`);
  }
}

async function testWork() {
  const corners = seen(210 / 297, { tx: 12 });
  const picture = photo(corners, wood, print);
  const { answer } = await work({ kind: 'find', picture });
  assert.ok(answer && worst(answer, corners) < 2);
  const { answer: page, moved } = await work({ kind: 'page', picture, turn: 1, look: 'ink' });
  assert.ok(page.found);
  assert.deepEqual(page.corners, answer.corners, 'the page is made within the corners found');
  assert.ok(page.width > page.height && page.shape.name === 'a4' && page.shape.points[0] > page.shape.points[1], 'a turned page lies');
  const blank = { data: new Uint8ClampedArray(90 * 60 * 4).fill(200), width: 90, height: 60 };
  const { answer: all } = await work({ kind: 'page', picture: blank, look: 'photo' });
  assert.ok(!all.found && all.corners[2].x === 90 && all.corners[2].y === 60 && all.width === 90, 'without an edge in sight the whole photo is the page');
  assert.ok(page.ink.length > 100 && moved.includes(page.data.buffer) && moved.includes(page.ink.buffer), 'and what is made is handed over, not copied');
}

export async function runScanTest() {
  testFindsThePaper();
  testShape();
  testStraighten();
  testClean();
  testInk();
  testOnPhoto();
  testRim();
  await testPdf();
  await testWork();
  console.log('scan ok');
}
