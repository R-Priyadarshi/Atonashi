/**
 * The tools that open over the page: camera and voice, black out and crop, scan a paper, sealed
 * files and notes, and sending by light.
 *
 * What is made in the page joins what is already chosen, as a pasted file does; a chosen
 * folder goes as a folder, so a photo starts a new list. An edited photo takes its
 * original's place in the list, under the same name.
 */

import { fetchedOnce } from '../fetched-later.js';
import { cleanFiles, fetchCleaners } from '../hidden-details.js';
import { parseInvitePackageText } from '../invite-package.js';
import { checkReceivedFile } from '../file-check.js';
import { Capture, captureSupported } from '../capture.js';
import { SealSheet } from '../seal-sheet.js';
import { NoteSheet } from '../note-sheet.js';
import { readNoteLink } from '../sealed-note.js';
import { PhotoEditor, editable, canvasReadsBack } from '../photo-edit.js';
import { HAS_WEBRTC, stripNoteFromUrl } from './address.js';
import { downloadBudget, page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { openCaptureBtn, editPhotosBtn, editorViewEl } from './elements.js';
import { formatBytes, sanitizeFileName } from './format.js';
import { addActivity } from './activity.js';
import { syncTransferWakeLock } from './progress.js';
import { requestDashboardView } from './views.js';
import { clearNotice, showNotice } from './guide.js';
import { updateSendButton } from './dashboard.js';
import { triggerBrowserDownload } from './receiving.js';
import { buildOutboundEntriesFromInput, setPendingOutboundEntries } from './chosen-files.js';
import { countOf } from './details-check.js';
import { arrivalAlerts, describeDisguise } from './arrivals.js';
import { syncNearby } from './nearby-devices.js';
import { leavingLoses } from './quick-exit.js';

const captureViewEl = document.getElementById('capture-view');

function addOutboundFiles(files) {
  const keep = page.pendingOutboundSource === 'folder' ? [] : page.pendingOutboundEntries;
  setPendingOutboundEntries([...keep, ...buildOutboundEntriesFromInput(files)], 'files');
  updateSendButton();
}

export const capture = captureViewEl && captureSupported()
  ? new Capture(captureViewEl, {
    onFile: (file) => addOutboundFiles([file]),
    onState: (state) => {
      syncTransferWakeLock();
      if (E2E_STATE) E2E_STATE.capture = state;
    },
  })
  : null;

// What to say of a file that came without a room and is not what its name says, or ''.
function warnOfFile(name, head) {
  const d = checkReceivedFile(name, head);
  if (!d) return '';
  const text = describeDisguise(d);
  return `Careful: ${text[0].toUpperCase()}${text.slice(1)}. Open it only if you trust the person who sent it.`;
}

// Sealed files, on the first screen (client/seal-sheet.js). Nothing to do with a room.
const sealViewEl = document.getElementById('seal-view');
export const sealSheet = sealViewEl
  ? new SealSheet(sealViewEl, {
    budget: downloadBudget,
    formatBytes,
    safeName: sanitizeFileName,
    warnFor: warnOfFile,
    download: triggerBrowserDownload,
    onState: (state) => { if (E2E_STATE) E2E_STATE.seal = state; },
  })
  : null;

// Sealed notes, from the same card (client/note-sheet.js). A note that comes in the
// page's own link opens at once and asks for its words; nearby devices wait until it closes.
const noteViewEl = document.getElementById('note-view');
export const noteSheet = noteViewEl
  ? new NoteSheet(noteViewEl, {
    origin: location.origin,
    onState: (state) => {
      if (state === 'closed' && page.noteFromLink) {
        page.noteFromLink = false;
        syncNearby();
      }
      if (E2E_STATE) E2E_STATE.note = state;
    },
  })
  : null;
const noteStartBtn = document.getElementById('note-start');

export function openNoteFromLink(token) {
  if (!noteSheet || !token) return;
  if (sealSheet) sealSheet.close();
  page.noteFromLink = true;
  syncNearby();
  requestDashboardView();
  noteSheet.show(null, 'open', token);
}

// A text or a small file from one screen to the other device's camera
// (client/light-sheet.js), with no network at all. This tool and the one that scans a paper are the two
// largest: the page starts without them (client/fetched-later.js).
export let lightSheet = null; // once it is there
export const fetchLightSheet = fetchedOnce(async (attempt) => {
  const { LightSheet } = await import(`../light-sheet.js${attempt}`);
  lightSheet = new LightSheet(document.getElementById('light-view'), {
    clean: async (files) => {
      await fetchCleaners(); // nothing goes that they have not seen
      return (await cleanFiles(files, { location: true, details: true })).map((result) => result.file);
    },
    formatBytes,
    safeName: sanitizeFileName,
    warnFor: warnOfFile,
    download: triggerBrowserDownload,
    openSealed: (file) => {
      if (!sealSheet) return;
      sealSheet.show(null, 'open');
      sealSheet.chooseSealed(file);
    },
    arrived: () => {
      arrivalAlerts.vibrate();
      if (arrivalAlerts.sound) arrivalAlerts.chime();
    },
    onState: (state) => {
      syncTransferWakeLock();
      if (!E2E_STATE) return;
      E2E_STATE.light = state;
      E2E_STATE.lightCounts = { ...E2E_STATE.lightCounts, [state]: (E2E_STATE.lightCounts?.[state] || 0) + 1 };
    },
  });
  return lightSheet;
});

// Connecting without internet swaps WebRTC descriptions by QR code: a browser
// without WebRTC is not offered it.
const offlineCardEl = document.getElementById('offline-card');

const photoEditor = editorViewEl
  ? new PhotoEditor(editorViewEl, {
    onState: (state) => {
      if (!E2E_STATE) return;
      E2E_STATE.editor = state;
      if (state === 'drawn') E2E_STATE.editorDrawn = (E2E_STATE.editorDrawn || 0) + 1;
    },
  })
  : null;

// A paper scanned with the camera, or from photos, goes into the list as one PDF.
export const ownScans = new WeakSet(); // PDFs of pictures, which any device can print and not keep
export let scanSheet = null; // once it is there
export const fetchScanSheet = fetchedOnce(async (attempt) => {
  const { ScanSheet } = await import(`../scan-sheet.js${attempt}`);
  scanSheet = new ScanSheet(document.getElementById('scan-view'), {
    editor: photoEditor,
    onFile: (file) => {
      ownScans.add(file);
      addOutboundFiles([file]);
    },
    onState: (state) => {
      if (!E2E_STATE) return;
      E2E_STATE.scan = state;
      E2E_STATE.scanCounts = { ...E2E_STATE.scanCounts, [state]: (E2E_STATE.scanCounts?.[state] || 0) + 1 };
    },
  });
  return scanSheet;
});
const openScanBtn = document.getElementById('open-scan');

// At once, or as soon as the tool has come: of several pressed until then, the last one.
let saidNotFetched = false;
let lastPressed = null;
function openTool(fetchSheet, open) {
  lastPressed = open;
  fetchSheet().then((sheet) => {
    if (saidNotFetched) clearNotice();
    saidNotFetched = false;
    if (lastPressed === open) open(sheet);
  }, () => {
    saidNotFetched = true;
    showNotice({
      tone: 'warn',
      title: 'Could not load this tool',
      text: 'It is fetched while the page is online: reload the page once there is internet.',
    });
  });
}

export function startTools() {
  if (openCaptureBtn && capture) {
    openCaptureBtn.hidden = false;
    openCaptureBtn.onclick = () => capture.open(openCaptureBtn);
  }
  for (const [id, mode] of [['seal-start', 'seal'], ['seal-open-start', 'open']]) {
    const btn = document.getElementById(id);
    if (btn && sealSheet) btn.onclick = () => sealSheet.show(btn, mode);
  }
  if (noteStartBtn && noteSheet) noteStartBtn.onclick = () => noteSheet.show(noteStartBtn, 'seal');
  // A link followed on a page that is already open changes only the fragment: a note's and an
  // invite's. With an invite the page begins anew, as it does in a tab of its own, unless
  // it is in that room already or something would be lost by it.
  window.addEventListener('hashchange', () => {
    const token = readNoteLink(location.hash);
    if (token) {
      stripNoteFromUrl();
      openNoteFromLink(token);
      return;
    }
    const invite = parseInvitePackageText(location.href);
    if (!invite.ok) return;
    const inThatRoom = invite.roomId === page.activeRoomId;
    if (!inThatRoom && !leavingLoses()) {
      // From its top, and not from where it was scrolled to.
      history.scrollRestoration = 'manual';
      location.reload();
      return;
    }
    history.replaceState(history.state, '', location.pathname + location.search);
    if (inThatRoom) return;
    requestDashboardView();
    showNotice({
      tone: 'warn',
      title: 'The invite was not opened',
      text: 'This page is in the middle of something that would be lost. Finish it or leave the room, then open the invite again.',
    });
  });
  for (const [id, mode] of [['light-send-start', 'text'], ['light-receive-start', 'receive']]) {
    const btn = document.getElementById(id);
    if (btn) btn.onclick = () => openTool(fetchLightSheet, (sheet) => sheet.show(btn, mode));
  }
  if (offlineCardEl && !HAS_WEBRTC) offlineCardEl.hidden = true;
  if (editPhotosBtn && photoEditor) {
    editPhotosBtn.onclick = async () => {
      const photos = page.pendingOutboundEntries.filter((entry) => editable(entry.file)).map((entry) => entry.file);
      if (!photos.length) return;
      // Tor Browser gives the page a blank picture for what it draws. An edited photo
      // made from one would go out blank, so the photos stay as they are.
      if (!canvasReadsBack()) {
        showNotice({
          tone: 'warn',
          title: 'Photos cannot be edited in this browser',
          text: 'This browser gives web pages a blank picture for what they draw, as Tor Browser does against tracking, so photos cannot be blacked out, cropped or made smaller here. They go as they are.',
        });
        return;
      }
      const changed = await photoEditor.edit(photos, editPhotosBtn);
      if (!changed.size) return;
      setPendingOutboundEntries(page.pendingOutboundEntries.map((entry) => {
        const file = changed.get(entry.file);
        if (!file) return entry;
        const relativePath = entry.relativePath ? entry.relativePath.replace(/[^/]*$/, file.name) : entry.relativePath;
        return { ...entry, file, name: sanitizeFileName(file.name) || entry.name, relativePath };
      }), page.pendingOutboundSource);
      addActivity('transfer', `${countOf(changed.size, 'photo')} edited before sending`);
      updateSendButton();
    };
  }
  if (openScanBtn) openScanBtn.onclick = () => openTool(fetchScanSheet, (sheet) => sheet.open(openScanBtn));
  for (const fetchSheet of [fetchLightSheet, fetchScanSheet]) fetchSheet().catch(() => {});
}
