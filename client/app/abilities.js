/**
 * What this device is called and what it can do in this browser, as the other device is told.
 */

import {
  buildLocalCapabilities, FEATURE_PQ, FEATURE_LINK_KEY, FEATURE_LIVE_RELAY, FEATURE_BOARD,
  FEATURE_HOWL, FEATURE_PRINT, FEATURE_PRINT_PDF, FEATURE_CIRCLE,
} from '../capabilities.js';
import { captureSupported } from '../capture.js';
import { PRINTS, PRINTS_ANY_PDF } from '../print-only.js';
import { canCarryLive } from '../live-relay.js';
import { canTurnDown } from '../howl.js';
import { PARAMS, HAS_WEBRTC } from './address.js';
import { page } from './state.js';

function parseProtocolParam(name, fallback) {
  const raw = PARAMS.get(name);
  if (raw == null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  const v = Math.floor(n);
  if (v < 1) return fallback;
  return v;
}

function parseFeatureParam(name, fallbackList = []) {
  const raw = PARAMS.get(name);
  if (raw == null) {
    if (Array.isArray(fallbackList)) return Array.from(fallbackList);
    return [];
  }
  const s = String(raw).trim();
  if (!s) return [];
  return s.split(',').map((v) => String(v || '').trim()).filter(Boolean);
}

const localCapabilityOverrides = {};
if (PARAMS.has('protoVersion')) localCapabilityOverrides.protocolVersion = parseProtocolParam('protoVersion', null);
if (PARAMS.has('protoMin')) localCapabilityOverrides.minSupported = parseProtocolParam('protoMin', null);
if (PARAMS.has('protoFeatures')) localCapabilityOverrides.features = parseFeatureParam('protoFeatures');
if (PARAMS.has('protoRequired')) localCapabilityOverrides.requiredFeatures = parseFeatureParam('protoRequired');
export const BASE_CAPABILITIES = buildLocalCapabilities(localCapabilityOverrides);
let localCapabilitiesUsed = null;

// Quantum-safe keys need X25519 in WebCrypto, as join codes do, and so do the checks of an invite link
// and the shared page, which is always sealed with such keys. Decided once, when there is first another
// device to tell, and no connection is made before the browser has answered (askForJoinCodes): a browser
// without it does not offer them, so the two devices never disagree about using them. A browser that
// cannot carry sound and pictures through the relay does not offer that either, nor one that cannot
// turn down what it plays (howl.js), nor one what it cannot print (print-only.js).
export function localCapabilities() {
  if (!localCapabilitiesUsed) {
    const missing = [
      ...(page.joinCodesUsable === true ? [] : [FEATURE_PQ, FEATURE_LINK_KEY, FEATURE_BOARD, FEATURE_CIRCLE]),
      ...(canCarryLive ? [] : [FEATURE_LIVE_RELAY]),
      ...(canTurnDown() ? [] : [FEATURE_HOWL]),
      ...(PRINTS ? [] : [FEATURE_PRINT]),
      ...(PRINTS_ANY_PDF ? [] : [FEATURE_PRINT_PDF]),
    ];
    localCapabilitiesUsed = missing.length
      ? buildLocalCapabilities({
        ...localCapabilityOverrides,
        features: BASE_CAPABILITIES.features.filter((f) => !missing.includes(f)),
      })
      : BASE_CAPABILITIES;
  }
  return localCapabilitiesUsed;
}

export const canShowScreen = window.isSecureContext && (HAS_WEBRTC || canCarryLive) && !!(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');
export const canTalk = window.isSecureContext && (HAS_WEBRTC || canCarryLive) && captureSupported();
export const canDisguise = window.isSecureContext && captureSupported() && typeof AudioWorkletNode === 'function';

// This device as the others list it: its kind and browser, from the user agent. Nothing in
// it tells one person's phone from another's.
export const LOCAL_DEVICE_NAME = (() => {
  const ua = String(navigator.userAgent || '');
  let kind = 'Computer';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) kind = 'iPad';
  else if (/iPhone|iPod/.test(ua)) kind = 'iPhone';
  else if (/Android/.test(ua)) kind = /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  else if (/CrOS/.test(ua)) kind = 'Chromebook';
  else if (/Windows/.test(ua)) kind = 'Windows PC';
  else if (/Macintosh/.test(ua)) kind = 'Mac';
  else if (/Linux/.test(ua)) kind = 'Linux PC';
  let browser = '';
  if (/Edg(?:A|iOS)?\//.test(ua)) browser = 'Edge';
  else if (/OPR\//.test(ua)) browser = 'Opera';
  else if (/SamsungBrowser\//.test(ua)) browser = 'Samsung Internet';
  else if (/Firefox\/|FxiOS\//.test(ua)) browser = 'Firefox';
  else if (/Chrome\/|CriOS\//.test(ua)) browser = 'Chrome';
  else if (/Safari\//.test(ua)) browser = 'Safari';
  return browser ? `${kind} · ${browser}` : kind;
})();
export const QR_DETECTOR_SUPPORTED = typeof BarcodeDetector === 'function';

export const CAN_SHARE = !!(navigator.share && typeof navigator.share === 'function');
