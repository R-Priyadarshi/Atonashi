/**
 * Seen once
 *
 * A photo or a message can be sent to be seen once. It travels like a message: whatever the
 * other device chose for files, it is held in that tab's memory, never written anywhere,
 * and shown once, when the person there asks. Closing it, or leaving the tab, lets it go.
 * Nothing stops a screenshot or a second camera: what goes is the copy.
 *
 * A video, a recording (a voice note, a song) or a text file goes the same way, to
 * a device that takes them (view-media-v1). A video or a recording plays once, from the
 * page's memory, with nothing to download; a text is shown like a message to read once.
 *
 * A photo, a text or a PDF can go to be printed instead (print-only.js). It is held the
 * same way until the person there is done with it, however often they print it.
 */

import { mediaType, photoType, showableText, HEAD_BYTES } from '../file-check.js';
import { PrintRoom } from '../print-only.js';
import { readPdf } from '../scan-pdf.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { addActivity } from './activity.js';
import { createTransferLedgerEntry, createTransferLedgerTransfer } from './transfer-log.js';
import { motionAllowed } from './devices-line.js';
import { refuseSend, updateSendButton } from './dashboard.js';
import { ownScans } from './tools.js';
import { tellArrival } from './arrivals.js';
import { linkKeying } from '../link/keys.js';
import { startOutboundTransfer } from '../link/outbound.js';

const seenOnceRowEl = document.getElementById('seen-once-row');
const seenOnceInput = document.getElementById('seen-once');
const printOnlyRowEl = document.getElementById('print-only-row');
const printOnlyInput = document.getElementById('print-only');
// The two ways to send a file that is not kept there: its tick box, what a file
// is to it, and the most one of that kind may weigh.
const HELD_WAYS = Object.freeze({
  once: { row: seenOnceRowEl, input: seenOnceInput, kindOf: (file) => viewKindOfFile(file), most: (kind) => VIEW_LIMITS[kind] },
  print: { row: printOnlyRowEl, input: printOnlyInput, kindOf: (file) => printKindOfFile(file), most: (kind) => PRINT_LIMITS[kind] },
});

const seenOnceEl = document.getElementById('seen-once-view');
const seenOncePhotoEl = document.getElementById('seen-once-photo');
const seenOnceTextEl = document.getElementById('seen-once-text');
const seenOnceCloseBtn = document.getElementById('seen-once-close');
const seenOnceMediaEl = document.getElementById('seen-once-media');
const seenOnceStateEl = document.getElementById('seen-once-state');

const VIEW_MAX_BYTES = 25 * 1024 * 1024;
export const VIEW_MEDIA_MAX_BYTES = 100 * 1024 * 1024;
const VIEW_TEXT_MAX_BYTES = 1024 * 1024;
// What a page holds of them, unseen, at most; and how many one press sends.
const VIEW_HELD_MAX_BYTES = 200 * 1024 * 1024;
const VIEW_MAX_FILES = 10;
const VIEW_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
const VIEW_MEDIA_TYPE_RE = /^(?:video\/(?:mp4|webm|quicktime)|audio\/(?:mpeg|mp3|mp4|x-m4a|aac|ogg|opus|wav|x-wav|wave|webm|flac|x-flac))$/;
const VIEW_TEXT_TYPE_RE = /^text\/(?:plain|markdown|x-markdown|csv)$/;
const VIEW_TEXT_ENDING_RE = /\.(?:txt|md|markdown|csv|log)$/i;
export const VIEW_LIMITS = Object.freeze({ photo: VIEW_MAX_BYTES, video: VIEW_MEDIA_MAX_BYTES, recording: VIEW_MEDIA_MAX_BYTES, text: VIEW_TEXT_MAX_BYTES, print: VIEW_MEDIA_MAX_BYTES });
const PRINT_LIMITS = Object.freeze({ photo: VIEW_MAX_BYTES, text: VIEW_TEXT_MAX_BYTES, pdf: VIEW_MEDIA_MAX_BYTES });
// Each kind's row, on the device it goes to: while it waits, its button, and once it is gone.
export const VIEW_WORDS = Object.freeze({
  photo: { waiting: 'A photo to see once', action: 'See', hint: 'See the photo once', done: 'A photo, seen once', after: 'Seen once. Nothing of it was kept.' },
  video: { waiting: 'A video to see once', action: 'Play', hint: 'Play the video once', done: 'A video, seen once', after: 'Watched once. Nothing of it was kept.' },
  recording: { waiting: 'A recording to hear once', action: 'Play', hint: 'Play the recording once', done: 'A recording, heard once', after: 'Heard once. Nothing of it was kept.' },
  text: { waiting: 'A text to read once', action: 'Read', hint: 'Read the text once', done: 'A text, read once', after: 'Read once. Nothing of it was kept.' },
  message: { waiting: 'A message to read once', action: 'Read', hint: 'Read the message once', done: 'A message, read once', after: 'Read once. Nothing of it was kept.' },
  print: { waiting: 'Something to print, not to keep', action: 'Print', hint: 'Open the print window', done: 'Printed, and let go', after: 'Nothing of it was kept here.' },
});

const seenOnceHeld = new Set();
let seenOnceBytes = 0;
let seenOnceOpen = null;

export function reserveSeenOnce(bytes) {
  if (seenOnceBytes + bytes > VIEW_HELD_MAX_BYTES) return false;
  seenOnceBytes += bytes;
  return true;
}

export function releaseSeenOnce(bytes) {
  seenOnceBytes = Math.max(0, seenOnceBytes - bytes);
}

// What a chosen file would be shown as, by its type ('photo', 'video', 'recording' or
// 'text'), or ''. Its bytes are checked before it goes (showKinds).
export function viewKindOfFile(file) {
  const type = String(file.type || '').toLowerCase();
  if (VIEW_TYPES.has(type)) return 'photo';
  if (VIEW_MEDIA_TYPE_RE.test(type)) return type.startsWith('audio/') ? 'recording' : 'video';
  if (VIEW_TEXT_TYPE_RE.test(type) || ((!type || type.startsWith('text/')) && VIEW_TEXT_ENDING_RE.test(file.name || ''))) return 'text';
  return '';
}

// What it would be printed as: 'photo', 'text' or 'pdf', or ''.
function printKindOfFile(file) {
  const kind = viewKindOfFile(file);
  if (kind === 'photo' || kind === 'text') return kind;
  return file.type === 'application/pdf' || (!file.type && /\.pdf$/i.test(file.name || '')) ? 'pdf' : '';
}

// The files chosen can go that way: few enough, small enough, and each a kind that can.
function heldEligible({ kindOf, most }, entries) {
  if (!Array.isArray(entries) || entries.length < 1 || entries.length > VIEW_MAX_FILES) return false;
  let total = 0;
  for (const entry of entries) {
    const file = entry && entry.file;
    const size = file ? Number(file.size) || 0 : 0;
    const kind = file ? kindOf(file) : '';
    if (!kind || size < 1 || size > most(kind)) return false;
    total += size;
  }
  return total <= VIEW_HELD_MAX_BYTES;
}

// The way that is ticked, 'once' or 'print', where the files chosen can go so; or ''.
export function heldWanted() {
  return Object.keys(HELD_WAYS).find((how) => HELD_WAYS[how].input?.checked && heldEligible(HELD_WAYS[how], page.pendingOutboundEntries)) || '';
}

// Anything but photos to see once needs a device that takes it, and so does a PDF to
// print that is not one of Atonashi's own.
export function heldGateOptions(how) {
  const some = (test) => page.pendingOutboundEntries.some((entry) => test(entry.file));
  if (how === 'print') return { text: true, photos: true, print: true, pdf: some((file) => printKindOfFile(file) === 'pdf' && !ownScans.has(file)) };
  return { text: true, view: true, photos: true, media: some((file) => viewKindOfFile(file) !== 'photo') };
}

export function renderHeldChoice() {
  for (const way of Object.values(HELD_WAYS)) {
    if (!way.row) continue;
    const eligible = heldEligible(way, page.pendingOutboundEntries);
    way.row.hidden = !eligible;
    if (!eligible) way.input.checked = false;
  }
}

// A scan of Atonashi's own that was chosen as a file is told by its bytes, once Print only is ticked.
async function knowScans() {
  for (const { file } of page.pendingOutboundEntries) {
    if (printKindOfFile(file) !== 'pdf' || ownScans.has(file) || file.size > PRINT_LIMITS.pdf) continue;
    if (readPdf(new Uint8Array(await file.arrayBuffer()))) ownScans.add(file);
  }
  updateSendButton();
}

// Each file by its own bytes, before it goes to be printed: 'print' for each, or null once one is
// something else than it says.
export async function printKinds(entries) {
  for (const { file } of entries) {
    const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
    const kind = printKindOfFile(file);
    const right = kind === 'photo' ? photoType(head) : (kind === 'pdf' ? pdfHead(head) : showableText(new Uint8Array(await file.arrayBuffer())) !== null);
    if (!right) {
      refuseSend('print', `${file.name || 'A file'} cannot be printed as it is: untick Print only to send it as a file`);
      return null;
    }
  }
  return entries.map(() => 'print');
}

const pdfHead = (head) => String.fromCharCode(...head.subarray(0, 5)) === '%PDF-';

// What each file is, by its own bytes, as the other device checks it: the kinds, in order,
// or null once one cannot be shown (and the line under Send says which).
export async function showKinds(entries) {
  const kinds = [];
  for (const entry of entries) {
    const kind = await showKind(entry.file).catch(() => '');
    if (!kind) {
      refuseSend('once', `${entry.file.name || 'A file'} cannot be shown once as it is: untick Show only to send it as a file`);
      return null;
    }
    kinds.push(kind);
  }
  return kinds;
}

export async function showKind(file) {
  const wanted = viewKindOfFile(file);
  if (wanted === 'text') return showableText(new Uint8Array(await file.arrayBuffer())) !== null ? 'text' : '';
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  if (photoType(head)) return 'photo';
  const media = mediaType(head);
  if (!media) return '';
  // A WebM or MP4 can hold sound alone: what it was chosen as says which.
  return media.startsWith('audio/') || wanted === 'recording' ? 'recording' : 'video';
}

export const VIEW_LEDGER_TITLES = Object.freeze({
  photo: 'Photo to see once',
  video: 'Video to see once',
  recording: 'Recording to hear once',
  text: 'Text to read once',
  print: 'Something to print',
});

// One after another on each connection, so the other device holds as little as it can.
export function sendSeenOnce(entries, targets, weight) {
  const toPrint = entries[0].show === 'print';
  const ledgerEntry = createTransferLedgerEntry({
    direction: 'out',
    source: 'files',
    count: entries.length * targets.length,
    totalBytes: entries.reduce((sum, entry) => sum + (Number(entry.file.size) || 0), 0) * targets.length,
    title: entries.length === 1 ? VIEW_LEDGER_TITLES[entries[0].show] : `${entries.length} things to ${toPrint ? 'print' : 'see once'}`,
    detail: toPrint ? 'Sending to be printed' : 'Sending to see once',
  });
  addActivity('transfer', `Sending ${entries.length === 1 ? 'one thing' : `${entries.length} things`} to be ${toPrint ? 'printed' : 'seen once'}`);
  for (const l of targets) {
    (async () => {
      for (const entry of entries) {
        const ledgerTransfer = createTransferLedgerTransfer(ledgerEntry, {
          title: VIEW_LEDGER_TITLES[entry.show],
          ours: true,
          totalBytes: Number(entry.file.size) || 0,
          state: 'queued',
        });
        await startOutboundTransfer(l, { file: entry.file }, { weight, keying: linkKeying(l), ledgerTransfer, view: entry.show }).catch(() => false);
      }
    })();
  }
}

// What arrived to be seen once, by its bytes alone: { kind, blob }, { kind: 'text', text },
// or null when it is nothing this page can show. `hint` is what the sender said it is: it
// only tells a recording in a WebM or MP4 from a video, and what is to be printed from what is
// to be seen: { kind: 'print', as: 'photo' | 'text' | 'pdf', blob or text }.
export async function readShown(blob, hint) {
  const head = new Uint8Array(await blob.slice(0, HEAD_BYTES).arrayBuffer());
  const photo = photoType(head);
  if (hint === 'print') {
    if (photo) return { kind: 'print', as: 'photo', blob: new Blob([blob], { type: photo }) };
    if (pdfHead(head)) return { kind: 'print', as: 'pdf', blob };
    const words = blob.size <= VIEW_TEXT_MAX_BYTES ? showableText(new Uint8Array(await blob.arrayBuffer())) : null;
    return words === null ? null : { kind: 'print', as: 'text', text: words };
  }
  if (photo) return blob.size <= VIEW_MAX_BYTES ? { kind: 'photo', blob: new Blob([blob], { type: photo }) } : null;
  const media = mediaType(head);
  if (media) {
    return { kind: media.startsWith('audio/') || hint === 'recording' ? 'recording' : 'video', blob: new Blob([blob], { type: media }) };
  }
  if (blob.size > VIEW_TEXT_MAX_BYTES) return null;
  const text = showableText(new Uint8Array(await blob.arrayBuffer()));
  return text === null ? null : { kind: 'text', text };
}

// Something to see once has arrived: its row offers it, once.
export function offerSeenOnce(row, item) {
  const words = VIEW_WORDS[item.kind];
  const toPrint = item.kind === 'print';
  tellArrival(item.kind === 'message' ? 'message' : (toPrint ? 'to-print' : 'seen-once'));
  item.row = row;
  seenOnceHeld.add(item);
  row.setTitle(words.waiting, { ours: true });
  row.setStatus('Received');
  row.setOutcome(toPrint
    ? 'It can be printed here and is not saved. It is gone when you press Done, or when the devices disconnect.'
    : 'Shown here once and never saved: it is gone as soon as you close it.', { ok: true });
  row.setActions([{
    label: words.action,
    title: words.hint,
    primary: true,
    onClick: () => { (toPrint ? printHeld : openSeenOnce)(item); },
  }]);
  row.setAwaited(words.waiting);
  if (E2E_STATE) E2E_STATE.seenOnceWaiting = seenOnceHeld.size;
}

/* What came to be printed, and not kept: printed as often as is wanted, and gone when
 * the person says so, or with the session. */
const printRoom = new PrintRoom(document.getElementById('print-room'));

async function printHeld(item) {
  if (!seenOnceHeld.has(item)) return;
  item.row.setActions([]);
  const printed = await printRoom.print({ kind: item.as, blob: item.blob, text: item.text }).catch(() => false);
  if (!seenOnceHeld.has(item)) return;
  if (E2E_STATE) E2E_STATE.printed = (E2E_STATE.printed || 0) + (printed ? 1 : 0);
  if (!printed) item.row.setOutcome('This browser cannot print it without saving it. Nothing of it is kept.', { warn: true });
  item.row.setActions([
    ...(printed ? [{ label: 'Print again', title: VIEW_WORDS.print.hint, onClick: () => { printHeld(item); } }] : []),
    { label: 'Done', title: 'Let it go: nothing of it is kept', primary: true, onClick: () => { letGoPrinted(item); } },
  ]);
}

function letGoPrinted(item) {
  if (!seenOnceHeld.delete(item)) return;
  printRoom.clear();
  item.blob = null;
  item.text = null;
  releaseSeenOnce(item.bytes);
  item.row.setActions([]);
  item.row.setTitle(VIEW_WORDS.print.done, { ours: true });
  item.row.setOutcome(VIEW_WORDS.print.after, { ok: true });
  if (E2E_STATE) E2E_STATE.seenOnceWaiting = seenOnceHeld.size;
}

// The address a video or a recording plays from while it is open; revoked when it closes.
let seenOnceMediaUrl = '';

async function openSeenOnce(item) {
  if (!seenOnceHeld.has(item) || !seenOnceEl) return;
  closeSeenOnce();
  seenOnceHeld.delete(item);
  seenOnceOpen = item;
  item.row.setActions([]);
  if (seenOnceStateEl) seenOnceStateEl.textContent = '';
  if (item.kind === 'message' || item.kind === 'text') {
    seenOnceTextEl.textContent = item.text;
    seenOnceTextEl.hidden = false;
  } else if (item.kind === 'video' || item.kind === 'recording') {
    seenOnceMediaUrl = URL.createObjectURL(item.blob);
    seenOnceMediaEl.classList.toggle('is-sound', item.kind === 'recording');
    seenOnceMediaEl.src = seenOnceMediaUrl;
    seenOnceMediaEl.hidden = false;
    // Pressed Play: it starts at once.
    seenOnceMediaEl.play().catch(() => {});
  } else {
    const url = URL.createObjectURL(item.blob);
    seenOncePhotoEl.src = url;
    seenOncePhotoEl.hidden = false;
    // Once it is drawn, nothing on the page leads back to the bytes.
    try { await seenOncePhotoEl.decode(); } catch {}
    URL.revokeObjectURL(url);
  }
  item.blob = null;
  item.text = null;
  if (seenOnceOpen !== item) return;
  seenOnceEl.hidden = false;
  if (seenOnceCloseBtn) seenOnceCloseBtn.focus();
  if (E2E_STATE) {
    E2E_STATE.seenOnceOpened = (E2E_STATE.seenOnceOpened || 0) + 1;
    E2E_STATE.seenOnceWaiting = seenOnceHeld.size;
  }
}

function closeSeenOnce() {
  const item = seenOnceOpen;
  if (!item) return;
  seenOnceOpen = null;
  if (seenOnceEl) {
    seenOnceEl.hidden = true;
    // A dissolve that was under way ends with it.
    if (typeof seenOnceEl.getAnimations === 'function') for (const a of seenOnceEl.getAnimations()) a.cancel();
  }
  if (seenOnceCloseBtn) seenOnceCloseBtn.disabled = false;
  if (seenOncePhotoEl) {
    seenOncePhotoEl.removeAttribute('src');
    seenOncePhotoEl.hidden = true;
  }
  if (seenOnceMediaEl) {
    seenOnceMediaEl.pause();
    seenOnceMediaEl.removeAttribute('src');
    // Lets the browser drop what it decoded.
    seenOnceMediaEl.load();
    seenOnceMediaEl.hidden = true;
  }
  if (seenOnceMediaUrl) {
    URL.revokeObjectURL(seenOnceMediaUrl);
    seenOnceMediaUrl = '';
  }
  if (seenOnceTextEl) {
    seenOnceTextEl.textContent = '';
    seenOnceTextEl.hidden = true;
  }
  if (seenOnceStateEl) seenOnceStateEl.textContent = '';
  releaseSeenOnce(item.bytes);
  item.row.setTitle(VIEW_WORDS[item.kind].done, { ours: true });
  item.row.setOutcome(VIEW_WORDS[item.kind].after, { ok: true });
  if (E2E_STATE) E2E_STATE.seenOnceClosed = (E2E_STATE.seenOnceClosed || 0) + 1;
}

// The session is over: what was not seen goes unseen.
export function dropSeenOnce() {
  closeSeenOnce();
  printRoom.clear();
  for (const item of seenOnceHeld) {
    item.blob = null;
    item.text = null;
  }
  seenOnceHeld.clear();
  seenOnceBytes = 0;
  if (E2E_STATE) E2E_STATE.seenOnceWaiting = 0;
}

// Closed with its button, it dissolves first, so that what was shown is seen to go; Esc,
// another tab and the end of the session close it at once, as does a device set to less motion.
function dissolveSeenOnce() {
  const item = seenOnceOpen;
  if (!item || !seenOnceEl) return;
  if (!motionAllowed() || typeof seenOnceEl.animate !== 'function') {
    closeSeenOnce();
    return;
  }
  if (seenOnceCloseBtn) seenOnceCloseBtn.disabled = true;
  const fade = seenOnceEl.animate(
    [{ opacity: 1 }, { opacity: 0, filter: 'blur(6px)', transform: 'scale(0.98)' }],
    { duration: 260, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
  );
  const done = () => {
    if (seenOnceOpen === item) closeSeenOnce();
  };
  fade.finished.then(done, done);
}

export function startSeenOnce() {
  // To be seen once or to be printed: one or the other.
  for (const { input } of Object.values(HELD_WAYS)) {
    if (!input) continue;
    input.onchange = () => {
      if (input.checked) for (const way of Object.values(HELD_WAYS)) if (way.input && way.input !== input) way.input.checked = false;
      updateSendButton();
      if (printOnlyInput?.checked) knowScans().catch(() => {});
    };
  }

  if (seenOnceCloseBtn) seenOnceCloseBtn.onclick = dissolveSeenOnce;
  if (seenOnceEl) {
    // No "save image" or "save video" from a menu, and nothing to drag out.
    seenOnceEl.addEventListener('contextmenu', (event) => event.preventDefault());
    seenOnceEl.addEventListener('dragstart', (event) => event.preventDefault());
  }
  if (seenOnceMediaEl) {
    // A video that turns out to hold only sound is shown as a recording.
    seenOnceMediaEl.addEventListener('loadedmetadata', () => {
      if (!seenOnceMediaEl.videoWidth) seenOnceMediaEl.classList.add('is-sound');
      if (E2E_STATE) E2E_STATE.seenOnceMedia = { width: seenOnceMediaEl.videoWidth, duration: seenOnceMediaEl.duration };
    });
    seenOnceMediaEl.addEventListener('error', () => {
      if (!seenOnceOpen || !seenOnceMediaUrl) return;
      seenOnceMediaEl.hidden = true;
      if (seenOnceStateEl) seenOnceStateEl.textContent = 'This browser cannot play it. Nothing of it was kept.';
    });
  }
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !seenOnceOpen) return;
    // This Esc was for the photo, not for a quick exit.
    event.preventDefault();
    closeSeenOnce();
  });
  // Turning to another tab or app is leaving it.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && seenOnceOpen) closeSeenOnce();
  });
}
