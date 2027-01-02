/**
 * What the address says: the room of an invite link, its keys and its servers, and how the page is
 * to open. Anything secret is read once and taken out of the address bar.
 */

import { NOTE_KEY, readNoteLink } from '../sealed-note.js';

export const PARAMS = new URLSearchParams(location.search);
// Tor Browser has no WebRTC, nor has a browser set up the same way: every
// connection then goes through Atonashi's relay, calls and screens too.
export const HAS_WEBRTC = typeof RTCPeerConnection === 'function';
// A sealed note that came in this page's own link (client/sealed-note.js). It is
// read here and taken out of the address bar at once (stripNoteFromUrl).
export const PAGE_NOTE = readNoteLink(location.hash);
export const HASH_PARAMS = (() => {
  try {
    const raw = String(location.hash || '').replace(/^#/, '').trim();
    if (!raw) return new URLSearchParams();
    return new URLSearchParams(raw);
  } catch {
    return new URLSearchParams();
  }
})();
// What an invite link says travels in its fragment, which browsers never send to a server: its
// relay (STUN/TURN) settings can include TURN credentials, and whoever delivers this site keeps a
// list of the addresses it was asked for, in which no room is to be named. The query
// string is still read, for links made by older builds and for local test set-ups.
const ROOM_LINK_KEYS = Object.freeze(['roomId', 'autojoin', 'signalUrl', 'signalPort', 'signal']);
const ICE_LINK_KEYS = Object.freeze([
  'iceServers',
  'icePolicy',
  'stun',
  'turn',
  'turnUser',
  'turnUsername',
  'turnPass',
  'turnCredential',
]);

for (const key of [...ROOM_LINK_KEYS, ...ICE_LINK_KEYS]) {
  if (PARAMS.has(key)) continue;
  for (const value of HASH_PARAMS.getAll(key)) PARAMS.append(key, value);
}

export const IS_E2E = PARAMS.has('e2e');
export const E2E_ROLE = PARAMS.get('role'); // 'create' | 'join'
export const E2E_AUTO_READY = PARAMS.has('autoReady');
export const FORCE_NO_FOLDER_UPLOAD = PARAMS.has('noFolderUpload');
// The harness takes offered files without asking unless a scenario asks for it,
// so the scenarios written before offers run as they always have.
export const E2E_ASK_EACH_BATCH = PARAMS.get('askEachBatch') === '1';
export const E2E_RECV_DELAY_MS = (() => {
  if (!IS_E2E) return 0;
  const raw = Number(PARAMS.get('recvDelayMs') || 0);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(3000, Math.max(0, Math.floor(raw)));
})();
// Test-only: shrink the download-mode memory budget so its limit can be exercised
// without moving gigabytes.
export const E2E_DOWNLOAD_LIMIT_BYTES = (() => {
  if (!IS_E2E) return 0;
  const raw = Number(PARAMS.get('downloadLimitMb') || 0);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.floor(Math.min(4096, raw) * 1024 * 1024);
})();
export const QR_SCAN_MODE = (() => {
  const raw = String(PARAMS.get('qrScanMode') || '').trim().toLowerCase();
  if (raw === 'detector' || raw === 'jsqr') return raw;
  return 'auto';
})();

export const SIGNALING_URL = (() => {
  const explicit = PARAMS.get('signalUrl');
  if (explicit) return explicit;

  const proto = location.protocol === 'https:' ? 'wss' : 'ws';

  // Default: same-origin signaling (recommended for deployment).
  // Override:
  // - ?signalUrl=ws(s)://host:port
  // - ?signalPort=8080 (or ?signal=8080)
  const rawPort = PARAMS.get('signalPort') || PARAMS.get('signal');
  if (rawPort) {
    const signalPort = Number(rawPort) || 8080;
    const host = location.hostname || 'localhost';
    return `${proto}://${host}:${signalPort}/signal`;
  }

  const host = location.host || `${location.hostname || 'localhost'}:8080`;
  return `${proto}://${host}/signal`;
})();

// Atonashi's relay is on the same server as the rooms that hand out its tickets.
export const RELAY_URL = (() => {
  try {
    const url = new URL(SIGNALING_URL);
    url.pathname = '/relay';
    url.search = '';
    return url.href;
  } catch {
    return '';
  }
})();

/* ---------- What the link said, taken out of the address ---------- */

export function stripPassphraseFromUrl() {
  // If a share link contained a passphrase, remove it from the address bar and
  // in-memory param stores to avoid accidental persistence.
  try {
    if (!PARAMS.has('passphrase') && !HASH_PARAMS.has('passphrase')) return;
    const url = new URL(location.href);
    url.searchParams.delete('passphrase');
    const hash = new URLSearchParams(String(url.hash || '').replace(/^#/, ''));
    hash.delete('passphrase');
    url.hash = hash.toString() ? `#${hash.toString()}` : '';
    PARAMS.delete('passphrase');
    HASH_PARAMS.delete('passphrase');
    history.replaceState(null, '', url.toString());
  } catch {}
}

export function stripRoomJoinKeyFromUrl() {
  // If a share link contained room auth key material, remove it from the
  // address bar and in-memory params to reduce accidental persistence.
  try {
    const names = ['roomJoinKey', 'joinKey', 'linkKey'];
    if (!names.some((name) => PARAMS.has(name) || HASH_PARAMS.has(name))) return;
    const url = new URL(location.href);
    const hash = new URLSearchParams(String(url.hash || '').replace(/^#/, ''));
    for (const name of names) {
      url.searchParams.delete(name);
      hash.delete(name);
      PARAMS.delete(name);
      HASH_PARAMS.delete(name);
    }
    url.hash = hash.toString() ? `#${hash.toString()}` : '';
    history.replaceState(null, '', url.toString());
  } catch {}
}

// A sealed note's link, gone from the address bar as soon as it is read, so that
// neither a reload nor a look at the screen finds it there. Read from the page itself, as a
// note may also come after the page has opened (a link followed on the same page).
export function stripNoteFromUrl() {
  try {
    HASH_PARAMS.delete(NOTE_KEY);
    const url = new URL(location.href);
    const hash = new URLSearchParams(String(url.hash || '').replace(/^#/, ''));
    if (!hash.has(NOTE_KEY)) return;
    hash.delete(NOTE_KEY);
    url.hash = hash.toString() ? `#${hash.toString()}` : '';
    history.replaceState(history.state, '', url.toString());
  } catch {}
}

stripNoteFromUrl();

export function getSecretParam(...names) {
  for (const name of names) {
    if (HASH_PARAMS.has(name)) {
      const v = HASH_PARAMS.get(name);
      if (typeof v === 'string' && v.trim()) return v;
    }
  }
  for (const name of names) {
    if (PARAMS.has(name)) {
      const v = PARAMS.get(name);
      if (typeof v === 'string' && v.trim()) return v;
    }
  }
  return '';
}

export function stripIceFromUrl() {
  // If a share link contained ICE/TURN config, remove it from the address bar and
  // from PARAMS to avoid accidental persistence (history, server access logs).
  try {
    let had = false;
    for (const k of ICE_LINK_KEYS) {
      if (PARAMS.has(k)) {
        had = true;
        break;
      }
    }
    if (!had) return;

    const url = new URL(location.href);
    const hash = new URLSearchParams(String(url.hash || '').replace(/^#/, ''));
    for (const k of ICE_LINK_KEYS) {
      try { url.searchParams.delete(k); } catch {}
      try { hash.delete(k); } catch {}
      try { PARAMS.delete(k); } catch {}
    }
    const hashText = hash.toString();
    url.hash = hashText ? `#${hashText}` : '';
    history.replaceState(null, '', url.toString());
  } catch {}
}

export function sanitizeIceServers(value) {
  if (!Array.isArray(value)) return null;
  const out = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;

    let urls = item.urls;
    if (typeof urls === 'string') {
      urls = urls.trim();
      if (!urls) continue;
    } else if (Array.isArray(urls)) {
      const list = [];
      for (const u of urls) {
        if (typeof u === 'string' && u.trim()) list.push(u.trim());
        if (list.length >= 8) break;
      }
      if (list.length === 0) continue;
      urls = list.length === 1 ? list[0] : list;
    } else {
      continue;
    }

    const server = { urls };
    if (typeof item.username === 'string' && item.username) server.username = item.username;
    if (typeof item.credential === 'string' && item.credential) server.credential = item.credential;
    if (typeof item.credentialType === 'string' && item.credentialType) server.credentialType = item.credentialType;

    out.push(server);
    if (out.length >= 8) break;
  }
  return out.length ? out : null;
}

export function hasTurnIceServer(servers) {
  if (!Array.isArray(servers)) return false;
  return servers.some((server) => {
    if (!server || typeof server !== 'object') return false;
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    return urls.some((url) => /^turns?:/i.test(String(url || '').trim()));
  });
}

function parseIceServersFromParams(params) {
  const raw = params.get('iceServers');
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const sanitized = sanitizeIceServers(parsed);
      if (sanitized) return sanitized;
    } catch {}
  }

  const servers = [];
  for (const stun of params.getAll('stun')) {
    if (typeof stun === 'string' && stun.trim()) servers.push({ urls: stun.trim() });
    if (servers.length >= 8) break;
  }

  const turns = params.getAll('turn').filter((u) => typeof u === 'string' && u.trim()).map((u) => u.trim());
  if (turns.length > 0) {
    const username = params.get('turnUser') || params.get('turnUsername') || '';
    const credential = params.get('turnPass') || params.get('turnCredential') || '';
    const turn = { urls: turns.length === 1 ? turns[0] : turns };
    if (username) turn.username = username;
    if (credential) turn.credential = credential;
    servers.push(turn);
  }

  return servers.length ? servers : null;
}

function hasIceServersInParams(params) {
  if (!params) return false;
  return (
    params.has('iceServers') ||
    params.getAll('stun').length > 0 ||
    params.getAll('turn').length > 0 ||
    params.has('turnUser') ||
    params.has('turnUsername') ||
    params.has('turnPass') ||
    params.has('turnCredential')
  );
}

export const ICE_SERVERS = parseIceServersFromParams(PARAMS);
// Remembered now: the link's relay settings are removed from PARAMS (and the address
// bar) soon after load, before the server's own defaults have arrived.
export const LINK_HAS_ICE_SERVERS = hasIceServersInParams(PARAMS);
export const LINK_HAS_ICE_POLICY = PARAMS.has('icePolicy');
export const ICE_POLICY = (() => {
  const raw = PARAMS.get('icePolicy');
  if (!raw) return null;
  const v = String(raw).trim().toLowerCase();
  if (v === 'relay') return 'relay';
  return null;
})();

// The same decision preloader-boot.js makes before the page is drawn; the two must agree.
// An automated browser is not sent anywhere else: search engines read the page with one.
export const defaultDashboardView = (() => {
  if (PARAMS.get('dashboard') === '1') return true;
  if (PARAMS.get('view') === 'dashboard') return true;
  if (PARAMS.get('autojoin') === '1') return true;
  if (String(PARAMS.get('roomId') || '').trim()) return true;
  if (PAGE_NOTE) return true;
  return PARAMS.has('e2e');
})();
