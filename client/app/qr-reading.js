/**
 * Reads QR codes, with the camera or out of a picture.
 */

import { whyNot } from '../microphone.js';
import { QR_SCAN_MODE } from './address.js';
import { QR_DETECTOR_SUPPORTED } from './abilities.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import {
  invitePackageInput, scanQrImageBtn, scanQrImageInput, startQrCameraBtn, stopQrCameraBtn,
} from './elements.js';
import { setStatus } from './activity.js';
import { applyInvitePackage, setQrPairingState, updateQrE2EState } from './invite.js';
import { ensureJsQr } from './qr-drawing.js';
import { bringIntoView } from './into-view.js';

const qrCameraPreview = document.getElementById('qr-camera-preview');

let qrWorkCanvas = null;

function getSourceDimensions(source) {
  if (!source) return { width: 0, height: 0 };
  if (source instanceof HTMLVideoElement) {
    return {
      width: Math.max(0, Math.floor(source.videoWidth || 0)),
      height: Math.max(0, Math.floor(source.videoHeight || 0)),
    };
  }
  if (typeof source.width === 'number' && typeof source.height === 'number') {
    return {
      width: Math.max(0, Math.floor(source.width || 0)),
      height: Math.max(0, Math.floor(source.height || 0)),
    };
  }
  return { width: 0, height: 0 };
}

function getQrImageData(source) {
  const { width, height } = getSourceDimensions(source);
  if (!width || !height) return null;

  if (!(qrWorkCanvas instanceof HTMLCanvasElement)) {
    qrWorkCanvas = document.createElement('canvas');
  }
  qrWorkCanvas.width = width;
  qrWorkCanvas.height = height;

  const ctx = qrWorkCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  try {
    ctx.drawImage(source, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height);
  } catch {
    return null;
  }
}

async function decodeQrWithBarcodeDetector(source) {
  if (!QR_DETECTOR_SUPPORTED || QR_SCAN_MODE === 'jsqr') return '';
  let detector = null;
  try {
    detector = new BarcodeDetector({ formats: ['qr_code'] });
  } catch {
    try { detector = new BarcodeDetector(); } catch { return ''; }
  }

  try {
    const results = await detector.detect(source);
    if (!Array.isArray(results) || results.length < 1) return '';
    const raw = results[0] && typeof results[0].rawValue === 'string'
      ? results[0].rawValue.trim()
      : '';
    return raw;
  } catch {
    return '';
  }
}

// `loaded: false` means jsQR could not be fetched, which is not the same as finding no code.
async function decodeQrWithJsQr(source, options) {
  if (!(await ensureJsQr(options))) return { raw: '', loaded: false };
  const imageData = getQrImageData(source);
  if (!imageData || !imageData.data || !imageData.width || !imageData.height) return { raw: '', loaded: true };

  let out = null;
  try {
    out = window.jsQR(imageData.data, imageData.width, imageData.height, {
      inversionAttempts: 'attemptBoth',
    });
  } catch {
    return { raw: '', loaded: true };
  }
  if (!out || typeof out.data !== 'string') return { raw: '', loaded: true };
  return { raw: out.data.trim(), loaded: true };
}

// `unavailable: true` means nothing on this device could look at the picture: the browser
// has no detector (or the test asked for jsQR only) and jsQR could not be fetched.
async function decodeQrFromSource(source, options) {
  if (QR_SCAN_MODE !== 'jsqr') {
    const raw = await decodeQrWithBarcodeDetector(source);
    if (raw) return { raw, engine: 'detector' };
    if (QR_SCAN_MODE === 'detector') return { raw: '', engine: 'detector' };
  }

  const read = await decodeQrWithJsQr(source, options);
  if (read.raw) return { raw: read.raw, engine: 'jsqr' };
  if (!read.loaded && (QR_SCAN_MODE === 'jsqr' || !QR_DETECTOR_SUPPORTED)) {
    return { raw: '', engine: '', unavailable: true };
  }
  if (QR_SCAN_MODE === 'jsqr') return { raw: '', engine: 'jsqr' };
  return { raw: '', engine: '' };
}

// Where what is scanned has no words of its own for it (OFFLINE_SCAN).
const QR_READER_UNAVAILABLE_TEXT = 'Could not load the QR code reader. Check the connection and try again, or paste the invite instead.';

// Called when someone is about to scan: the reader is fetched while they pick a picture or
// answer the camera prompt.
export function warmUpQrReader() {
  if (QR_SCAN_MODE !== 'detector') ensureJsQr().catch(() => {});
}

async function loadQrImageSourceFromFile(file) {
  if (!file) return null;

  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file); } catch {}
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try { URL.revokeObjectURL(url); } catch {}
      resolve(img);
    };
    img.onerror = () => {
      try { URL.revokeObjectURL(url); } catch {}
      reject(new Error('image load failed'));
    };
    img.src = url;
  });
}

export function applyScannedQrRaw(rawValue, source, engine = '') {
  const raw = typeof rawValue === 'string' ? rawValue.trim() : '';
  if (!raw) {
    setQrPairingState('No QR code found in that picture. Try a closer or sharper one.', false);
    updateQrE2EState({ source, status: 'empty', engine: engine || '' });
    return false;
  }

  if (invitePackageInput) invitePackageInput.value = raw;
  const ok = applyInvitePackage(raw, { join: true });
  if (!ok) {
    setQrPairingState('That QR code is not an Atonashi invite.', false);
    updateQrE2EState({ source, status: 'invalid', engine: engine || '' });
    return false;
  }

  setQrPairingState('Invite read. Joining the room…', true);
  updateQrE2EState({ source, status: 'ok', engine: engine || '' });
  return true;
}

// Where the camera's picture is shown and what a code read by it, or from a picture, is
// for: joining a room from the Join card, or connecting without internet.
const JOIN_SCAN = {
  video: qrCameraPreview,
  apply: applyScannedQrRaw,
  say: setQrPairingState,
  report: updateQrE2EState,
  camera(on) {
    if (startQrCameraBtn) startQrCameraBtn.disabled = on;
    if (stopQrCameraBtn) stopQrCameraBtn.disabled = !on;
  },
};

// The target of the camera while it is on.
export let qrScan = JOIN_SCAN;

export async function scanQrFromImageFile(file, target = JOIN_SCAN) {
  if (!file) {
    target.say('No picture chosen.', false);
    target.report({ source: 'image', status: 'empty' });
    return false;
  }

  let source = null;
  try {
    source = await loadQrImageSourceFromFile(file);
    const decoded = await decodeQrFromSource(source);
    if (source && typeof source.close === 'function') source.close();
    if (decoded.unavailable) {
      target.say(target.unavailable || QR_READER_UNAVAILABLE_TEXT, false);
      target.report({ source: 'image', status: 'unavailable' });
      return false;
    }
    return await target.apply(decoded.raw, 'image', decoded.engine);
  } catch {
    if (source && typeof source.close === 'function') {
      try { source.close(); } catch {}
    }
    target.say('That picture could not be read.', false);
    target.report({ source: 'image', status: 'error' });
    return false;
  }
}

export function stopQrCamera({ silent = false } = {}) {
  if (page.qrScanTimer) {
    clearInterval(page.qrScanTimer);
    page.qrScanTimer = null;
  }
  page.qrScanInFlight = false;

  if (page.qrCameraStream) {
    try {
      const tracks = page.qrCameraStream.getTracks();
      for (const t of tracks) {
        try { t.stop(); } catch {}
      }
    } catch {}
    page.qrCameraStream = null;
  }

  const video = qrScan.video;
  if (video) {
    try { video.pause(); } catch {}
    try { video.srcObject = null; } catch {}
    video.hidden = true;
  }

  qrScan.camera(false);
  if (!silent) qrScan.say('Camera off.', null);
  qrScan.report();
}

export async function startQrCameraScan(target = JOIN_SCAN) {
  // One camera at a time: a scan for the other target stops.
  if (page.qrCameraStream && qrScan !== target) stopQrCamera({ silent: true });
  qrScan = target;
  const video = target.video;
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    target.say('This browser gives this page no camera.', false);
    target.report({ source: 'camera', status: 'unsupported' });
    return false;
  }
  if (!(video instanceof HTMLVideoElement)) {
    target.say('The camera could not be started.', false);
    target.report({ source: 'camera', status: 'error' });
    return false;
  }
  if (page.qrCameraStream) return true;

  warmUpQrReader();
  try {
    page.qrCameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'environment' },
    });
  } catch (error) {
    target.say(whyNot(error, 'camera'), false);
    target.report({ source: 'camera', status: 'denied' });
    return false;
  }
  // Stopped, or turned to the other target, while the browser asked.
  if (qrScan !== target) {
    for (const t of page.qrCameraStream.getTracks()) {
      try { t.stop(); } catch {}
    }
    page.qrCameraStream = null;
    return false;
  }

  try {
    video.srcObject = page.qrCameraStream;
    video.hidden = false;
    await video.play();
  } catch {
    stopQrCamera({ silent: true });
    target.say('The camera could not be started.', false);
    target.report({ source: 'camera', status: 'error' });
    return false;
  }

  target.camera(true);
  target.say('Point the camera at the QR code on the other screen.', null);
  bringIntoView(video);

  page.qrScanTimer = setInterval(async () => {
    if (video.hidden || !page.qrCameraStream || qrScan !== target) return;
    if (page.qrScanInFlight) return;
    page.qrScanInFlight = true;
    try {
      const decoded = await decodeQrFromSource(video, { retryNow: false });
      // Stopped while this frame was being read.
      if (!page.qrCameraStream || qrScan !== target) return;
      if (decoded.unavailable) {
        stopQrCamera({ silent: true });
        target.say(target.unavailable || QR_READER_UNAVAILABLE_TEXT, false);
        target.report({ source: 'camera', status: 'unavailable' });
        return;
      }
      if (!decoded.raw) return;
      const ok = await target.apply(decoded.raw, 'camera', decoded.engine);
      if (ok && qrScan === target) stopQrCamera({ silent: true });
    } finally {
      page.qrScanInFlight = false;
    }
  }, 350);

  return true;
}

export function startQrReading() {
  // Scanning is always on offer: where the browser has no detector of its own, or the
  // detector finds nothing, jsQR reads the code, and jsQR is fetched when it is first needed
  // (loadVendorScript).
  if (E2E_STATE) {
    E2E_STATE.qrScanSupported = true;
    E2E_STATE.qrScanMode = QR_SCAN_MODE;
  }

  if (scanQrImageBtn) {
    scanQrImageBtn.onclick = () => {
      if (!scanQrImageInput) {
        setQrPairingState('This browser cannot choose a picture here.', false);
        return;
      }
      warmUpQrReader();
      try { scanQrImageInput.click(); } catch {}
    };
  }

  if (scanQrImageInput) {
    scanQrImageInput.onchange = async () => {
      const file = scanQrImageInput.files && scanQrImageInput.files[0]
        ? scanQrImageInput.files[0]
        : null;
      try {
        const ok = await scanQrFromImageFile(file);
        if (ok) setStatus('QR code read');
        else setStatus('The QR code was not read');
      } finally {
        try { scanQrImageInput.value = ''; } catch {}
      }
    };
  }

  if (startQrCameraBtn) {
    startQrCameraBtn.onclick = async () => {
      const ok = await startQrCameraScan();
      setStatus(ok ? 'Scanning with the camera' : 'The camera could not be started');
    };
  }

  if (stopQrCameraBtn) {
    stopQrCameraBtn.onclick = () => {
      stopQrCamera();
      setStatus('Camera off');
    };
  }
}
