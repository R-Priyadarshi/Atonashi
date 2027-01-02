/**
 * How an offered batch of files is listed and worded (offer.js), and a transfer that was cut off.
 */

import { sanitizeMeta } from '../sender.js';
import { OFFER_THUMBS_MAX, OFFER_THUMB_MAX_BYTES, jpegDataUrl } from '../offer.js';
import { canvasReadsBack } from '../photo-edit.js';
import {
  formatBytes, sanitizeFileName, sanitizeRelativeTransferPath, getOutboundEntryDisplayName,
} from './format.js';
import { canPreview } from '../link/frames.js';

/* ---------- Offers: each batch is accepted first (client/offer.js) ---------- */

// The sender's waiting row appears only if no answer has come by then, so a batch the
// other device takes without asking does not flash a row on the way.
export const OFFER_ROW_DELAY_MS = 300;
// Pictures take at most this long in all, so a batch of large photos is not held up.
const OFFER_THUMBS_BUDGET_MS = 1200;
const OFFER_THUMB_PX = 112;
// Names shown in an offer's row before "more files", and at most under it.
const OFFER_ROW_NAMES = 4;
const OFFER_ROW_NAMES_MAX = 1000;
// After the connection is back, how long an offer still unanswered here waits to be sent
// again before it counts as withdrawn.
export const OFFER_REASK_MS = 15_000;
export const STRAY_ABORTS_KEPT = 8;

export const OFFER_SETTLED_TEXT = Object.freeze({
  declined: { status: 'Declined', outcome: 'The other device declined these files. Nothing was sent.' },
  busy: { status: 'Not sent', outcome: 'The other device already has several batches waiting for an answer. Send these again once it has answered them.' },
  withdrawn: { status: 'Cancelled', outcome: 'Cancelled before the other device answered. Nothing was sent.' },
  different: { status: 'Not sent', outcome: 'A different device connected, so these files were not offered to it. Send them again if it should have them.' },
  failed: { status: 'Not sent', outcome: 'The other device could not take the offer. Send the files again.' },
  changed: { status: 'Not sent', outcome: 'The connection changed before the other device answered, so nothing was sent. Send the files again.' },
  gone: { status: 'Not sent', outcome: 'The other device is no longer connected. Nothing was sent.' },
});

export const OFFER_FROM_GONE_TEXT = 'The device that offered these files is no longer connected.';

// The name this device gives an incoming file: its folder path, or else its name. Applied
// alike to a file's metadata and to the list in an offer, so that the two compare.
export function inboundFileName(name, path) {
  return sanitizeRelativeTransferPath(path) || sanitizeFileName(name) || '';
}

// A file as its metadata will name it (sender.js sanitizeMeta), for the list in an offer.
export function outboundOfferListing(entry) {
  const file = entry.file;
  const size = Math.max(0, Number(file.size) || 0);
  const meta = sanitizeMeta({
    name: file.name || null,
    path: sanitizeRelativeTransferPath(entry.relativePath) || null,
    size,
  });
  return { name: (meta && meta.name) || '', path: (meta && meta.path) || null, size };
}

// A small square picture of an image file, as JPEG bytes, or null.
export async function makeOfferThumbnail(file) {
  // Tor Browser hands back a blank picture: better none than a white square.
  if (!canvasReadsBack()) return null;
  const bitmap = await createImageBitmap(file, { resizeHeight: OFFER_THUMB_PX * 2, resizeQuality: 'medium' });
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    if (!side) return null;
    const canvas = document.createElement('canvas');
    canvas.width = OFFER_THUMB_PX;
    canvas.height = OFFER_THUMB_PX;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    // The middle square, with anything transparent on white.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, OFFER_THUMB_PX, OFFER_THUMB_PX);
    ctx.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      OFFER_THUMB_PX,
      OFFER_THUMB_PX,
    );
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.72));
    if (!blob || blob.size > OFFER_THUMB_MAX_BYTES) return null;
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
}

// Pictures of the first images in a batch, as many as are made in the time allowed.
export async function makeOfferThumbnails(entries) {
  const thumbs = [];
  if (typeof createImageBitmap !== 'function') return thumbs;
  const deadline = performance.now() + OFFER_THUMBS_BUDGET_MS;
  for (let i = 0; i < entries.length && thumbs.length < OFFER_THUMBS_MAX; i++) {
    const file = entries[i].file;
    if (!canPreview(file.type, file.size)) continue;
    if (performance.now() > deadline) break;
    try {
      const bytes = await makeOfferThumbnail(file);
      if (bytes) thumbs.push({ index: i, bytes });
    } catch {}
  }
  return thumbs;
}

export function describeOfferTitle(count, firstLabel) {
  return count === 1 ? (firstLabel || '1 file') : `${count.toLocaleString()} files`;
}

function buildOfferNames(files, from, to) {
  const list = document.createElement('ul');
  list.className = 'offer-names';
  for (let i = from; i < to; i++) {
    const item = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'offer-name';
    name.translate = false;
    name.textContent = files[i].label;
    const size = document.createElement('span');
    size.className = 'offer-size';
    size.textContent = formatBytes(files[i].size);
    item.append(name, size);
    list.appendChild(item);
  }
  return list;
}

function offerNote(text) {
  const note = document.createElement('p');
  note.className = 'offer-note';
  note.textContent = text;
  return note;
}

// What a batch holds, for its row: pictures, the first names with their sizes, the other
// names behind "more files", and a count of any the offer could not name. A single file's name is
// the row's title, and its size stands under it.
export function buildOfferBody({ files, more = null, thumbs = [] }) {
  const body = document.createElement('div');
  body.className = 'offer';
  if (thumbs.length > 0) {
    const strip = document.createElement('div');
    strip.className = 'offer-thumbs';
    for (const t of thumbs) {
      const img = document.createElement('img');
      img.className = 'offer-thumb';
      img.alt = files[t.index] ? files[t.index].label : '';
      img.translate = false;
      img.decoding = 'async';
      img.onerror = () => img.remove();
      img.src = t.src;
      strip.appendChild(img);
    }
    body.appendChild(strip);
  }
  const first = files.length > OFFER_ROW_NAMES + 1 ? OFFER_ROW_NAMES : files.length;
  if (files.length > 1 || more?.count) body.appendChild(buildOfferNames(files, 0, first));
  const rest = files.length - first;
  if (rest > 0) {
    const all = document.createElement('details');
    all.className = 'offer-rest';
    const summary = document.createElement('summary');
    summary.textContent = `${rest.toLocaleString()} more ${rest === 1 ? 'file' : 'files'}`;
    all.appendChild(summary);
    // Listed when opened, not before: a batch can name thousands of files.
    all.addEventListener('toggle', () => {
      if (!all.open || all.childElementCount > 1) return;
      const to = Math.min(files.length, first + OFFER_ROW_NAMES_MAX);
      all.appendChild(buildOfferNames(files, first, to));
      if (to < files.length) all.appendChild(offerNote(`and ${(files.length - to).toLocaleString()} more`));
    });
    body.appendChild(all);
  }
  if (more && more.count > 0) {
    body.appendChild(offerNote(
      `and ${more.count.toLocaleString()} more ${more.count === 1 ? 'file' : 'files'}, too many to name (${formatBytes(more.bytes)})`,
    ));
  }
  return body;
}

export function outboundOfferView(offer) {
  return {
    files: offer.entries.map((entry) => ({
      label: getOutboundEntryDisplayName(entry),
      size: Math.max(0, Number(entry.file && entry.file.size) || 0),
    })),
    thumbs: offer.thumbs.map((t) => ({ index: t.index, src: jpegDataUrl(t.bytes) })),
  };
}

export class NotAcceptedError extends Error {
  constructor() {
    super('Not part of an accepted batch');
    this.name = 'NotAcceptedError';
  }
}

/* ---------- Files interrupted on their way in ---------- */

export class ResumeRefusedError extends Error {
  constructor() {
    super('Cannot continue: this device does not have the first part of that file');
    this.name = 'ResumeRefusedError';
  }
}

// Stands in for a row when a transfer should leave no trace on screen.
export const SILENT_ROW = Object.freeze({
  setTitle() {},
  setStatus() {},
  setBytes() {},
  setSpeed() {},
  setProgress() {},
  setCancel() {},
  setActions() {},
  setMessage() {},
  setBody() {},
  setThumbnail() {},
  setFingerprint() {},
  setOutcome() {},
  reveal() {},
  destroy() {},
});

// The errors a receive loop sees when its connection is torn down under it.
export function isLinkLossError(err) {
  const message = err && typeof err.message === 'string' ? err.message : '';
  return message === 'channel closed' || message === 'destroyed';
}

// One receive loop per file at a time. An earlier attempt at a file can still be
// running here when its continuation arrives: it had the rest of the file queued when the
// link dropped, or it is in the middle of a write. What it leaves behind (the complete
// file, a partial one, or nothing) decides what the continuation is, so the continuation
// waits for it. Bounded by the number of transfers that can be open at once.
export const INBOUND_ATTEMPT_WAIT_MS = 60 * 1000;
