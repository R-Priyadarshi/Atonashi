/**
 * What was chosen to be sent: with a button, dropped on the page, or pasted.
 */

import { jpegDataUrl } from '../offer.js';
import { editable } from '../photo-edit.js';
import { page } from './state.js';
import {
  fileInput, folderInput, pickSendFolderBtn, sendFileBtn, editPhotosBtn, editorViewEl,
} from './elements.js';
import {
  formatBytes, sanitizeFileName, sanitizeRelativeTransferPath, getOutboundEntryDisplayName,
} from './format.js';
import { addActivity, setStatus } from './activity.js';
import { motionAllowed } from './devices-line.js';
import { detectSenderFolderUploadCapable, updateSendButton } from './dashboard.js';
import { bringIntoView } from './into-view.js';
import { checkDetails, countOf, detailsNote } from './details-check.js';
import { makeOfferThumbnail } from './offers.js';
import { isPicture } from './write-and-draw.js';
import { canPreview } from '../link/frames.js';

const sendSelectionSummaryEl = document.getElementById('send-selection-summary');
const sendDropzoneEl = document.getElementById('send-dropzone');
const sendDropzoneTitleEl = document.getElementById('send-dropzone-title');
const sendDropzoneHintEl = document.getElementById('send-dropzone-hint');
const plainNamesRowEl = document.getElementById('plain-names-row');
// The elements a file drag has entered and not yet left (handleFileDrag).
const fileDragTargets = new Set();

/* ---------- What was chosen to be sent ---------- */

export function buildOutboundEntriesFromInput(fileList, { preferRelativePath = false } = {}) {
  const files = Array.from(fileList || []);
  const entries = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (!file) continue;
    const relativePath = preferRelativePath
      ? sanitizeRelativeTransferPath(file.webkitRelativePath || '')
      : null;
    const name = sanitizeFileName(file.name || '') || 'unnamed';
    entries.push({
      file,
      name,
      relativePath,
    });
  }

  return entries;
}

export function clearOutboundPickerValues() {
  if (fileInput) {
    try { fileInput.value = ''; } catch {}
  }
  if (folderInput) {
    try { folderInput.value = ''; } catch {}
  }
}

export function inferOutboundSource(entries) {
  const list = Array.isArray(entries) ? entries : [];
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (sanitizeRelativeTransferPath(entry && entry.relativePath)) return 'folder';
  }
  return list.length > 0 ? 'files' : 'none';
}

export function renderSendDropzone() {
  if (!sendDropzoneEl) return;

  const folderUploadCapable = detectSenderFolderUploadCapable();
  const count = Array.isArray(page.pendingOutboundEntries) ? page.pendingOutboundEntries.length : 0;
  const staged = count > 0;
  const source = inferOutboundSource(page.pendingOutboundEntries);
  const dragging = page.filesDraggedOver;

  let title = folderUploadCapable ? 'Drop files or folders here' : 'Drop files here';
  let hint = 'or tap to choose files';

  if (dragging) {
    title = 'Release to add';
    hint = folderUploadCapable ? 'Folders keep their layout.' : 'Files are added to the list.';
  } else if (staged && source === 'folder') {
    title = `${count} file${count === 1 ? '' : 's'} from a folder`;
    hint = 'Drop or choose again to replace the selection.';
  } else if (staged) {
    title = `${count} file${count === 1 ? '' : 's'} chosen`;
    hint = 'Drop or choose again to replace the selection.';
  }

  if (page.dropzoneNote && !dragging) hint = page.dropzoneNote;

  if (sendDropzoneTitleEl) sendDropzoneTitleEl.textContent = title;
  if (sendDropzoneHintEl) sendDropzoneHintEl.textContent = hint;

  sendDropzoneEl.classList.toggle('send-dropzone-staged', staged);
  sendDropzoneEl.classList.toggle('send-dropzone-drag', dragging);
  // The whole window says so too, wherever the box is scrolled (app.css, body[data-drop]).
  if (dragging) document.body.dataset.drop = title;
  else delete document.body.dataset.drop;
}

// What is chosen lies in the box it was dropped on, the pictures as they are and other files as
// sheets with their kind. Once it is sent, it leaves upwards, to the thread.
const chosenEl = document.getElementById('chosen');
const CHOSEN_MOST = 5;
let chosenRound = 0;

function chosenSheet({ file }) {
  const sheet = document.createElement('span');
  sheet.className = 'chosen-sheet';
  const [, kind = ''] = /\.([a-z0-9]{1,4})$/i.exec(file.name) || [];
  sheet.textContent = kind.toUpperCase();
  return sheet;
}

async function renderChosen() {
  const round = ++chosenRound;
  const entries = page.pendingOutboundEntries;
  if (!entries.length) {
    if (motionAllowed() && chosenEl.checkVisibility?.()) {
      const leaves = { opacity: 0, transform: 'translateY(-28px) scale(0.7)' };
      await Promise.allSettled([...chosenEl.children].map((sheet, i) => sheet
        .animate([{}, leaves], { duration: 300, delay: 45 * i, easing: 'ease-in', fill: 'forwards' }).finished));
    }
    if (round !== chosenRound) return;
    chosenEl.replaceChildren();
    chosenEl.hidden = true;
    return;
  }
  const more = entries.length - CHOSEN_MOST;
  const shown = entries.slice(0, more > 0 ? CHOSEN_MOST - 1 : CHOSEN_MOST);
  const sheets = shown.map(chosenSheet);
  if (more > 0) sheets.push(Object.assign(document.createElement('span'), { className: 'chosen-sheet', textContent: `+${more + 1}` }));
  sheets.forEach((sheet, i) => {
    sheet.translate = false;
    sheet.style.setProperty('--n', i);
  });
  chosenEl.replaceChildren(...sheets);
  chosenEl.hidden = false;
  for (const [i, { file }] of shown.entries()) {
    if (!canPreview(file.type, file.size)) continue;
    // One after another, so that large photos do not fill the memory together.
    const bytes = await makeOfferThumbnail(file).catch(() => null);
    if (round !== chosenRound) return;
    if (bytes) sheets[i].replaceChildren(Object.assign(new Image(), { src: jpegDataUrl(bytes), alt: '' }));
  }
}

export function syncOutboundSelectionSummary() {
  if (!sendSelectionSummaryEl) return;
  const count = Array.isArray(page.pendingOutboundEntries) ? page.pendingOutboundEntries.length : 0;

  const totalBytes = page.pendingOutboundEntries.reduce((sum, entry) => {
    const size = Number(entry && entry.file && entry.file.size);
    return sum + (Number.isFinite(size) && size > 0 ? size : 0);
  }, 0);
  const sizeText = totalBytes > 0 ? ` (${formatBytes(totalBytes)})` : '';

  let text = 'No files chosen yet.';
  if (count > 0 && page.pendingOutboundSource === 'folder') {
    const first = page.pendingOutboundEntries[0];
    const safePath = sanitizeRelativeTransferPath(first && first.relativePath);
    const root = safePath ? safePath.split('/')[0] : 'folder';
    text = `Folder “${root}” ready: ${count} file${count === 1 ? '' : 's'}${sizeText}. The folder layout is kept.`;
  } else if (count === 1) {
    text = `1 file ready: ${getOutboundEntryDisplayName(page.pendingOutboundEntries[0])}${sizeText}.`;
  } else if (count > 1) {
    text = `${count} files ready to send${sizeText}.`;
  }
  sendSelectionSummaryEl.textContent = count > 0 ? `${text}${detailsNote()}` : text;
  sendSelectionSummaryEl.classList.toggle('notranslate', count === 1 || page.pendingOutboundSource === 'folder');
  // A folder's names are its shape: it goes as it is.
  if (plainNamesRowEl) plainNamesRowEl.hidden = page.pendingOutboundSource === 'folder';
  if (editPhotosBtn) editPhotosBtn.hidden = !editorViewEl || !page.pendingOutboundEntries.some((entry) => editable(entry.file));
}

export function setPendingOutboundEntries(entries, source = 'none') {
  page.dropzoneNote = '';
  page.pendingOutboundEntries = Array.isArray(entries) ? entries.filter(Boolean) : [];
  if (page.pendingOutboundEntries.length < 1) {
    page.pendingOutboundSource = 'none';
  } else {
    // Source is derived from captured metadata; callers cannot force
    // "folder" mode when no relative paths were actually provided.
    const inferred = inferOutboundSource(page.pendingOutboundEntries);
    page.pendingOutboundSource = inferred === 'none' ? source : inferred;
  }
  checkDetails(page.pendingOutboundEntries);
  syncOutboundSelectionSummary();
  renderSendDropzone();
  renderChosen();
  // The next thing to press.
  if (page.pendingOutboundEntries.length) bringIntoView(sendFileBtn);
}

function noteInDropzone(text) {
  page.dropzoneNote = text;
  setStatus(text);
  renderSendDropzone();
}

/* ---------- Plain names ----------
 *
 * A name can say more than the file: whose it is, where, what it is about. Ticked, each file
 * goes as photo-1.jpg, video-1.mp4, audio-1.m4a or file-1.pdf, by its type, keeping only the
 * ending a device needs to open it. The offer, the transfer and both rows show that name, so
 * the two people talk about the same file. Wrapping a file copies none of its bytes.
 */

const PLAIN_STEMS = [['image/', 'photo'], ['video/', 'video'], ['audio/', 'audio']];

export function withPlainNames(entries) {
  const counts = new Map();
  return entries.map((entry) => {
    const { file } = entry;
    const type = String(file.type || '');
    const stem = (PLAIN_STEMS.find(([prefix]) => type.startsWith(prefix)) || [null, 'file'])[1];
    counts.set(stem, (counts.get(stem) || 0) + 1);
    const ending = /\.([a-z0-9]{1,8})$/i.exec(file.name || '');
    const name = `${stem}-${counts.get(stem)}${ending ? `.${ending[1].toLowerCase()}` : ''}`;
    return { ...entry, file: new File([file], name, { type: file.type }), name };
  });
}

/* ---------- Dropped files and folders ---------- */

function readWebkitEntryFile(entry) {
  return new Promise((resolve, reject) => {
    try {
      entry.file(resolve, reject);
    } catch (err) {
      reject(err);
    }
  });
}

function readAllWebkitDirectoryEntries(reader) {
  return new Promise((resolve, reject) => {
    const out = [];
    const pump = () => {
      try {
        reader.readEntries((batch) => {
          if (!Array.isArray(batch) || batch.length < 1) {
            resolve(out);
            return;
          }
          out.push(...batch);
          pump();
        }, reject);
      } catch (err) {
        reject(err);
      }
    };
    pump();
  });
}

async function collectOutboundEntriesFromWebkitEntry(entry, parentPath = '') {
  if (!entry) return [];

  if (entry.isFile) {
    const file = await readWebkitEntryFile(entry);
    const name = sanitizeFileName((file && file.name) || entry.name || '') || 'unnamed';
    return [{
      file,
      name,
      relativePath: parentPath ? sanitizeRelativeTransferPath(`${parentPath}/${name}`) : null,
    }];
  }

  if (!entry.isDirectory || typeof entry.createReader !== 'function') return [];

  const dirName = sanitizeFileName(entry.name || '');
  if (!dirName) return [];

  const nextParent = parentPath ? `${parentPath}/${dirName}` : dirName;
  const reader = entry.createReader();
  const children = await readAllWebkitDirectoryEntries(reader);
  const out = [];

  for (let i = 0; i < children.length; i++) {
    const nested = await collectOutboundEntriesFromWebkitEntry(children[i], nextParent);
    if (nested.length > 0) out.push(...nested);
  }

  return out;
}

async function collectOutboundEntriesFromHandle(handle, parentPath = '') {
  if (!handle || typeof handle !== 'object') return [];

  if (handle.kind === 'file' && typeof handle.getFile === 'function') {
    const file = await handle.getFile();
    const name = sanitizeFileName((file && file.name) || handle.name || '') || 'unnamed';
    return [{
      file,
      name,
      relativePath: parentPath ? sanitizeRelativeTransferPath(`${parentPath}/${name}`) : null,
    }];
  }

  if (handle.kind !== 'directory' || typeof handle.values !== 'function') return [];

  const dirName = sanitizeFileName(handle.name || '');
  if (!dirName) return [];

  const nextParent = parentPath ? `${parentPath}/${dirName}` : dirName;
  const out = [];

  // FileSystemDirectoryHandle is async-iterable in Chromium.
  for await (const child of handle.values()) {
    const nested = await collectOutboundEntriesFromHandle(child, nextParent);
    if (nested.length > 0) out.push(...nested);
  }

  return out;
}

async function buildOutboundEntriesFromDataTransfer(dataTransfer) {
  const items = dataTransfer ? Array.from(dataTransfer.items || []) : [];
  const files = dataTransfer ? Array.from(dataTransfer.files || []) : [];
  const fileItems = items.filter((item) => item && item.kind === 'file');

  // A drop can only be read while its event is being dispatched. Everything is asked
  // for here, before the first await. Asking item by item further down would find every
  // item after the first one already empty, and only one dropped file would be staged.
  const pendingHandles = [];
  const webkitEntries = [];
  for (const item of fileItems) {
    if (typeof item.getAsFileSystemHandle === 'function') {
      try {
        pendingHandles.push(item.getAsFileSystemHandle());
      } catch {
        pendingHandles.push(null);
      }
    }
    if (typeof item.webkitGetAsEntry === 'function') {
      try {
        webkitEntries.push(item.webkitGetAsEntry());
      } catch {
        webkitEntries.push(null);
      }
    }
  }

  const fromHandles = [];
  let handlesComplete = pendingHandles.length > 0;
  for (const pending of pendingHandles) {
    let handle = null;
    try {
      handle = await pending;
    } catch {}
    if (!handle) {
      handlesComplete = false;
      continue;
    }
    const nested = await collectOutboundEntriesFromHandle(handle);
    if (nested.length > 0) fromHandles.push(...nested);
  }
  if (handlesComplete && fromHandles.length > 0) return fromHandles;

  const fromEntries = [];
  let entriesComplete = webkitEntries.length > 0;
  for (const entry of webkitEntries) {
    if (!entry) {
      entriesComplete = false;
      continue;
    }
    const nested = await collectOutboundEntriesFromWebkitEntry(entry);
    if (nested.length > 0) fromEntries.push(...nested);
  }
  if (entriesComplete && fromEntries.length > 0) return fromEntries;

  // Neither way read every item. Use whichever found the most, so nothing that could
  // be read is left behind.
  const fromFiles = buildOutboundEntriesFromInput(files, { preferRelativePath: false });
  return [fromHandles, fromEntries, fromFiles].reduce((best, list) => (list.length > best.length ? list : best), []);
}

function handleFileSelectionChange() {
  const entries = buildOutboundEntriesFromInput(fileInput && fileInput.files ? fileInput.files : [], {
    preferRelativePath: false,
  });
  setPendingOutboundEntries(entries, 'files');
  if (folderInput) {
    try { folderInput.value = ''; } catch {}
  }
  updateSendButton();
}

function handleFolderSelectionChange() {
  const supportsFolderUpload = detectSenderFolderUploadCapable();
  const entries = buildOutboundEntriesFromInput(folderInput && folderInput.files ? folderInput.files : [], {
    preferRelativePath: supportsFolderUpload,
  });
  const source = inferOutboundSource(entries);
  setPendingOutboundEntries(entries, source);

  if (entries.length > 0 && source !== 'folder') {
    noteInDropzone('This browser does not say which folder they are in, so they go as single files');
  }

  if (fileInput) {
    try { fileInput.value = ''; } catch {}
  }
  updateSendButton();
}

function isFileDragEvent(event) {
  const dt = event && event.dataTransfer;
  if (!dt) return false;
  const types = Array.from(dt.types || []);
  return types.includes('Files');
}

// Files dropped anywhere on the page go to the send list while the send box is on screen, as
// if dropped on it. Any other file drop is refused: one the page does not cancel makes the
// browser open the file in Atonashi's place, which would end the session.
function canTakeDroppedFiles() {
  return !!sendDropzoneEl && sendDropzoneEl.getClientRects().length > 0;
}

function setFilesDraggedOver(over) {
  if (over === page.filesDraggedOver) return;
  page.filesDraggedOver = over;
  page.dropzoneNote = '';
  renderSendDropzone();
}

// The drag is over the page while an element it entered is still there and not yet left. An
// element replaced under the pointer never gets its dragleave, so those are let go.
function handleFileDrag(event) {
  if (!isFileDragEvent(event)) return;
  const take = canTakeDroppedFiles();
  if (event.type === 'dragleave') {
    fileDragTargets.delete(event.target);
  } else {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = take ? 'copy' : 'none';
    fileDragTargets.add(event.target);
  }
  for (const target of fileDragTargets) {
    if (!target.isConnected) fileDragTargets.delete(target);
  }
  setFilesDraggedOver(take && fileDragTargets.size > 0);
}

function endFileDrag() {
  fileDragTargets.clear();
  setFilesDraggedOver(false);
}

async function handleSendDrop(event) {
  if (!isFileDragEvent(event)) return;
  event.preventDefault();
  endFileDrag();
  if (page.boardView?.visible) {
    const picture = [...event.dataTransfer.files].find(isPicture);
    if (picture) page.boardView.addPicture(picture);
    else page.boardView.say('Only pictures go onto the page. Press Hide to send any other file.');
    return;
  }
  if (!canTakeDroppedFiles()) return;

  let entries = [];
  try {
    entries = await buildOutboundEntriesFromDataTransfer(event.dataTransfer);
  } catch {
    entries = [];
  }

  if (!Array.isArray(entries) || entries.length < 1) {
    noteInDropzone('Nothing you dropped can be sent. Use Choose files or Choose a folder.');
    bringIntoView(sendDropzoneEl);
    return;
  }

  clearOutboundPickerValues();
  const source = inferOutboundSource(entries);
  setPendingOutboundEntries(entries, source);
  updateSendButton();

  const added = `${source === 'folder' ? 'Added a folder by dropping' : 'Added by dropping'}: ${countOf(entries.length, 'file')}`;
  addActivity('transfer', added);
  setStatus(added);
}

export function startChosenFiles() {
  if (fileInput) fileInput.onchange = handleFileSelectionChange;
  if (folderInput) folderInput.onchange = handleFolderSelectionChange;

  if (pickSendFolderBtn) {
    pickSendFolderBtn.onclick = () => {
      if (!folderInput || !detectSenderFolderUploadCapable()) {
        setStatus('This browser cannot choose a folder');
        return;
      }
      try { folderInput.click(); } catch {}
    };
  }

  for (const type of ['dragenter', 'dragover', 'dragleave']) document.addEventListener(type, handleFileDrag);
  document.addEventListener('drop', (event) => {
    void handleSendDrop(event);
  });
  // A drag that left from a replaced element sends its dragleave there, out of the page's reach.
  // No pointer moves during a drag, so one moving over the page means the drag is over.
  document.addEventListener('pointermove', () => {
    if (page.filesDraggedOver) endFileDrag();
  }, { passive: true });

  if (sendDropzoneEl) {
    sendDropzoneEl.addEventListener('click', () => {
      if (!fileInput) return;
      try { fileInput.click(); } catch {}
    });
    sendDropzoneEl.addEventListener('keydown', (event) => {
      const key = String(event && event.key ? event.key : '');
      if (key !== 'Enter' && key !== ' ') return;
      event.preventDefault();
      if (!fileInput) return;
      try { fileInput.click(); } catch {}
    });
  }
}
