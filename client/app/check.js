/**
 * Whether anybody is in between: the security code, and comparing it by scanning.
 */

import { wordsFor } from '../button-answer.js';
import { spokenCode } from '../spoken-code.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { _enc, base64Url } from './format.js';
import { addActivity } from './activity.js';
import { ensureQrGenerator, drawQr } from './qr-drawing.js';
import { qrScan, stopQrCamera, startQrCameraScan } from './qr-reading.js';
import { showNotice } from './guide.js';
import { multiDevice, deviceLabel, renderDevices } from './devices.js';
import { markScanned } from '../link/link.js';

const securityCodeEl = document.getElementById('security-code');
const securityCodeValueEl = document.getElementById('security-code-value');
const securityWordsEl = document.getElementById('security-words');
const securityManyEl = document.getElementById('security-many');
const securityWordsValueEl = document.getElementById('security-words-value');
const securityCheckedEl = document.getElementById('security-checked');
const securityScanEl = document.getElementById('security-scan');
const checkShowBtn = document.getElementById('check-show');
const checkScanBtn = document.getElementById('check-scan');
const checkQrEl = document.getElementById('check-qr');
const checkCameraEl = document.getElementById('check-camera');
const checkStateEl = document.getElementById('check-state');

/* ---------- Checking a connection by scanning ----------
 *
 * Each device works its security code out from the two certificates of its own connection,
 * so a device in the middle, which has a connection to each, makes the two screens show
 * different codes. Instead of reading them, one device shows its codes as a QR code and the
 * other scans it. Nothing in it is secret: the code only has to be the same on both sides.
 */

const CHECK_QR_PREFIX = 'ephera-check:';

const CHECKED_TEXT = Object.freeze({
  code: 'Nobody is in between: checked with the join code.',
  link: 'Nobody is in between: checked with the invite link.',
  scan: 'Nobody is in between: the codes matched when scanned.',
});

const CHECK_SCAN = {
  video: checkCameraEl,
  apply: applyCheckScan,
  say: setCheckState,
  report() {},
  camera(on) {
    if (checkScanBtn) wordsFor(checkScanBtn, on, 'Stop scanning', 'Scan theirs');
  },
};

// What the QR code carries: the whole digest behind each open connection's code.
function securityDigestsShown() {
  return page.links.filter((l) => l.transportOpen && l.securityDigest).map((l) => l.securityDigest);
}

function setCheckState(text, ok = null) {
  if (!checkStateEl) return;
  checkStateEl.textContent = text || '';
  checkStateEl.classList.toggle('is-ok', ok === true);
  checkStateEl.classList.toggle('is-warn', ok === false);
  if (E2E_STATE) E2E_STATE.checkState = text || '';
}

function hideCheckQr() {
  if (checkQrEl) checkQrEl.hidden = true;
  if (checkShowBtn) wordsFor(checkShowBtn, false, 'Hide QR code', 'Show as QR code');
}

function paintCheckQr() {
  const digests = securityDigestsShown();
  if (!checkQrEl || digests.length === 0 || typeof window.qrcode !== 'function') return;
  const payload = `${CHECK_QR_PREFIX}${digests.join(',')}`;
  if (checkQrEl.hidden || checkQrEl.dataset.payload !== payload) {
    try {
      drawQr(checkQrEl, payload);
    } catch {
      setCheckState('The QR code could not be drawn.', false);
      return;
    }
    checkQrEl.dataset.payload = payload;
  }
  checkQrEl.hidden = false;
  if (checkShowBtn) wordsFor(checkShowBtn, true, 'Hide QR code', 'Show as QR code');
  setCheckState('On the other device, press Scan theirs and point its camera here.', null);
  if (E2E_STATE) E2E_STATE.checkQrPayload = payload;
}

async function showCheckQr() {
  if (qrScan === CHECK_SCAN && page.qrCameraStream) stopQrCamera({ silent: true });
  if (typeof window.qrcode !== 'function' && !(await ensureQrGenerator())) {
    setCheckState('Could not load the QR code generator. Check the connection and try again.', false);
    return;
  }
  paintCheckQr();
}

// What the camera read on the other device's screen. True once there is an answer.
export function applyCheckScan(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text.toLowerCase().startsWith(CHECK_QR_PREFIX)) {
    setCheckState('That is not an Atonashi security code. Scan the one the other device shows under Show as QR code.', false);
    return false;
  }
  const theirs = text.slice(CHECK_QR_PREFIX.length).split(',');
  const matched = page.links.filter((l) => l.transportOpen && l.securityDigest && theirs.includes(l.securityDigest));
  if (matched.length === 0) {
    setCheckState('The codes are different: someone may be in between. Disconnect, and connect again.', false);
    showNotice({
      tone: 'error',
      title: 'The security codes are different',
      text: 'The other device shows a code that does not match this one, so someone may be in between. Send nothing: disconnect, and connect again.',
    });
    if (E2E_STATE) E2E_STATE.checkMismatches = (E2E_STATE.checkMismatches || 0) + 1;
    return true;
  }
  for (const l of matched) markScanned(l);
  setCheckState(multiDevice() && page.links.length > 1
    ? `Same code as ${matched.map((l) => deviceLabel(l, 'that device')).join(', ')}: nobody is in between.`
    : 'Same code on both devices: nobody is in between.', true);
  addActivity('conn', 'The security codes matched when scanned');
  renderDevices();
  return true;
}

// The line saying how the connection was checked, and the QR code while it is up.
function renderSecurityCheck() {
  const codes = securityDigestsShown();
  if (securityScanEl) securityScanEl.hidden = codes.length === 0;
  const many = multiDevice() && page.links.length > 1;
  const by = !many && page.link.transportOpen ? page.link.checkedBy : '';
  if (securityManyEl) securityManyEl.hidden = !many || codes.length === 0;
  if (securityCheckedEl) {
    securityCheckedEl.textContent = by ? CHECKED_TEXT[by] : '';
    securityCheckedEl.hidden = !by;
  }
  if (codes.length === 0) {
    hideCheckQr();
    if (qrScan === CHECK_SCAN && page.qrCameraStream) stopQrCamera({ silent: true });
    setCheckState('');
  } else if (checkQrEl && !checkQrEl.hidden) {
    // A device that came or went changes what the code has to say.
    paintCheckQr();
  }
  if (E2E_STATE) E2E_STATE.checkedBy = page.links.map((l) => l.checkedBy || '');
}

/* ---------- The security code ---------- */

// A code both screens show while two devices are connected. It is worked out from
// the certificates of their connection (transport.js certificates), so whoever introduced
// them cannot sit in between without the codes differing. Forty bits: on a direct connection
// a middleman has to give the joining device a certificate before it learns that device's,
// so it can only search one side, for one particular code in about a trillion; through
// Atonashi's relay a commitment leaves it no side to search (client/relay.js).
const SECURITY_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

// `code` is what people compare by eye. `digest` is all 256 bits, for the QR code that a
// camera compares: no certificate search gets anywhere near that.
export async function deriveSecurityCode(certificates) {
  if (!certificates) return { code: '', digest: '' };
  // Sorted, so that both devices hash the same text.
  const material = _enc.encode(`ephera-security-code-v1\n${[certificates.local, certificates.remote].sort().join('\n')}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', material));
  let bits = 0;
  let held = 0;
  let code = '';
  for (const byte of digest.subarray(0, 5)) {
    bits = (bits << 8) | byte;
    held += 8;
    while (held >= 5) {
      held -= 5;
      code += SECURITY_CODE_ALPHABET[(bits >> held) & 31];
    }
    bits &= (1 << held) - 1;
  }
  return { code: `${code.slice(0, 4)} ${code.slice(4)}`, digest: base64Url(digest) };
}

export function renderSecurityCode(code) {
  // With several devices, each line of the device list shows its own code instead.
  if (securityCodeEl) securityCodeEl.hidden = !code || (multiDevice() && page.links.length > 1);
  if (securityCodeValueEl) securityCodeValueEl.textContent = code;
  // The same 40 bits as four words, for a call (client/spoken-code.js).
  const words = spokenCode(code, SECURITY_CODE_ALPHABET).join(' ');
  if (securityWordsEl) securityWordsEl.hidden = !words || !securityCodeEl || securityCodeEl.hidden;
  if (securityWordsValueEl) securityWordsValueEl.textContent = words;
  if (E2E_STATE) {
    E2E_STATE.securityCode = code;
    E2E_STATE.securityWords = words;
  }
  renderSecurityCheck();
}

export function startCheck() {
  if (checkShowBtn) {
    checkShowBtn.onclick = () => {
      if (checkQrEl && !checkQrEl.hidden) {
        hideCheckQr();
        setCheckState('');
        return;
      }
      showCheckQr();
    };
  }
  if (checkScanBtn) {
    checkScanBtn.onclick = () => {
      if (qrScan === CHECK_SCAN && page.qrCameraStream) {
        stopQrCamera({ silent: true });
        setCheckState('');
        return;
      }
      hideCheckQr();
      startQrCameraScan(CHECK_SCAN);
    };
  }
}
