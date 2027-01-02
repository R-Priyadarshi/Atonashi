/**
 * Draws QR codes, and fetches what that takes: vendor/qrcode-generator.js. And vendor/jsQR.js,
 * which reads a code where the browser has no detector of its own or the detector finds nothing.
 */

import { bringIntoView } from './into-view.js';

// Most visits need neither, and the two are large, so each is fetched from this site, as a script like
// any other, the first time it is wanted, or once the connect screen is up (prefetchForOffline:
// connecting without internet needs both, and the fingerprint worker, when there may be no way to fetch
// them). A fetch that failed is not kept, so asking again tries again.
const VENDOR_QR_GENERATOR = 'vendor/qrcode-generator.js';
const VENDOR_JSQR = 'vendor/jsQR.js';
const VENDOR_RETRY_AFTER_MS = 4000;
const vendorScriptLoads = new Map();
const vendorScriptFailedAt = new Map();

// Resolves true once the script has run and false when it could not be fetched. Never
// rejects. `retryNow: false` is for callers that ask many times a second (the camera): a
// fetch that has just failed is then not repeated for a few seconds.
function loadVendorScript(src, { retryNow = true } = {}) {
  const known = vendorScriptLoads.get(src);
  if (known) return known;
  if (!retryNow) {
    const failedAt = vendorScriptFailedAt.get(src);
    if (failedAt !== undefined && performance.now() - failedAt < VENDOR_RETRY_AFTER_MS) {
      return Promise.resolve(false);
    }
  }

  const pending = new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = src;
    script.onload = () => resolve(true);
    script.onerror = () => {
      vendorScriptLoads.delete(src);
      vendorScriptFailedAt.set(src, performance.now());
      try { script.remove(); } catch {}
      resolve(false);
    };
    document.head.appendChild(script);
  });
  vendorScriptLoads.set(src, pending);
  return pending;
}

export async function ensureQrGenerator(options) {
  if (typeof window.qrcode === 'function') return true;
  await loadVendorScript(VENDOR_QR_GENERATOR, options);
  return typeof window.qrcode === 'function';
}

export async function ensureJsQr(options) {
  if (typeof window.jsQR === 'function') return true;
  await loadVendorScript(VENDOR_JSQR, options);
  return typeof window.jsQR === 'function';
}

// Draws `text` as a QR code on `canvas` and shows it. Throws for text too long for a code.
export function drawQr(canvas, text) {
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();

  const quiet = 4;
  const modules = qr.getModuleCount();
  const cells = modules + (quiet * 2);
  const targetSize = 280;
  const scale = Math.max(2, Math.floor(targetSize / cells));
  const px = cells * scale;

  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = '#111111';
  for (let y = 0; y < modules; y++) {
    for (let x = 0; x < modules; x++) {
      if (!qr.isDark(y, x)) continue;
      ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
    }
  }
  const comesUp = canvas.hidden;
  canvas.hidden = false;
  if (comesUp) bringIntoView(canvas);
  return true;
}
