/**
 * Where received files go: into a folder, into a download, or nowhere.
 */

import { downloadBudget, page } from './state.js';
import { E2E_STATE } from './test-state.js';
import {
  pickReceiveFolderBtn, readyDiscardBtn, readyDownloadBtn, zipBatchesInput,
} from './elements.js';
import {
  fitFileName, sanitizeFileName, sanitizeRelativeTransferPath, getTransferPathBasename,
} from './format.js';
import { addActivity, setStatus } from './activity.js';
import { getPreflightState, renderPreflight, renderStateStrip } from './dashboard.js';
import { sendReadySignal } from '../link/ready.js';
import { refreshInboundOfferChoices } from '../link/offering.js';

const receiveFolderLabel = document.getElementById('receive-folder-label');
const receiveDestinationStateEl = document.getElementById('receive-destination-state');
const zipBatchesRowEl = document.getElementById('zip-batches-row');
const askEachBatchInput = document.getElementById('ask-each-batch');
const heldDownloads = new Set(); // { release(), url }

/* ---------- Where received files go ---------- */

function getReceiveFolderName() {
  if (!page.receiveDirHandle || typeof page.receiveDirHandle !== 'object') return '';
  const raw = typeof page.receiveDirHandle.name === 'string' ? page.receiveDirHandle.name.trim() : '';
  if (!raw) return 'selected-folder';
  return sanitizeFileName(raw) || raw || 'selected-folder';
}

export function getReceiveDestinationState() {
  const folderName = getReceiveFolderName();
  const ready = !!page.localReady;

  if (folderName) {
    const shortLabel = ready ? `Save: ${folderName} (ready)` : `Save: ${folderName}`;
    const fullLabel = ready
      ? `save to folder "${folderName}" (ready)`
      : `save to folder "${folderName}" (not ready)`;
    const copyLabel = `Save destination: ${folderName}`;
    return { mode: 'saved', ready, folderName, shortLabel, fullLabel, copyLabel };
  }

  if (page.receiveSinkMode === 'download') {
    return {
      mode: 'download',
      ready,
      folderName: '',
      shortLabel: ready ? 'Download mode (ready)' : 'Download mode',
      fullLabel: ready ? 'download when finished (ready)' : 'download when finished (not ready)',
      copyLabel: 'Download mode',
    };
  }

  return {
    mode: 'discard',
    ready,
    folderName: '',
    shortLabel: ready ? 'Discard mode (ready)' : 'Discard mode',
    fullLabel: ready ? 'discard mode (ready)' : 'discard mode (not ready)',
    copyLabel: 'Discard mode',
  };
}

export function buildReceiveDestinationPath(fileName = '') {
  const state = getReceiveDestinationState();
  const safePath = sanitizeRelativeTransferPath(fileName);
  const safeFileName = safePath || (typeof fileName === 'string' ? fileName.trim() : '');
  if (state.mode === 'saved') {
    if (!safeFileName) return state.folderName || 'selected-folder';
    return `${state.folderName || 'selected-folder'}/${safeFileName}`;
  }
  if (state.mode === 'download') {
    if (!safeFileName) return 'browser download';
    return `browser download (${safeFileName})`;
  }
  if (!safeFileName) return 'discard mode';
  return `discarded (${safeFileName})`;
}

export const RECEIVE_DOWNLOAD_TEXT = 'Held in this tab’s memory until complete, then offered as a download.';
export const RECEIVE_TEST_TEXT = 'Test mode: the file is checked and not kept.';

// Where an arriving file is going, as a sentence for its row, before its name is known.
export function describeReceiveDestination() {
  const state = getReceiveDestinationState();
  if (state.mode === 'saved') return `Saving to ${buildReceiveDestinationPath()}`;
  if (state.mode === 'download') return RECEIVE_DOWNLOAD_TEXT;
  return RECEIVE_TEST_TEXT;
}

export function syncReceiveDestinationUI() {
  const state = getReceiveDestinationState();

  if (receiveFolderLabel) {
    receiveFolderLabel.textContent = state.shortLabel;
    receiveFolderLabel.classList.toggle('notranslate', !!state.folderName);
  }

  if (receiveDestinationStateEl) {
    let text = 'Not ready to receive yet.';
    if (state.ready && state.mode === 'saved') {
      text = `Ready. Incoming files are saved into “${state.folderName || 'the chosen folder'}”.`;
    } else if (state.ready && state.mode === 'download') {
      text = 'Ready. Incoming files download to this device when they finish.';
    } else if (state.ready) {
      text = 'Ready in test mode. Incoming files are checked, then discarded.';
    }
    receiveDestinationStateEl.textContent = text;
    receiveDestinationStateEl.classList.toggle('notranslate', !!state.folderName);
    receiveDestinationStateEl.classList.toggle('is-ok', !!state.ready);
  }
  // Only files held for a download can be zipped.
  if (zipBatchesRowEl) zipBatchesRowEl.hidden = !(state.ready && state.mode === 'download');

  if (E2E_STATE) {
    E2E_STATE.receiveDestinationMode = state.mode;
    E2E_STATE.receiveDestinationLabel = state.fullLabel;
  }
}

async function existsInDirectory(dirHandle, name) {
  try {
    await dirHandle.getFileHandle(name, { create: false });
    return true;
  } catch {
    return false;
  }
}

async function getUniqueReceiveFileHandle(dirHandle, proposedName, transferHexId) {
  const short = String(transferHexId || '').slice(0, 8) || 'transfer';
  const wanted = sanitizeFileName(proposedName) || `atonashi-${transferHexId}.bin`;

  // The suffix is fitted into the name, not appended to it: a name already at the length
  // limit would otherwise lose the suffix again and collide with the file it must not touch.
  const candidates = [wanted, fitFileName(wanted, ` (${short})`)];
  for (let i = 2; i <= 50; i++) candidates.push(fitFileName(wanted, ` (${short}-${i})`));

  for (const fileName of candidates) {
    if (await existsInDirectory(dirHandle, fileName)) continue;
    const fileHandle = await dirHandle.getFileHandle(fileName, { create: true });
    return { fileHandle, fileName };
  }

  // Never fall back to a name that exists: that would overwrite somebody's file.
  throw new Error('No free file name in the receive folder');
}

async function resolveReceiveWriteTarget(rootDirHandle, transferHexId, { relativePath = '', fallbackName = '' } = {}) {
  const safeRelativePath = sanitizeRelativeTransferPath(relativePath);
  const fallbackSafeName = sanitizeFileName(fallbackName) || `atonashi-${transferHexId}.bin`;

  let dirHandle = rootDirHandle;
  let parentPath = '';
  let targetName = fallbackSafeName;

  if (safeRelativePath && typeof rootDirHandle.getDirectoryHandle === 'function') {
    const parts = safeRelativePath.split('/');
    const maybeName = parts.pop();
    if (maybeName) targetName = maybeName;
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      dirHandle = await dirHandle.getDirectoryHandle(seg, { create: true });
    }
    parentPath = parts.join('/');
  } else if (safeRelativePath) {
    const baseName = getTransferPathBasename(safeRelativePath);
    if (baseName) targetName = baseName;
  }

  const { fileHandle, fileName } = await getUniqueReceiveFileHandle(dirHandle, targetName, transferHexId);
  const savedRelativePath = parentPath ? `${parentPath}/${fileName}` : fileName;
  return { fileHandle, fileName, savedRelativePath, dirHandle };
}

// "Is this name free?" and "create it" are two steps. Incoming files resolve their targets
// one at a time, so two files with the same name arriving together cannot both find the
// name free and then write into one file.
let receiveTargetTail = Promise.resolve();

export function resolveReceiveWriteTargetExclusive(rootDirHandle, transferHexId, options) {
  const run = receiveTargetTail.then(() => resolveReceiveWriteTarget(rootDirHandle, transferHexId, options));
  receiveTargetTail = run.then(() => {}, () => {});
  return run;
}

// A transfer that fails leaves the empty file it created; take it away again.
export async function removeUnfinishedReceiveFile(target) {
  if (!target || !target.dirHandle || !target.fileName) return;
  try {
    if (typeof target.dirHandle.removeEntry === 'function') await target.dirHandle.removeEntry(target.fileName);
  } catch {}
}

/* ---------- Download mode ---------- */

export function triggerBrowserDownload(url, fileName) {
  let link = null;
  try {
    link = document.createElement('a');
    link.href = url;
    link.download = fileName || 'atonashi-download.bin';
    link.rel = 'noopener';
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
    return true;
  } catch {
    return false;
  } finally {
    try { if (link) link.remove(); } catch {}
  }
}

/**
 * Hand a finished in-memory file to the browser as a download, and keep it
 * available on the row until the person removes it or the session ends.
 */
// `hold`: a file that is not what its name says waits for "Save anyway".
export function offerHeldDownload(row, held, fileName, { hold = false } = {}) {
  let url = null;
  try {
    url = URL.createObjectURL(held.blob);
  } catch {
    held.release();
    return null;
  }

  const entry = {
    url,
    released: false,
    release() {
      if (entry.released) return;
      entry.released = true;
      try { URL.revokeObjectURL(url); } catch {}
      held.release();
      heldDownloads.delete(entry);
    },
  };
  heldDownloads.add(entry);

  row.setActions([
    {
      label: hold ? 'Save anyway' : 'Save again',
      onClick: () => {
        if (!entry.released) triggerBrowserDownload(url, fileName);
      },
    },
    {
      label: 'Remove',
      title: 'Remove this file from the tab’s memory',
      onClick: () => {
        entry.release();
        row.setThumbnail(null);
        row.setActions([]);
        row.setOutcome('Removed from this tab’s memory. The copy in your downloads is yours to keep.');
      },
    },
  ]);

  if (hold) {
    row.setAwaited('A file to check');
    if (E2E_STATE) E2E_STATE.downloadsHeld = (E2E_STATE.downloadsHeld || 0) + 1;
    return entry;
  }
  triggerBrowserDownload(url, fileName);
  if (E2E_STATE) E2E_STATE.downloadsOffered = (E2E_STATE.downloadsOffered || 0) + 1;
  return entry;
}

export function releaseHeldDownloads() {
  for (const entry of Array.from(heldDownloads)) {
    try { entry.release(); } catch {}
  }
  heldDownloads.clear();
  downloadBudget.reset();
}

export const DOWNLOAD_STARTED_TEXT = 'The download has started. If your browser asked for permission or blocked it, press Save again. The file stays in this tab’s memory until you press Remove or leave the room.';

// Where files sent to this device go: chosen in the Receive box, or in an offer's row.
// Each choice is announced to the other device.
export async function chooseReceiveFolder() {
  // Re-check runtime capabilities at click time (important for tests/polyfills).
  renderPreflight();
  const pf = getPreflightState();
  if (!pf.folderSaveCapable) {
    setStatus(pf.fix || 'This browser cannot save into a folder. Use Download when finished.');
    return false;
  }

  try {
    const dir = await window.showDirectoryPicker({ mode: 'readwrite' });
    // Attempt to secure permission early.
    if (typeof dir.requestPermission === 'function') {
      try { await dir.requestPermission({ mode: 'readwrite' }); } catch {}
    }
    page.receiveDirHandle = dir;
    page.receiveSinkMode = 'folder';
    page.localReady = true;
    syncReceiveDestinationUI();
    for (const l of page.links) {
      sendReadySignal(l);
      refreshInboundOfferChoices(l);
    }
    // Locally we are "ready"; peer readiness is separate.
    setStatus('Ready to receive');
    return true;
  } catch {
    setStatus('No folder was chosen');
    return false;
  }
}

export function chooseReceiveDownload() {
  page.receiveDirHandle = null;
  page.receiveSinkMode = 'download';
  page.localReady = true;
  syncReceiveDestinationUI();
  for (const l of page.links) {
    sendReadySignal(l);
    refreshInboundOfferChoices(l);
  }
  setStatus('Ready to receive (download when finished)');
}

function chooseReceiveDiscard() {
  page.receiveDirHandle = null;
  page.receiveSinkMode = 'discard';
  page.localReady = true;
  syncReceiveDestinationUI();
  for (const l of page.links) {
    sendReadySignal(l);
    refreshInboundOfferChoices(l);
  }
  setStatus('Ready to receive (test only)');
}

export function startReceiving() {
  if (pickReceiveFolderBtn) pickReceiveFolderBtn.onclick = () => { chooseReceiveFolder(); };
  if (readyDiscardBtn) readyDiscardBtn.onclick = chooseReceiveDiscard;
  if (readyDownloadBtn) readyDownloadBtn.onclick = chooseReceiveDownload;

  // The offers waiting for an answer say whether accepting makes one zip.
  if (zipBatchesInput) {
    zipBatchesInput.onchange = () => {
      addActivity('transfer', zipBatchesInput.checked ? 'Batches download as one zip' : 'Batches download file by file');
      for (const l of page.links) refreshInboundOfferChoices(l);
    };
  }

  if (askEachBatchInput) {
    askEachBatchInput.checked = page.askEachBatch;
    askEachBatchInput.onchange = () => {
      page.askEachBatch = !!askEachBatchInput.checked;
      addActivity('conn', page.askEachBatch ? 'Asking before each batch of files' : 'Taking batches of files without asking');
      renderStateStrip();
    };
  }
}
