/**
 * Without internet
 *
 * Two devices on one network swap QR codes (client/offline-code.js): the first device
 * shows its offer, the second reads it and shows its answer, the first reads that. No
 * server introduces them, and nothing in the session reaches for one. Everything else is
 * the session as it is with a room: the same checks, transfers and recovery.
 */

import { fetchCleaners } from '../hidden-details.js';
import { warmBeat } from '../live-relay.js';
import { encodeOfferCode, encodeAnswerCode, readOfflineCode } from '../offline-code.js';
import { HAS_WEBRTC, QR_SCAN_MODE } from './address.js';
import { QR_DETECTOR_SUPPORTED } from './abilities.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import {
  createRoomBtn, joinRoomBtn, disconnectBtn, offlinePairCardEl, passphraseInput,
} from './elements.js';
import { addActivity } from './activity.js';
import {
  getLocalPassphrase, generateEphemeralPassphrase, onPassphraseChanged,
} from './passphrase.js';
import { ensureQrGenerator, ensureJsQr, drawQr } from './qr-drawing.js';
import {
  warmUpQrReader, qrScan, scanQrFromImageFile, stopQrCamera, startQrCameraScan,
} from './qr-reading.js';
import { showNotice, clearNotice } from './guide.js';
import { renderExperience } from './dashboard.js';
import { setAwaited, showBeginning } from './into-view.js';
import { fetchLightSheet, fetchScanSheet } from './tools.js';
import { warmFingerprints } from './fingerprints.js';
import { askForJoinCodes } from './join-codes.js';
import { retrySignalingNow } from './server-line.js';
import { loadEvenSound } from './call.js';
import { cleanup, announceLeaving } from './leaving.js';
import { nearby, syncNearby } from './nearby-devices.js';
import { describeOffer, describeAnswer, acceptAnswer, resetPeerLink } from '../link/connecting.js';
import { letGoodbyeLeave } from '../link/app-frames.js';

const offlineShowBtn = document.getElementById('offline-show');
const offlineScanBtn = document.getElementById('offline-scan');
const offlinePairEyebrowEl = document.getElementById('offline-pair-eyebrow');
const offlinePairTitleEl = document.getElementById('offline-pair-title');
const offlinePairChipTextEl = document.getElementById('offline-pair-chip-text');
const offlineQrCanvas = document.getElementById('offline-qr-canvas');
const offlineCameraEl = document.getElementById('offline-camera');
const offlinePairCopyEl = document.getElementById('offline-pair-copy');
const offlinePairScanBtn = document.getElementById('offline-pair-scan');
const offlinePairShowBtn = document.getElementById('offline-pair-show');
const offlinePairImageBtn = document.getElementById('offline-pair-image');
const offlinePairImageInput = document.getElementById('offline-pair-image-input');
const offlinePairCancelBtn = document.getElementById('offline-pair-cancel');
const offlinePairFineEl = document.getElementById('offline-pair-fine');
const offlinePairStateEl = document.getElementById('offline-pair-state');

// Stands in for a room, so that the page shows the session as it shows one.
const OFFLINE_ROOM_ID = 'offline';
// How long a second device makes its code again while the first one has not used it.
const OFFLINE_ANSWER_LIFE_MS = 2 * 60 * 1000;
const OFFLINE_FAILED_TEXT = 'Check that both devices are on the same Wi\u2011Fi, or one on the other’s hotspot. Some public Wi\u2011Fi keeps devices apart; a phone’s hotspot does not. Then swap codes again.';
const OFFLINE_SCAN = {
  video: offlineCameraEl,
  apply: readScannedOfflineCode,
  say: setOfflineState,
  unavailable: 'Could not load the QR code reader. It is fetched while the page is online: reload the page once there is internet.',
  report() {},
  camera(on) {
    if (page.offline) page.offline.camera = on;
    renderOffline();
  },
};

// What works beside the page, made ready while the server is there: once it cannot be reached there
// is nothing to make it of. And what was lost when the page fetched it is asked for again.
export function warmHelpers() {
  warmBeat();
  loadEvenSound();
  fetchCleaners().catch(() => {});
  const ready = [fetchScanSheet, fetchLightSheet].map(async (fetchSheet) => {
    const sheet = await fetchSheet();
    sheet.warm();
    return sheet.helper.ready;
  });
  Promise.all(ready).then((run) => {
    if (E2E_STATE) E2E_STATE.helpers = run.every(Boolean) ? 'ready' : 'page';
  }, () => {});
}

let offlinePrefetchTimer = null;
let offlinePrefetched = false;

// What connecting without the server needs, and what is used once connected: what draws and reads
// the codes, every font the page draws with, and the helpers. Fetched while the connect screen is
// up, when the server can most likely still be reached, so that none of it is missing once it cannot.
export function prefetchForOffline() {
  if (offlinePrefetched || offlinePrefetchTimer) return;
  offlinePrefetchTimer = setTimeout(() => {
    offlinePrefetchTimer = null;
    // A join link went on into a room: asked again once the room is left.
    if (page.activeRoomId || page.ws) return;
    offlinePrefetched = true;
    ensureQrGenerator({ retryNow: false }).catch(() => {});
    if (!QR_DETECTOR_SUPPORTED || QR_SCAN_MODE === 'jsqr') ensureJsQr({ retryNow: false }).catch(() => {});
    if (document.fonts) for (const face of document.fonts) face.load().catch(() => {});
    warmFingerprints();
    warmHelpers();
  }, 1500);
}

// Whether the server is out of reach, as far as this page can tell: the browser has no
// network at all, or the search for nearby devices has tried and failed.
export function serverUnreachable() {
  return navigator.onLine === false || (nearby.wanted && nearby.failures > 0 && !nearby.state.on);
}

function setOfflineState(text, ok = null) {
  if (!offlinePairStateEl) return;
  offlinePairStateEl.textContent = text || '';
  offlinePairStateEl.classList.toggle('is-ok', ok === true);
  offlinePairStateEl.classList.toggle('is-warn', ok === false);
}

function beginOfflinePairing(first) {
  if (page.offline || page.activeRoomId || page.ws || page.roomEntryInFlight || !HAS_WEBRTC) return false;
  if (page.hideAddress) {
    showNotice({
      tone: 'warn',
      title: 'Hide my address is on',
      text: 'Without internet there is no relay to hide behind: the other device would see this device’s address on your network. Turn off Hide my address to connect this way.',
    });
    return false;
  }
  clearNotice();
  page.offline = { first, step: '', camera: false, code: '', offer: null, answeredAt: 0 };
  syncNearby();
  return true;
}

function enterOfflineSession() {
  page.activeRoomId = OFFLINE_ROOM_ID;
  createRoomBtn.disabled = true;
  joinRoomBtn.disabled = true;
  disconnectBtn.disabled = false;
}

// The first device holds the passphrase: the one set here, or a new one.
async function startOfflineAsFirst() {
  if (!beginOfflinePairing(true)) return;
  if (!getLocalPassphrase() && passphraseInput) {
    passphraseInput.value = generateEphemeralPassphrase();
    onPassphraseChanged();
  }
  enterOfflineSession();
  await showOfflineCode();
}

// The second device's session starts once it has read the first code.
function startOfflineAsSecond() {
  if (!beginOfflinePairing(false)) return;
  page.offline.step = 'scan';
  renderExperience();
  startQrCameraScan(OFFLINE_SCAN);
}

async function paintOfflineCode(code) {
  if (!(await ensureQrGenerator())) {
    setOfflineState('Could not load the QR code generator. It is fetched while the page is online: reload the page once there is internet.', false);
    return;
  }
  try {
    drawQr(offlineQrCanvas, code);
    showBeginning();
  } catch {
    setOfflineState('This code is too long to draw.', false);
  }
}

// A fresh offer each time: a code seen before is never the one that connects.
async function showOfflineCode() {
  const epoch = page.sessionEpoch;
  if (qrScan === OFFLINE_SCAN) stopQrCamera({ silent: true });
  page.offline.step = 'preparing';
  page.offline.code = '';
  renderExperience();
  let code = null;
  try {
    await askForJoinCodes();
    if (epoch !== page.sessionEpoch) return; // left meanwhile
    const description = await describeOffer(page.link);
    code = description && encodeOfferCode(description, getLocalPassphrase());
  } catch {}
  if (epoch !== page.sessionEpoch || !page.offline) return;
  if (!code) {
    failOffline();
    return;
  }
  page.offline.code = code;
  page.offline.step = 'code';
  renderExperience();
  await paintOfflineCode(code);
}

// The camera stays on while the answer is made: a page using the camera may name its real
// address, which the first device can reach where it cannot look up a made-up name.
async function makeOfflineAnswer() {
  const epoch = page.sessionEpoch;
  page.offline.step = 'preparing';
  page.offline.code = '';
  renderExperience();
  let code = null;
  try {
    await askForJoinCodes();
    if (epoch !== page.sessionEpoch) return; // left meanwhile
    const description = await describeAnswer(page.link, page.offline.offer);
    code = description && encodeAnswerCode(description);
  } catch {}
  if (qrScan === OFFLINE_SCAN) stopQrCamera({ silent: true });
  if (epoch !== page.sessionEpoch || !page.offline) return;
  if (!code) {
    failOffline();
    return;
  }
  page.offline.code = code;
  page.offline.step = 'code';
  renderExperience();
  await paintOfflineCode(code);
}

// A code read on this device, by the camera or from a picture.
async function readScannedOfflineCode(raw) {
  if (!page.offline || page.offline.step !== 'scan') return false;
  if (!raw) {
    setOfflineState('No QR code found in this picture. Take it closer, with the whole code in it.', false);
    return false;
  }
  const read = readOfflineCode(raw);
  if (!read) {
    setOfflineState('This is not a code for connecting without internet. Scan the one on the other device.', false);
    return false;
  }
  if (read.kind !== (page.offline.first ? 'answer' : 'offer')) {
    setOfflineState(page.offline.first
      ? 'This is a first device’s code. Scan the one the other device shows once it has scanned yours.'
      : 'This code is for the first device. Scan the code the first device shows.', false);
    return false;
  }
  setOfflineState('', null);

  if (page.offline.first) {
    const epoch = page.sessionEpoch;
    page.offline.step = 'connecting';
    stopQrCamera({ silent: true });
    renderExperience();
    let accepted = false;
    try { accepted = await acceptAnswer(page.link, read.description); } catch {}
    if (epoch === page.sessionEpoch && page.offline && !accepted && !page.link.transportOpen) {
      resetPeerLink(page.link);
      offlineAttemptFailed();
    }
    return true;
  }

  if (!page.activeRoomId) enterOfflineSession();
  if (read.passphrase && read.passphrase !== getLocalPassphrase() && passphraseInput) {
    passphraseInput.value = read.passphrase;
    onPassphraseChanged();
  }
  page.offline.offer = read.description;
  page.offline.answeredAt = Date.now();
  await makeOfflineAnswer();
  return true;
}

// An attempt that did not connect. A second device whose code the first one may still
// scan makes it again; otherwise the codes are swapped again.
export function offlineAttemptFailed() {
  if (!page.offline) return;
  if (!page.offline.first && page.offline.step === 'code' && page.offline.offer
    && Date.now() - page.offline.answeredAt < OFFLINE_ANSWER_LIFE_MS) {
    addActivity('conn', 'This device’s code had not been used yet; made it again');
    makeOfflineAnswer();
    return;
  }
  addActivity('warn', 'Could not connect without the server');
  showNotice({ tone: 'warn', title: 'Could not connect to the other device', text: OFFLINE_FAILED_TEXT });
  restartOfflinePairing();
}

// After a drop, or an attempt that did not connect: the first device shows a fresh code,
// the second waits to read it.
export function restartOfflinePairing() {
  if (!page.offline) return;
  if (page.offline.first) {
    showOfflineCode();
    return;
  }
  if (qrScan === OFFLINE_SCAN) stopQrCamera({ silent: true });
  page.offline.step = 'scan';
  page.offline.code = '';
  renderExperience();
}

// A browser that cannot describe its side of the connection cannot take part.
function failOffline() {
  cleanup();
  showNotice({
    tone: 'error',
    title: 'Could not make a code',
    text: 'This browser could not describe its side of the connection. Reload the page and try again.',
  });
}

async function leaveOfflinePairing() {
  if (!page.offline) return;
  clearNotice();
  if (!page.activeRoomId) {
    endOfflinePairing();
    syncNearby();
    renderExperience();
    return;
  }
  announceLeaving();
  await letGoodbyeLeave(page.link);
  cleanup();
}

export function endOfflinePairing() {
  if (!page.offline) return;
  page.offline = null;
  if (qrScan === OFFLINE_SCAN) stopQrCamera({ silent: true });
  if (offlineQrCanvas) offlineQrCanvas.hidden = true;
  setOfflineState('', null);
}

export function getOfflineGuide() {
  const { first, step } = page.offline;
  if (page.link.linkRecoveryActive) {
    const paused = page.link.outboundResumables.size + page.link.inboundPartials.size > 0;
    return {
      title: 'Connection lost. Swap codes again',
      detail: `${first
        ? 'Let the other device scan your new code, then scan the one it shows.'
        : 'Scan the first device’s new code, then let it scan the one this device shows.'} ${paused
        ? 'The transfer that was running continues from where it stopped.'
        : 'Keep this page open on both devices.'}`,
    };
  }
  if (step === 'preparing') return { title: 'Preparing the code…', detail: 'This takes a moment.' };
  if (step === 'scan') {
    return first
      ? { title: 'Scan the other device’s code', detail: 'It shows one once it has scanned yours.' }
      : { title: 'Scan the first device’s code', detail: 'Point this camera at it, or pick a photo of it.' };
  }
  if (first && step === 'code') return { title: 'Let the other device scan your code', detail: 'Then scan the code it shows in return.' };
  if (!first) return { title: 'Now let the first device scan this code', detail: 'The two connect as soon as it has.' };
  return {
    title: 'Connecting the two devices…',
    detail: page.link.connectSlow
      ? `This is taking longer than usual. ${OFFLINE_FAILED_TEXT.replace(' Then swap codes again.', '')}`
      : 'They are finding each other on this network. This takes a few seconds.',
  };
}

// The code card, from where the pairing stands.
export function renderOffline() {
  const shown = !!page.offline && !page.link.transportOpen && page.offline.step !== '';
  if (E2E_STATE) {
    E2E_STATE.offline = page.offline
      ? { first: page.offline.first, step: page.offline.step, camera: page.offline.camera, code: page.offline.code }
      : null;
  }
  if (offlinePairCardEl) offlinePairCardEl.hidden = !shown;
  if (!shown) {
    setAwaited(offlinePairTitleEl);
    return;
  }

  const { first, step, camera } = page.offline;
  const again = page.link.linkRecoveryActive;
  const stepNumber = (first ? step === 'code' || step === 'preparing' : step === 'scan') ? 1 : 2;
  const text = {
    eyebrow: `${again ? 'Connection lost' : 'Without internet'} · step ${stepNumber} of 2`,
    title: '',
    chip: '',
    copy: '',
    fine: '',
  };
  if (step === 'preparing') {
    text.title = first ? (again ? 'Your new code' : 'Your code') : 'This device’s code';
    text.chip = 'Preparing…';
    text.copy = 'Making this device’s code…';
  } else if (step === 'code') {
    text.title = first ? (again ? 'Your new code' : 'Your code') : 'This device’s code';
    text.chip = first ? 'Waiting for the other device' : 'Waiting for the first device';
    text.copy = first
      ? `On the other device, press ${again ? 'Scan a new code' : 'Scan a code'} and point its camera here.`
      : 'On the first device, press Scan their code and point its camera here.';
    text.fine = first
      ? 'The code works once, for this connection only. It carries the passphrase: show it only to the device you are connecting.'
      : 'The files go straight across this network. No server takes part in connecting.';
  } else if (step === 'scan') {
    text.title = first ? 'Scan their code' : (again ? 'Scan the first device’s new code' : 'Scan the first device’s code');
    text.chip = camera ? 'Camera on' : 'Camera off';
    text.copy = first
      ? 'Point this camera at the code the other device shows once it has scanned yours.'
      : 'Point this camera at the code on the first device.';
    text.fine = 'No camera, or it will not focus? Take a photo of the code and use QR from a picture.';
  } else {
    text.eyebrow = 'Without internet';
    text.title = 'Connecting…';
    text.chip = 'Connecting…';
    text.copy = 'The two devices are finding each other on this network. This takes a few seconds.';
  }
  if (offlinePairEyebrowEl) offlinePairEyebrowEl.textContent = text.eyebrow;
  if (offlinePairTitleEl) offlinePairTitleEl.textContent = text.title;
  setAwaited(offlinePairTitleEl, again && (step === 'code' || step === 'scan') ? text.title : '', { answer: true });
  if (offlinePairChipTextEl) offlinePairChipTextEl.textContent = text.chip;
  if (offlinePairCopyEl) offlinePairCopyEl.textContent = text.copy;
  if (offlinePairFineEl) {
    offlinePairFineEl.textContent = text.fine;
    offlinePairFineEl.hidden = !text.fine;
  }

  if (offlineQrCanvas) offlineQrCanvas.hidden = step !== 'code';
  if (offlineCameraEl && !(step === 'scan' && camera)) offlineCameraEl.hidden = true;
  if (offlinePairScanBtn) {
    const label = step === 'code' ? (first ? 'Scan their code' : 'Scan a new code') : 'Turn the camera on';
    offlinePairScanBtn.hidden = !(step === 'code' || (step === 'scan' && !camera));
    offlinePairScanBtn.textContent = label;
    // The first device's next step leads; the second device's is there if it is needed.
    offlinePairScanBtn.classList.toggle('btn-primary', first || step === 'scan');
  }
  if (offlinePairShowBtn) offlinePairShowBtn.hidden = !(first && step === 'scan');
  if (offlinePairImageBtn) offlinePairImageBtn.hidden = step !== 'scan';
}

export function startOffline() {
  if (offlineShowBtn) offlineShowBtn.onclick = () => { startOfflineAsFirst(); };
  if (offlineScanBtn) offlineScanBtn.onclick = startOfflineAsSecond;
  if (offlinePairScanBtn) {
    offlinePairScanBtn.onclick = () => {
      if (!page.offline) return;
      if (page.offline.step === 'code') {
        page.offline.step = 'scan';
        setOfflineState('', null);
        renderExperience();
      }
      if (page.offline.step === 'scan') startQrCameraScan(OFFLINE_SCAN);
    };
  }
  if (offlinePairShowBtn) {
    // Back to the code already shown: the other device may have read it.
    offlinePairShowBtn.onclick = () => {
      if (!page.offline || !page.offline.first || !page.offline.code) return;
      if (qrScan === OFFLINE_SCAN) stopQrCamera({ silent: true });
      page.offline.step = 'code';
      setOfflineState('', null);
      renderExperience();
    };
  }
  if (offlinePairImageBtn && offlinePairImageInput) {
    offlinePairImageBtn.onclick = () => {
      warmUpQrReader();
      offlinePairImageInput.click();
    };
    offlinePairImageInput.onchange = async () => {
      const file = offlinePairImageInput.files && offlinePairImageInput.files[0];
      offlinePairImageInput.value = '';
      if (file && page.offline && page.offline.step === 'scan') await scanQrFromImageFile(file, OFFLINE_SCAN);
    };
  }
  if (offlinePairCancelBtn) offlinePairCancelBtn.onclick = () => { leaveOfflinePairing(); };
  window.addEventListener('online', () => {
    renderExperience();
    retrySignalingNow();
    nearby.retryNow();
  });
  window.addEventListener('offline', () => renderExperience());
}
