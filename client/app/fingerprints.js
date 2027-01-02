/**
 * The SHA-256 of a file, worked out beside the page (fingerprint-worker.js).
 */

import { copyFrom } from '../button-answer.js';
import { digestBlob } from '../sha256.js';
import { E2E_STATE } from './test-state.js';
import { sanitizeFileName, hexId, shortFingerprint } from './format.js';

/* ---------- File fingerprints (client/sha256.js) ---------- */

// One file at a time, so a folder of thousands never reads them all at once; each file
// once, however many devices it went to. In a worker where the browser allows one, started
// with what connecting without internet needs (prefetchForOffline) or on the first file.
const fingerprintsByFile = new WeakMap();
let fingerprintTurn = Promise.resolve();
let fingerprintWorker = null;
let fingerprintAsk = null;
let fingerprintAsks = 0;

export function fingerprintFile(blob) {
  let promise = fingerprintsByFile.get(blob);
  if (!promise) {
    promise = fingerprintTurn.then(() => digestAway(blob));
    fingerprintTurn = promise.catch(() => {});
    fingerprintsByFile.set(blob, promise);
    promise.catch(() => fingerprintsByFile.delete(blob));
  }
  return promise;
}

// The worker is loaded once a first, empty file has come back through it.
export function warmFingerprints() {
  fingerprintFile(new Blob([])).then(() => {
    if (E2E_STATE) E2E_STATE.fingerprintWorker = fingerprintWorker ? 'ready' : 'page';
  }, () => {});
}

function digestAway(blob) {
  if (fingerprintWorker === null) {
    try {
      fingerprintWorker = new Worker(new URL('../fingerprint-worker.js', import.meta.url), { type: 'module' });
      fingerprintWorker.onmessage = ({ data }) => {
        const ask = fingerprintAsk;
        if (!ask || !data || data.id !== ask.id) return;
        fingerprintAsk = null;
        if (data.digest instanceof Uint8Array) ask.resolve(data.digest);
        else ask.reject(new Error(data.error || 'Fingerprint failed'));
      };
      // No module workers here: the page does it, a slice at a time.
      fingerprintWorker.onerror = () => {
        const ask = fingerprintAsk;
        fingerprintAsk = null;
        try { fingerprintWorker.terminate(); } catch {}
        fingerprintWorker = false;
        if (ask) digestBlob(ask.blob).then(ask.resolve, ask.reject);
      };
    } catch {
      fingerprintWorker = false;
    }
  }
  if (!fingerprintWorker) return digestBlob(blob);
  return new Promise((resolve, reject) => {
    fingerprintAsks += 1;
    fingerprintAsk = { id: fingerprintAsks, blob, resolve, reject };
    fingerprintWorker.postMessage({ id: fingerprintAsks, blob });
  });
}

/* ---------- Check a file's fingerprint ----------
 *
 * Any file, with or without a room, read here and sent nowhere. It shows what a transfer
 * shows, so a file that came another way can be held against one that came through Atonashi,
 * or against the SHA-256 a download publishes. Pasted, the first 16 characters will do.
 */

const fingerprintFileInput = document.getElementById('fingerprint-file');
const fingerprintResultEl = document.getElementById('fingerprint-result');
const fingerprintNameEl = document.getElementById('fingerprint-name');
const fingerprintCodeEl = document.getElementById('fingerprint-code');
const fingerprintCopyBtn = document.getElementById('fingerprint-copy');
const fingerprintCompareInput = document.getElementById('fingerprint-compare');
const fingerprintVerdictEl = document.getElementById('fingerprint-verdict');
let checkedFingerprint = '';
let fingerprintChecks = 0;

function renderFingerprintVerdict() {
  const wanted = fingerprintCompareInput.value.replace(/[\s:-]/g, '').toLowerCase();
  let text = '';
  let tone = '';
  if (wanted && checkedFingerprint) {
    if (!/^(?:[0-9a-f]{16}|[0-9a-f]{64})$/.test(wanted)) {
      text = 'A fingerprint is 64 characters of 0-9 and A-F, or the first 16 of them.';
    } else if (checkedFingerprint.startsWith(wanted)) {
      tone = 'ok';
      text = `The same: ${wanted.length === 64 ? 'all 64' : 'the first 16'} characters match.`;
    } else {
      tone = 'warn';
      text = 'Not the same: this is a different file, or a changed one.';
    }
  } else if (wanted) {
    text = 'Choose the file to compare.';
  }
  fingerprintVerdictEl.textContent = text;
  fingerprintVerdictEl.className = `hint${tone ? ` transfer-outcome-${tone}` : ''}`;
  if (E2E_STATE) E2E_STATE.fingerprintVerdict = tone || (text ? 'invalid' : '');
}

export function startFingerprints() {
  if (fingerprintFileInput && fingerprintResultEl && fingerprintCompareInput && fingerprintVerdictEl) {
    fingerprintFileInput.onchange = async () => {
      const file = fingerprintFileInput.files && fingerprintFileInput.files[0];
      fingerprintFileInput.value = '';
      if (!file) return;
      const turn = ++fingerprintChecks;
      checkedFingerprint = '';
      fingerprintResultEl.hidden = false;
      fingerprintNameEl.textContent = sanitizeFileName(file.name) || 'The file';
      fingerprintCodeEl.textContent = 'Reading…';
      fingerprintCodeEl.removeAttribute('title');
      fingerprintCopyBtn.hidden = true;
      renderFingerprintVerdict();
      let hex = '';
      try {
        hex = hexId(await fingerprintFile(file));
      } catch {}
      // A newer choice has its own reading.
      if (turn !== fingerprintChecks) return;
      checkedFingerprint = hex;
      fingerprintCodeEl.textContent = hex ? shortFingerprint(hex) : 'Could not be read';
      if (hex) fingerprintCodeEl.title = hex;
      fingerprintCopyBtn.hidden = !hex;
      renderFingerprintVerdict();
      if (E2E_STATE) E2E_STATE.checkedFingerprint = hex;
    };
    fingerprintCompareInput.oninput = renderFingerprintVerdict;
    fingerprintCopyBtn.onclick = () => copyFrom(fingerprintCopyBtn, checkedFingerprint);
  }
}
