/**
 * ATONASHI — The pages of a scan as one PDF (Stage 53).
 *
 * A PDF of pictures and nothing else: no title, no dates, no name of the program, nothing that
 * says who made it, when or with what. Written here in full, so that nothing else can slip in.
 *
 * It can be read back too, but only what this file wrote: a scan sent to be printed and not kept
 * is printed from its pictures (print-only.js), which every browser can do.
 */

const A4 = Object.freeze([595.28, 841.89]);
const bytesOf = (text) => new TextEncoder().encode(text);
const num = (v) => String(Math.round(v * 100) / 100);

/**
 * Sixteen shades of grey, two to a byte, each row given as its difference to the row above and
 * packed as a PNG packs it. For black on white this is a fraction of a JPEG, and sharper. Null
 * where the browser cannot pack.
 */
export async function packInk({ data, width, height }) {
  if (typeof CompressionStream !== 'function') return null;
  const row = Math.ceil(width / 2);
  const out = new Uint8Array((row + 1) * height);
  let above = new Uint8Array(row);
  for (let y = 0; y < height; y += 1) {
    const line = new Uint8Array(row);
    for (let x = 0; x < width; x += 1) line[x >> 1] |= (data[(y * width + x) * 4] >> 4) << (x % 2 ? 0 : 4);
    const o = y * (row + 1);
    out[o] = 2;
    for (let i = 0; i < row; i += 1) out[o + 1 + i] = line[i] - above[i];
    above = line;
  }
  return new Uint8Array(await new Response(new Blob([out]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
}

/**
 * Where each page goes on paper. `pages` are { width, height, shape }; with `cards`, two cards
 * (the two sides of one, most often) share an A4 page, in their real size, as a copy shop does.
 * Gives sheets of { size: [w, h], pictures: [{ page, at: [x, y, w, h] }] } in points.
 */
export function layOut(pages, { cards = true } = {}) {
  const sheets = [];
  let open = null;
  pages.forEach((page, index) => {
    const [w, h] = page.shape.points;
    if (cards && page.shape.name === 'card') {
      const x = (A4[0] - w) / 2;
      if (open) {
        const above = open.pictures[0].at;
        open.pictures.push({ page: index, at: [x, above[1] - 28 - h, w, h] });
        open = null;
        return;
      }
      open = { size: [...A4], pictures: [{ page: index, at: [x, A4[1] - 85 - h, w, h] }] };
      sheets.push(open);
      return;
    }
    open = null;
    sheets.push({ size: [w, h], pictures: [{ page: index, at: [0, 0, w, h] }] });
  });
  return sheets;
}

/** One PDF of pages { width, height, shape, jpeg } or { width, height, shape, ink }, as a Blob. */
export function writePdf(pages, options) {
  const parts = [];
  const starts = [];
  let length = 0;
  const put = (part) => {
    const bytes = typeof part === 'string' ? bytesOf(part) : part;
    parts.push(bytes);
    length += bytes.length;
  };
  const object = (n, head, stream) => {
    starts[n] = length;
    put(`${n} 0 obj\n${head}`);
    if (stream) {
      put('\nstream\n');
      put(stream);
      put('\nendstream');
    }
    put('\nendobj\n');
  };
  const sheets = layOut(pages, options);
  put(new Uint8Array([...bytesOf('%PDF-1.4\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  let next = 3;
  const numbers = sheets.map((sheet) => {
    const own = { page: next, content: next + 1, pictures: sheet.pictures.map((_, i) => next + 2 + i) };
    next += 2 + sheet.pictures.length;
    return own;
  });
  object(1, '<</Type/Catalog/Pages 2 0 R>>');
  object(2, `<</Type/Pages/Count ${sheets.length}/Kids[${numbers.map((n) => `${n.page} 0 R`).join(' ')}]>>`);
  sheets.forEach((sheet, s) => {
    const { page, content, pictures } = numbers[s];
    object(page, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${sheet.size.map(num).join(' ')}]/Contents ${content} 0 R/Resources<</XObject<<${pictures.map((n, i) => `/P${i} ${n} 0 R`).join('')}>>>>>>`);
    const drawn = bytesOf(sheet.pictures.map(({ at: [x, y, w, h] }, i) => `q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(y)} cm /P${i} Do Q`).join('\n'));
    object(content, `<</Length ${drawn.length}>>`, drawn);
    sheet.pictures.forEach((picture, i) => {
      const { width, height, jpeg, ink } = pages[picture.page];
      const packed = ink
        ? `/ColorSpace/DeviceGray/BitsPerComponent 4/Filter/FlateDecode/DecodeParms<</Predictor 15/Colors 1/BitsPerComponent 4/Columns ${width}>>`
        : '/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode';
      object(pictures[i], `<</Type/XObject/Subtype/Image/Width ${width}/Height ${height}${packed}/Length ${(ink || jpeg).length}>>`, ink || jpeg);
    });
  });
  const table = length;
  put(`xref\n0 ${next}\n0000000000 65535 f \n${starts.slice(1).map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`);
  put(`trailer\n<</Size ${next}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

let crcs = null;
function crc32(bytes) {
  if (!crcs) {
    crcs = new Uint32Array(256).map((_, n) => {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c;
    });
  }
  let c = 0xffffffff;
  for (const b of bytes) c = crcs[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// The packed rows of an ink page are a PNG's own: only its wrapping is missing.
function inkToPng(packed, width, height) {
  const chunk = (name, body) => {
    const bytes = new Uint8Array(12 + body.length);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, body.length);
    bytes.set(bytesOf(name), 4);
    bytes.set(body, 8);
    view.setUint32(8 + body.length, crc32(bytes.subarray(4, 8 + body.length)));
    return bytes;
  };
  const head = new Uint8Array(13);
  const view = new DataView(head.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  head[8] = 4;
  return new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', packed), chunk('IEND', new Uint8Array(0))], { type: 'image/png' });
}

/** A finished page as a picture the browser can show: { width, height } and its `ink` or `jpeg`. */
export function pictureOf({ ink, jpeg, width, height }) {
  return ink ? inkToPng(ink, width, height) : new Blob([jpeg], { type: 'image/jpeg' });
}

const MOST_SHEETS = 500;

/**
 * The sheets of a PDF this file wrote, each { size, pictures: [{ blob, at }] }; null for any other
 * PDF. Read strictly in the order it is written in: a file that says anything else is not one.
 */
export function readPdf(bytes) {
  let at = 0;
  const text = (from, to) => String.fromCharCode(...bytes.subarray(from, Math.min(to, bytes.length)));
  const take = (re, most = 700) => {
    const m = re.exec(text(at, at + most));
    if (!m || m.index !== 0) throw new Error('not a scan');
    at += m[0].length;
    return m;
  };
  try {
    take(/^%PDF-1\.4\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<<\/Type\/Catalog\/Pages 2 0 R>>\nendobj\n/);
    const count = Number(take(/^2 0 obj\n<<\/Type\/Pages\/Count (\d{1,3})\/Kids\[/)[1]);
    if (count < 1 || count > MOST_SHEETS) return null;
    take(/^(?:\d{1,5} 0 R ?)+\]>>\nendobj\n/, count * 12 + 40);
    const sheets = [];
    for (let s = 0; s < count; s += 1) {
      const page = take(/^\d+ 0 obj\n<<\/Type\/Page\/Parent 2 0 R\/MediaBox\[0 0 ([\d.]+) ([\d.]+)\]\/Contents \d+ 0 R\/Resources<<\/XObject<<((?:\/P\d \d+ 0 R)+)>>>>>>\nendobj\n/);
      const many = page[3].split('/P').length - 1;
      const { 1: size } = take(/^\d+ 0 obj\n<<\/Length (\d{1,4})>>\nstream\n/);
      const drawn = text(at, at + Number(size)).split('\n');
      at += Number(size);
      take(/^\nendstream\nendobj\n/);
      if (drawn.length !== many) return null;
      const pictures = drawn.map((line, i) => {
        const m = /^q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm \/P(\d) Do Q$/.exec(line);
        if (!m || Number(m[5]) !== i) throw new Error('not a scan');
        return { at: [Number(m[3]), Number(m[4]), Number(m[1]), Number(m[2])] };
      });
      for (const picture of pictures) {
        const m = take(/^\d+ 0 obj\n<<\/Type\/XObject\/Subtype\/Image\/Width (\d{1,5})\/Height (\d{1,5})\/ColorSpace\/Device(RGB|Gray)\/BitsPerComponent [48]\/Filter\/(?:DCT|Flate)Decode(?:\/DecodeParms<<[^>]{1,80}>>)?\/Length (\d{1,9})>>\nstream\n/);
        const packed = bytes.slice(at, at + Number(m[4]));
        if (packed.length !== Number(m[4])) return null;
        at += packed.length;
        take(/^\nendstream\nendobj\n/);
        picture.blob = pictureOf({ [m[3] === 'RGB' ? 'jpeg' : 'ink']: packed, width: Number(m[1]), height: Number(m[2]) });
      }
      sheets.push({ size: [Number(page[1]), Number(page[2])], pictures });
    }
    take(/^xref\n/);
    return sheets;
  } catch {
    return null;
  }
}
