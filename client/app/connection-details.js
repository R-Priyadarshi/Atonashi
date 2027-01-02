/**
 * The state of the connections as it is, under Advanced. It stays on this screen, and addresses are
 * left out of it.
 */

import { findSelectedCandidatePair } from '../route.js';
import { hasTurnIceServer } from './address.js';
import { BASE_CAPABILITIES } from './abilities.js';
import { page } from './state.js';
import { setStatus } from './activity.js';
import { sendPace, receivePace } from './progress.js';
import { getIceServers } from './servers.js';
import { getLocalCryptoMode } from './passphrase.js';
import { copyAndSay } from './invite.js';
import { signalingState } from './dashboard.js';
import { multiDevice, seatedLinks } from './devices.js';
import { getSecurityState } from '../link/ready.js';
import { pqActive } from '../link/keys.js';

const enableDiagnosticsInput = document.getElementById('enable-diagnostics');
const copyDiagnosticsBtn = document.getElementById('copy-diagnostics');
const diagnosticsEl = document.getElementById('diagnostics');

let diagnosticsInFlight = false;

function setDiagnosticsText(text) {
  if (diagnosticsEl) diagnosticsEl.textContent = text || '';
  page.lastDiagnosticsText = text || '';
  if (copyDiagnosticsBtn) copyDiagnosticsBtn.disabled = !page.lastDiagnosticsText;
}

function sanitizeCandidateStats(c) {
  // Never an IP address, a port or the address of a server.
  if (!c || typeof c !== 'object') return null;
  const out = {};
  if (typeof c.candidateType === 'string') out.candidateType = c.candidateType;
  if (typeof c.protocol === 'string') out.protocol = c.protocol;
  if (typeof c.networkType === 'string') out.networkType = c.networkType;
  if (typeof c.relayProtocol === 'string') out.relayProtocol = c.relayProtocol;
  return Object.keys(out).length ? out : null;
}

// The live statistics: this page, then each device it is connected to, numbered in the order
// of the device list. Never a name, an address or a port.
async function collectDiagnosticsSnapshot(shown) {
  const servers = getIceServers();
  return {
    v: 2,
    ts: new Date().toISOString(),
    page: {
      isSecureContext: !!window.isSecureContext,
      hasDirectoryPicker: typeof window.showDirectoryPicker === 'function',
      protocolVersion: BASE_CAPABILITIES.protocolVersion,
      minProtocolVersion: BASE_CAPABILITIES.minSupported,
      signaling: signalingState(),
      withoutInternet: !!page.offline,
      cryptoMode: getLocalCryptoMode(),
      iceServersCount: Array.isArray(servers) ? servers.length : 0,
      turnRelayConfigured: hasTurnIceServer(servers),
      atonashiRelay: !!page.relayAvailable,
      iceRelayOnly: !!page.iceRelayOnly,
      addressHidden: !!page.hideAddress,
      transfersPaused: !!page.transfersPaused,
      sendLimitBytesPerSecond: sendPace.bytesPerSecond || null,
      receiveLimitBytesPerSecond: receivePace.bytesPerSecond || null,
    },
    devices: await Promise.all(shown.map((l, i) => linkSnapshot(l, i + 1))),
  };
}

async function linkSnapshot(l, device) {
  const t = l.transport || null;
  const pc = t && t.pc ? t.pc : null;
  const ch = t && t.channel ? t.channel : null;
  const sec = getSecurityState(l);

  const snap = {
    device,
    transportOpen: !!l.transportOpen,
    peerReady: !!l.peerReady,
    route: l.connectionRoute || 'unknown',
    security: sec.key,
    quantumSafe: !!pqActive(l),
    passphraseVerified: !!l.passphraseVerified,
    peerCryptoMode: l.peerCryptoMode,
    peerProtocolVersion: l.peerCapabilities ? l.peerCapabilities.protocolVersion : null,
    peerMinProtocolVersion: l.peerCapabilities ? l.peerCapabilities.minSupported : null,
    capabilitiesCompatible: !!l.capabilitiesCompatible,
    compatibilityReason: l.compatibilityReason,
    pausedByPeer: !!l.peerPaused,
  };

  if (!pc) {
    if (t && t.relay) snap.note = l.side ? 'through the device that opened the room' : 'through Atonashi’s relay';
    else snap.note = 'no RTCPeerConnection';
    if (ch) {
      snap.channel = {
        readyState: ch.readyState,
        bufferedAmount: typeof ch.bufferedAmount === 'number' ? Math.max(0, Math.floor(ch.bufferedAmount)) : 0,
      };
    }
    return snap;
  }

  snap.pc = {
    iceConnectionState: pc.iceConnectionState || null,
    iceGatheringState: pc.iceGatheringState || null,
    signalingState: pc.signalingState || null,
    connectionState: pc.connectionState || null,
  };

  if (ch) {
    snap.channel = {
      readyState: ch.readyState,
      bufferedAmount: typeof ch.bufferedAmount === 'number' ? Math.max(0, Math.floor(ch.bufferedAmount)) : 0,
    };
  }

  let report = null;
  try {
    report = await pc.getStats();
  } catch {
    snap.note = 'getStats failed';
    return snap;
  }

  const byId = new Map();
  try {
    report.forEach((v) => {
      if (v && typeof v.id === 'string') byId.set(v.id, v);
    });
  } catch {}

  let selectedPair = null;
  try {
    selectedPair = findSelectedCandidatePair(byId);
  } catch {}

  if (selectedPair) {
    const rtt = typeof selectedPair.currentRoundTripTime === 'number' ? selectedPair.currentRoundTripTime : null;

    const selected = {
      state: selectedPair.state || null,
      nominated: selectedPair.nominated === true,
      rttMs: rtt != null ? Math.round(rtt * 1000) : null,
      availableOutgoingBitrate: typeof selectedPair.availableOutgoingBitrate === 'number'
        ? Math.floor(selectedPair.availableOutgoingBitrate)
        : null,
      bytesSent: typeof selectedPair.bytesSent === 'number' ? Math.floor(selectedPair.bytesSent) : null,
      bytesReceived: typeof selectedPair.bytesReceived === 'number' ? Math.floor(selectedPair.bytesReceived) : null,
      localCandidate: null,
      remoteCandidate: null,
    };

    const local = selectedPair.localCandidateId ? byId.get(selectedPair.localCandidateId) : null;
    const remote = selectedPair.remoteCandidateId ? byId.get(selectedPair.remoteCandidateId) : null;
    selected.localCandidate = sanitizeCandidateStats(local);
    selected.remoteCandidate = sanitizeCandidateStats(remote);

    snap.selectedCandidatePair = selected;
  }

  // If present, include a minimal data-channel stat block.
  try {
    for (const v of byId.values()) {
      if (!v || v.type !== 'data-channel') continue;
      snap.dataChannel = {
        state: v.state || null,
        messagesSent: typeof v.messagesSent === 'number' ? Math.floor(v.messagesSent) : null,
        messagesReceived: typeof v.messagesReceived === 'number' ? Math.floor(v.messagesReceived) : null,
        bytesSent: typeof v.bytesSent === 'number' ? Math.floor(v.bytesSent) : null,
        bytesReceived: typeof v.bytesReceived === 'number' ? Math.floor(v.bytesReceived) : null,
      };
      break;
    }
  } catch {}

  return snap;
}

async function updateDiagnosticsNow() {
  if (!page.diagnosticsEnabled) return;
  if (diagnosticsInFlight) return;
  diagnosticsInFlight = true;

  const shown = diagnosedLinks();
  const transports = shown.map((l) => l.transport);
  try {
    const snap = await collectDiagnosticsSnapshot(shown);
    // Avoid rendering stats from a stale transport after reconnect, or after they were
    // switched off while these were read.
    if (!page.diagnosticsEnabled || shown.some((l, i) => l.transport !== transports[i])) return;
    const text = JSON.stringify(snap, null, 2);
    setDiagnosticsText(text);
  } catch {
    // Silent: diagnostics must never affect app behaviour.
  } finally {
    diagnosticsInFlight = false;
  }
}

function startDiagnostics() {
  page.diagnosticsEnabled = true;
  if (page.diagnosticsTimer) return;
  setDiagnosticsText('');
  updateDiagnosticsNow().catch(() => {});
  page.diagnosticsTimer = setInterval(() => {
    updateDiagnosticsNow().catch(() => {});
  }, 1000);
}

function stopDiagnostics() {
  page.diagnosticsEnabled = false;
  if (page.diagnosticsTimer) {
    clearInterval(page.diagnosticsTimer);
    page.diagnosticsTimer = null;
  }
  diagnosticsInFlight = false;
  setDiagnosticsText('');
}

// The connections Connection details and the live statistics speak for: each device's when
// there are several, else the one there is.
export function diagnosedLinks() {
  const seated = page.isInitiator && multiDevice() ? seatedLinks() : [];
  return seated.length ? seated : (page.isInitiator ? [page.link] : page.links);
}

export function startConnectionDetails() {
  if (enableDiagnosticsInput) {
    enableDiagnosticsInput.onchange = () => {
      const enabled = !!enableDiagnosticsInput.checked;
      if (enabled) startDiagnostics();
      else stopDiagnostics();
    };
  }

  if (copyDiagnosticsBtn) {
    copyDiagnosticsBtn.onclick = () => {
      const text = page.lastDiagnosticsText;
      if (!text) {
        setStatus('No diagnostics to copy');
        return;
      }
      copyAndSay(copyDiagnosticsBtn, text, 'Diagnostics copied');
    };
  }
}
