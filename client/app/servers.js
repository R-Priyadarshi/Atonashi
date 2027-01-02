/**
 * The STUN and TURN servers a connection may use: from the invite link, from the server, or typed
 * under Network.
 */

import { DEFAULT_ICE_SERVERS } from '../transport.js';
import {
  HAS_WEBRTC, RELAY_URL, sanitizeIceServers, hasTurnIceServer, ICE_SERVERS, LINK_HAS_ICE_SERVERS,
  LINK_HAS_ICE_POLICY,
} from './address.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { iceServersJsonInput, iceRelayOnlyInput } from './elements.js';
import { addActivity, setStatus } from './activity.js';
import { updateJoinLink } from './invite.js';
import { showNotice } from './guide.js';
import { renderPreflight } from './dashboard.js';

const hideAddressInput = document.getElementById('hide-address');
const iceStateEl = document.getElementById('ice-state');

/* ---------- What the server tells the page at the start ---------- */

async function loadRuntimeConfig() {
  if (typeof fetch !== 'function') return;

  let res = null;
  try {
    res = await fetch('/runtime-config', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
    });
  } catch {
    return;
  }

  if (!res || !res.ok) return;

  let cfg = null;
  try {
    cfg = await res.json();
  } catch {
    return;
  }
  if (!cfg || typeof cfg !== 'object') return;
  page.relayAvailable = cfg.relay === true && !!RELAY_URL;

  // What the invite link brought takes precedence over the server's defaults.
  const hasIcePolicyParam = LINK_HAS_ICE_POLICY;
  const hasIceServersParam = LINK_HAS_ICE_SERVERS;
  let loaded = false;

  if (!hasIceServersParam) {
    const sanitized = sanitizeIceServers(cfg.iceServers);
    if (sanitized) {
      page.runtimeIceServers = sanitized;
      loaded = true;
      if (iceServersJsonInput && !iceServersJsonInput.value.trim()) {
        try { iceServersJsonInput.value = JSON.stringify(sanitized, null, 2); } catch {}
      }
    }
  }

  if (!hasIcePolicyParam && typeof cfg.icePolicy === 'string' && cfg.icePolicy.trim().toLowerCase() === 'relay') {
    page.iceRelayOnly = true;
    if (iceRelayOnlyInput) iceRelayOnlyInput.checked = true;
    loaded = true;
  }

  renderIceState();
  // Whether there is a relay decides if a browser without WebRTC can connect at all.
  renderPreflight();
  if (loaded) updateJoinLink();
}

export const RUNTIME_CONFIG_READY = loadRuntimeConfig().catch(() => {});

export function setIceState(text) {
  if (!iceStateEl) return;
  iceStateEl.textContent = text || '';
}

// The network line under Advanced: how many servers a connection asks and where they come
// from, whether a relay is among them, and whether only a relay may be used (relay only, or
// the address hidden).
export function renderIceState() {
  if (page.iceServersInvalid) {
    setIceState('The list of ICE servers is not valid JSON');
    return;
  }
  if (!HAS_WEBRTC) {
    setIceState(page.relayAvailable
      ? 'WebRTC is off in this browser: connections go through Atonashi’s relay'
      : 'WebRTC is off in this browser, and no relay is available');
    return;
  }
  const servers = getIceServers();
  const relay = hasTurnIceServer(servers);
  if ((page.iceRelayOnly || page.hideAddress) && !relay) {
    setIceState(page.relayAvailable
      ? 'No TURN server: connections go through Atonashi’s relay'
      : 'Connecting only through a relay needs a TURN server, and none is set');
    return;
  }
  const source = page.iceServersOverride ? 'custom'
    : (ICE_SERVERS ? 'from the invite link' : (page.runtimeIceServers ? 'server default' : 'built-in default'));
  let through = relay ? 'TURN relay available' : 'STUN only, no TURN relay';
  if (!relay && page.relayAvailable) through = 'Atonashi’s relay when there is no direct route';
  const parts = [`ICE servers: ${Array.isArray(servers) ? servers.length : 0}`, source, through];
  if (page.iceRelayOnly) parts.push('relay only');
  if (page.hideAddress) parts.push('address hidden');
  setIceState(parts.join(' · '));
}

/* ---------- Servers a connection may use ---------- */

export function getIceServers() {
  return page.iceServersOverride || ICE_SERVERS || page.runtimeIceServers || DEFAULT_ICE_SERVERS;
}

export function getRtcConfig() {
  return page.iceRelayOnly || page.hideAddress ? { iceTransportPolicy: 'relay' } : null;
}

// Only relays, so that with the address hidden no STUN server is asked either. Null when
// there is none.
function relaysOnly(servers) {
  if (!Array.isArray(servers)) return null;
  const out = [];
  for (const server of servers) {
    if (!server || typeof server !== 'object') continue;
    const urls = (Array.isArray(server.urls) ? server.urls : [server.urls])
      .filter((url) => /^turns?:/i.test(String(url || '').trim()));
    if (urls.length) out.push({ ...server, urls });
  }
  return out.length ? out : null;
}

export function connectionIceServers() {
  return page.hideAddress ? relaysOnly(getIceServers()) : getIceServers();
}

// A device that hides its address, or takes only relays, and has no TURN server
// connects through Atonashi's relay from the start; so does one without WebRTC.
export function startsOnAtonashiRelay() {
  return page.relayAvailable && needsAtonashiRelay();
}

export function needsAtonashiRelay() {
  return !HAS_WEBRTC || ((page.iceRelayOnly || page.hideAddress) && !relaysOnly(getIceServers()));
}

// Why a device starts on Atonashi's relay, for the activity list.
export function relayReason() {
  if (!HAS_WEBRTC) return 'WebRTC is off in this browser';
  return page.hideAddress ? 'your address is hidden' : 'relays only';
}

// A hidden address needs a relay. Without one nothing is started, rather than a direct
// connection that would give the address away.
export function hidingNeedsRelay() {
  if (!HAS_WEBRTC && !page.relayAvailable) {
    showNotice({
      tone: 'warn',
      title: 'No relay to connect through',
      text: 'This browser has WebRTC turned off, so Atonashi connects it through its relay, and none is available right now. Try again later, or use a browser with WebRTC on.',
    });
    return true;
  }
  if (!page.hideAddress || page.relayAvailable || connectionIceServers()) return false;
  showNotice({
    tone: 'warn',
    title: 'No relay to hide your address behind',
    text: 'Hiding your address sends everything through Atonashi’s relay, and none is available right now. Try again later, or turn off Hide my address.',
  });
  return true;
}

export function onIceServersChanged() {
  if (!iceServersJsonInput) return;

  const raw = iceServersJsonInput.value.trim();
  page.iceServersOverride = null;
  page.iceServersInvalid = false;
  if (raw) {
    try {
      page.iceServersOverride = sanitizeIceServers(JSON.parse(raw));
    } catch {}
    page.iceServersInvalid = !page.iceServersOverride;
  }
  renderIceState();
  updateJoinLink();
}

export function startServers() {
  if (hideAddressInput) {
    hideAddressInput.onchange = () => {
      page.hideAddress = !!hideAddressInput.checked;
      addActivity('conn', page.hideAddress ? 'Address hidden from the other device: relay only' : 'Address no longer hidden');
      renderIceState();
      if (E2E_STATE) E2E_STATE.hideAddress = page.hideAddress;
    };
  }

  if (iceRelayOnlyInput) {
    iceRelayOnlyInput.onchange = () => {
      page.iceRelayOnly = !!iceRelayOnlyInput.checked;
      renderIceState();
      updateJoinLink();
      if (page.ws || page.link.transport) setStatus('Network setting changed. It applies from the next connection.');
    };
  }

  if (iceServersJsonInput) {
    iceServersJsonInput.onchange = onIceServersChanged;
  }
}
