/**
 * Brings a connection about: the description of each side, a direct way or the relay, and a restart
 * when the way is lost.
 */

import { AtonashiTransport } from '../transport.js';
import { Flow } from '../flow.js';
import { createLinkNonce } from '../crypto.js';
import { sanitizeCapabilities, NOT_COMPARED } from '../capabilities.js';
import { isFileId } from '../resume.js';
import { RELAY_URL } from '../app/address.js';
import { localCapabilities } from '../app/abilities.js';
import { page } from '../app/state.js';
import { E2E_STATE } from '../app/test-state.js';
import { sanitizeDeviceName } from '../app/format.js';
import { addActivity, setStatus } from '../app/activity.js';
import {
  getRtcConfig, connectionIceServers, startsOnAtonashiRelay, needsAtonashiRelay, relayReason,
} from '../app/servers.js';
import { clearNotice } from '../app/guide.js';
import { renderStateStrip, updateSendButton, renderPeerState } from '../app/dashboard.js';
import { tellArrival } from '../app/arrivals.js';
import {
  sendLocalCapabilities, scheduleSignalingReconnect, requestRelaySession,
} from '../app/server-line.js';
import { liveOfferTakenBack, sendWaitingOffer } from '../app/live-line.js';
import { warmHelpers } from '../app/offline.js';
import {
  CONNECT_SLOW_MS, CONNECT_DEADLINE_MS, E2E_CONNECT_DEADLINE_MS, RELAY_FALLBACK_MS, E2E_NO_DIRECT,
  E2E_GUESTS_APART, E2E_RELAY_FALLBACK_MS,
} from './frames.js';
import {
  VERSIONS_DIFFER, leads, hasRelay, signal, sendReadySignal, evaluateCapabilitiesCompatibilityState,
} from './ready.js';
import { startRouteProbe } from './route.js';
import { showSecurityCode, resetLinkBinding, startPq, sendLinkHello } from './keys.js';
import { sendFingerprints } from './fingerprint-exchange.js';
import { startCodeExchange } from './code-check.js';
import {
  resetPassphraseVerification, ensurePassphraseHandshakeLoop, maybeSendPassphraseHandshake,
} from './passphrase-proof.js';
import { onTransportControlFrame } from './receipts.js';
import { sendAppFrame } from './app-frames.js';
import {
  startLinkLiveness, linkGone, handleTransportEnded, beginLinkRecovery, endLinkRecovery,
  giveUpLinkRecovery, scheduleRecoveryOffer,
} from './recovery.js';
import { resetOutboundQueue } from './outbound-batch.js';
import { scheduleOfferReaskCheck, settleForeignInboundOffers } from './offering.js';
import { initReceiver } from './inbound.js';

// `withoutServer`: the descriptions go by QR code, whole, and only this
// device's own addresses can be in them, so no ICE server is asked and none is told.
function createTransport(link, { withoutServer = false } = {}) {
  link.linkEpoch += 1;
  link.peerPaused = false;
  link.flow = new Flow();
  resetLinkBinding(link);
  link.localLinkNonce = createLinkNonce();
  if (E2E_STATE) E2E_STATE.transportsMade = (E2E_STATE.transportsMade || 0) + 1;
  link.transport = withoutServer
    ? new AtonashiTransport(null, [])
    : new AtonashiTransport({
      sendCandidate: (candidate) => {
        if (!E2E_NO_DIRECT && !(link.side && E2E_GUESTS_APART)) signal(link, { candidate });
      },
    }, connectionIceServers() || undefined, getRtcConfig() || undefined);
  // Once nothing is waiting for an answer, a restart that waited goes, or else a
  // screen's or a call's request that waited for its turn. After the event, so that the
  // answer that made the connection stable is sent first.
  link.transport.onSignalingStable = () => setTimeout(() => {
    if (link.restartWaiting) {
      link.restartWaiting = false;
      triggerIceRestart(link).catch(() => {});
      return;
    }
    sendWaitingOffer(link);
  }, 0);
  link.transport.onOpen = () => {
    link.transportOpen = true;
    // The first frame on the channel, before anything is drawn: the device that was called waits for it
    // (transport.js), and the passphrase proof below is bound to both nonces.
    sendLinkHello(link);
    link.sideTries = 0;
    link.flow.through(link.transport.relay, link.pageBeside);
    if (link.transport.relay) link.relayLimitReached = false;
    if (E2E_STATE && !link.side) E2E_STATE.atonashiRelay = link.transport.relay;
    if (E2E_STATE && link.transport.pc) {
      const config = link.transport.pc.getConfiguration();
      E2E_STATE.connectionConfig = {
        policy: config.iceTransportPolicy,
        urls: (config.iceServers || []).flatMap((server) => [].concat(server.urls || [])),
      };
    }
    // Who joined in to send to everyone has not been waiting for each of them.
    if (!link.everOpen && !link.side) tellArrival('connected');
    link.everOpen = true;
    const recovered = link.linkRecoveryActive;
    endLinkRecovery(link);
    clearConnectGuidance(link);
    if (!link.side || recovered) clearNotice();
    if (recovered && (link.outboundResumables.size > 0 || link.inboundPartials.size > 0)) {
      addActivity('transfer', 'Connection back; interrupted transfers continue once both devices are verified');
    }
    if (recovered) scheduleOfferReaskCheck(link);
    setStatus(link.transport.relay && !link.side ? 'Connected through Atonashi’s relay' : 'Connected');
    if (link.side) sendAppFrame(link, { type: 'capabilities', payload: localCapabilities() });
    else sendLocalCapabilities(link.peerId);
    // Announce our crypto mode right away (ready or not) so each side can
    // tell the person whether a passphrase is still missing.
    try { sendReadySignal(link); } catch {}
    renderPeerState();
    updateSendButton();
    if (E2E_STATE) E2E_STATE.transportOpen = true;
    startLinkLiveness(link);
    startRouteProbe(link);
    showSecurityCode(link, link.transport);
    // A device that holds its transfers says so to every device it connects to.
    if (page.transfersPaused) sendAppFrame(link, { type: 'pause', payload: { on: true } });
    maybeSendPassphraseHandshake(link, 'transport open').catch(() => {});
    ensurePassphraseHandshakeLoop(link);
    // Whoever came by a link has not been on the connect screen (prefetchForOffline).
    warmHelpers();
  };

  link.transport.onClose = () => handleTransportEnded(link);
  link.transport.onError = () => handleTransportEnded(link);
  link.transport.onState = (e) => handleTransportState(link, e);

  // Without the server, the attempt starts once both codes are read (acceptAnswer).
  if (!withoutServer) watchConnectAttempt(link);

  // Drain any candidates that arrived before transport existed.
  if (link.pendingIce.length > 0) {
    const list = link.pendingIce;
    link.pendingIce = [];
    for (const c of list) {
      link.transport.addIceCandidate(c).catch(() => {});
    }
  }

  initReceiver(link);

  // Listen for peer control frames (ABORT + META receipt) for outbound transfers.
  link.transport.addEventListener('chunk', (data) => onTransportControlFrame(link, data));
}

// If no channel appears soon, say why that might be; give up on an attempt that goes on.
function watchConnectAttempt(link) {
  clearConnectGuidance(link);
  link.connectSlowTimer = setTimeout(() => {
    link.connectSlowTimer = null;
    if (link.transportOpen || !link.transport) return;
    link.connectSlow = true;
    renderStateStrip();
  }, CONNECT_SLOW_MS);
  link.connectDeadlineTimer = setTimeout(() => {
    link.connectDeadlineTimer = null;
    if (link.transportOpen || !link.transport) return;
    addActivity('warn', 'No connection before the deadline; giving up on this attempt');
    handleTransportEnded(link);
  }, E2E_CONNECT_DEADLINE_MS || CONNECT_DEADLINE_MS);
  // The device that made the room moves to Atonashi's relay when no direct route
  // has opened by then. So does the one that leads of two guests, to its own (hasRelay).
  if (leads(link) && hasRelay(link) && link.transport && !link.transport.relay) {
    link.relayFallbackTimer = setTimeout(() => {
      link.relayFallbackTimer = null;
      requestRelay(link, 'no direct route yet');
    }, E2E_RELAY_FALLBACK_MS || RELAY_FALLBACK_MS);
  }
}

// The device that made the room stops trying to reach the other one directly and
// asks the rooms for Atonashi's relay. Its own attempt ends first, so the two devices can
// never be left on different routes; the other device follows the ticket it is given.
function requestRelay(link, reason) {
  if (link.relayFallbackTimer) {
    clearTimeout(link.relayFallbackTimer);
    link.relayFallbackTimer = null;
  }
  if (!leads(link) || !hasRelay(link) || !link.transport || link.transportOpen || link.transport.relay) return;
  if (link.side) {
    link.transport.awaitRelay();
    goThrough(link, link.side.newSession());
    addActivity('conn', `Connecting through the device that opened the room: ${reason}`);
    return;
  }
  if (!requestRelaySession(link.peerId)) return;
  link.transport.awaitRelay();
  addActivity('conn', `Connecting through Atonashi’s relay: ${reason}`);
  setStatus('Connecting through Atonashi’s relay…');
  if (E2E_STATE) E2E_STATE.relayRequests = (E2E_STATE.relayRequests || 0) + 1;
}

// The other device cannot reach this one directly, or must not: it asks the device that
// made the room to move to the relay, since only that one asks the rooms for it.
function askForRelay(link, reason) {
  if (leads(link) || !hasRelay(link) || !link.transport || link.transportOpen || link.transport.relay) return;
  link.transport.awaitRelay();
  signal(link, { relay: true });
  if (link.side) return;
  addActivity('conn', `Connecting through Atonashi’s relay: ${reason}`);
  setStatus('Connecting through Atonashi’s relay…');
}

// Two guests talk through the device that opened the room from here on. The one that
// leads names the session, and the other one is here because it did.
export function goThrough(link, session) {
  useRelayTicket(link, { session, role: link.side.first ? 'a' : 'b' }, () => link.side.socket(session));
}

// A ticket for Atonashi's relay. The device that made the room takes the one it asked for, if
// it is still waiting for it. The other device takes its ticket whatever it was doing: the
// first device has already let go of everything else.
export function useRelayTicket(link, ticket, way = () => RELAY_URL) {
  if (page.offline) return;
  if (ticket.role === 'a') {
    if (!link.transport || link.transportOpen || !link.transport.relay || link.transport.channel) return;
  } else {
    if (link.transport && link.transportOpen) {
      addActivity('conn', 'The other device offered a new connection; replacing the old one');
      beginLinkRecovery(link, { wasOpen: true });
    }
    if (!link.transport) createTransport(link);
  }
  try {
    link.transport.openRelay(way(), ticket);
  } catch {
    handleTransportEnded(link);
  }
}

// The rooms could not give these two devices a relay session: today's allowance is spent
// ('limit'), the relay is off or busy, or the other device has gone. The device that made
// the room has already let go of its direct attempt, so the attempt ends on both devices
// rather than leaving the other one to wait for its deadline.
export function relayUnavailable(link, reason) {
  if (reason === 'limit') link.relayLimitReached = true;
  addActivity('warn', reason === 'limit' ? 'Atonashi’s relay has carried all it can today' : 'Atonashi’s relay is not available right now');
  if (!link.transport || link.transportOpen || link.transport.channel || (page.isInitiator && !link.transport.relay)) return;
  handleTransportEnded(link);
}

// The first device's description, for its code. A code shown before and not answered
// is replaced.
export async function describeOffer(link) {
  if (link.transport && !link.transportOpen) resetPeerLink(link);
  createTransport(link, { withoutServer: true });
  await link.transport.createOffer();
  noteDescriptionRetry(link);
  return link.transport ? link.transport.gatheredDescription() : null;
}

// The second device's description, answering the first one's code. After a drop it
// replaces the connection that was lost, so what was cut off can continue.
export async function describeAnswer(link, offer) {
  if (link.transport) {
    if (link.transportOpen) beginLinkRecovery(link, { wasOpen: true });
    else resetPeerLink(link);
  }
  createTransport(link, { withoutServer: true });
  await link.transport.handleOffer(offer);
  noteDescriptionRetry(link);
  return link.transport ? link.transport.gatheredDescription() : null;
}

// The first device has read the second one's code: the two can find each other now.
export async function acceptAnswer(link, answer) {
  if (!link.transport || link.transportOpen) return false;
  await link.transport.handleAnswer(answer);
  watchConnectAttempt(link);
  return true;
}

export function clearConnectGuidance(link) {
  if (link.connectSlowTimer) {
    clearTimeout(link.connectSlowTimer);
    link.connectSlowTimer = null;
  }
  if (link.connectDeadlineTimer) {
    clearTimeout(link.connectDeadlineTimer);
    link.connectDeadlineTimer = null;
  }
  if (link.relayFallbackTimer) {
    clearTimeout(link.relayFallbackTimer);
    link.relayFallbackTimer = null;
  }
  link.connectSlow = false;
}

/**
 * Throw away a half-built connection but keep the room, so the same invite
 * keeps working. Only meaningful for the device that created the room.
 */
export function resetPeerLink(link) {
  link.linkEpoch += 1;
  resetLinkBinding(link);
  resetOutboundQueue(link);
  clearConnectGuidance(link);
  link.peerReady = false;
  link.peerStateKnown = false;
  link.peerSessionToken = '';
  link.peerCapabilities = null;
  link.capabilitiesCompatible = false;
  link.compatibilityReason = NOT_COMPARED;
  link.peerCryptoMode = 'none';
  link.peerHandshakeSeen = false;
  resetPassphraseVerification(link);
  link.restartInFlight = false;
  if (link.restartTimer) {
    clearTimeout(link.restartTimer);
    link.restartTimer = null;
  }
  link.pendingIce = [];
  link.lastIceState = null;

  if (link.sessionManager) {
    link.sessionManager.handleClose();
    link.sessionManager.destroy();
    link.sessionManager = null;
  }
  if (link.receiver) {
    link.receiver.destroy();
    link.receiver = null;
  }
  if (link.transport) {
    link.transport.destroy();
    link.transport = null;
  }

  if (E2E_STATE) {
    E2E_STATE.peerReady = false;
    E2E_STATE.capabilitiesCompatible = false;
    E2E_STATE.peerProtocolVersion = null;
    E2E_STATE.iceConnectionState = null;
    E2E_STATE.restartInFlight = false;
    E2E_STATE.liveness = false;
  }

  renderPeerState();
  updateSendButton();
}

// Whether the other guest can be told something now, through the device that opened the
// room. A connection the two have goes on either way.
export function sideIsHere(link, here) {
  if (link.transportOpen) {
    const state = link.transport.pc ? link.transport.pc.iceConnectionState : '';
    if (here && (state === 'failed' || state === 'disconnected')) triggerIceRestart(link).catch(() => {});
  } else if (here) {
    link.sideTries = 0;
    scheduleRecoveryOffer(link, 0);
  } else if (link.transport) {
    resetPeerLink(link);
  }
}

/**
 * A connection offer that is not a renegotiation of the current connection (a new
 * session id in its o= line) means the other device started over after a drop.
 */
function isFreshConnectionOffer(link, sdp) {
  try {
    const current = link.transport && link.transport.pc && link.transport.pc.remoteDescription
      ? link.transport.pc.remoteDescription.sdp
      : '';
    const sessionId = (text) => {
      const m = /^o=\S+\s+(\S+)\s/m.exec(String(text || ''));
      return m ? m[1] : '';
    };
    const next = sessionId(sdp && sdp.sdp);
    const prev = sessionId(current);
    return !!(next && prev && next !== prev);
  } catch {
    return false;
  }
}

export async function startConnection(link) {
  // An offer that was to follow in a moment would only cut this one short (scheduleRecoveryOffer).
  clearTimeout(link.recoveryOfferTimer);
  link.recoveryOfferTimer = null;
  createTransport(link);
  if (startsRelayed(link)) {
    requestRelay(link, relayReason());
    return;
  }
  const offer = await link.transport.createOffer();
  noteDescriptionRetry(link);
  signal(link, { sdp: offer });
}

// A device that must not connect directly does not try, whether or not there is another way yet.
function startsRelayed(link) {
  return link.side ? needsAtonashiRelay() : startsOnAtonashiRelay();
}

// The browser refused a description it had just made, and the transport made it again on
// a new peer connection (transport.js _startOver).
function noteDescriptionRetry(link) {
  const retries = link.transport ? link.transport.takeDescriptionRetries() : 0;
  if (retries === 0) return;
  addActivity('warn', 'This browser refused its own connection description; made it again on a new connection');
  if (E2E_STATE) E2E_STATE.descriptionRetries = (E2E_STATE.descriptionRetries || 0) + retries;
}

// What the other device says for the two to find each other.
export async function takeSignal(link, payload) {
  try {
    await handleSignal(link, payload);
  } catch {
    // An offer or answer this browser cannot apply: the attempt cannot succeed.
    addActivity('warn', 'Could not apply the other device’s connection description');
    if (link.transport && !link.transportOpen) handleTransportEnded(link);
  }
}

async function handleSignal(link, payload) {
  if (!payload || typeof payload !== 'object') return;

  if (payload.app) {
    handleAppSignal(link, payload.app);
  }

  // The other device asks to move to Atonashi's relay (askForRelay).
  if (payload.relay === true) requestRelay(link, 'the other device asked for it');

  if (payload.sdp) {
    if (payload.sdp.type === 'offer') {
      // The other device started over after a drop: the old connection is gone even if
      // this side has not noticed yet. An offer is always a new connection to a
      // device on the relay.
      if (link.transport && (link.transport.relay || isFreshConnectionOffer(link, payload.sdp))) {
        addActivity('conn', 'The other device offered a new connection; replacing the old one');
        if (link.transportOpen) {
          linkGone(link);
          beginLinkRecovery(link, { wasOpen: true });
        } else resetPeerLink(link);
      }
      if (!link.transport) createTransport(link);
      if (startsRelayed(link)) {
        askForRelay(link, relayReason());
        return;
      }
      // A restart from the device that made the room, while this one waited for an
      // answer to a request of its own: the request is taken back and made again after.
      if (link.transport.pc && link.transport.pc.signalingState === 'have-local-offer') liveOfferTakenBack(link);
      const answer = await link.transport.handleOffer(payload.sdp);
      noteDescriptionRetry(link);
      signal(link, { sdp: answer });
    } else {
      if (link.transport) {
        await link.transport.handleAnswer(payload.sdp);
        if (link.restartInFlight) {
          link.restartInFlight = false;
          if (E2E_STATE) E2E_STATE.restartInFlight = false;
          setStatus('Connected');
        }
      }
    }
  }

  if (payload.candidate) {
    if (link.transport) {
      try {
        await link.transport.addIceCandidate(payload.candidate);
      } catch {
        // One unusable candidate does not end the attempt; others may still work.
      }
    } else {
      // Candidate can arrive before offer in some networks.
      // Queue it until transport exists.
      if (link.pendingIce.length < 256) link.pendingIce.push(payload.candidate);
    }
  }
}

export function handleAppSignal(link, app) {
  if (!app || typeof app.type !== 'string') return;

  if (app.type === 'capabilities') {
    const incoming = sanitizeCapabilities(app.payload);
    if (!incoming) {
      link.peerCapabilities = null;
      link.capabilitiesCompatible = false;
      link.compatibilityReason = 'The other device did not say properly what it can do';
      if (E2E_STATE) {
        E2E_STATE.capabilitiesCompatible = false;
        E2E_STATE.peerProtocolVersion = null;
      }
      addActivity('warn', link.compatibilityReason);
      setStatus(VERSIONS_DIFFER);
      renderPeerState();
      updateSendButton();
      if (page.localReady) {
        try { sendReadySignal(link); } catch {}
      }
      return;
    }

    const known = link.capabilitiesCompatible;
    link.peerCapabilities = incoming;
    const result = evaluateCapabilitiesCompatibilityState(link);

    if (result.ok) {
      if (!known) addActivity('conn', result.reason);
      startLinkLiveness(link);
      startCodeExchange(link);
      // Whether keys take the quantum-safe secret is known from here on.
      startPq(link);
      maybeSendPassphraseHandshake(link, 'capabilities', { force: true }).catch(() => {});
      ensurePassphraseHandshakeLoop(link);
      sendFingerprints(link);
    } else {
      addActivity('warn', link.compatibilityReason);
      setStatus(VERSIONS_DIFFER);
    }

    renderPeerState();
    updateSendButton();
    if (page.localReady) {
      try { sendReadySignal(link); } catch {}
    }
    return;
  }

  if (app.type === 'ready') {
    // The other device pressed Leave room: nothing will come back, so a connection that
    // is being restored ends now instead of after LINK_RECOVERY_MS.
    if (app.payload && app.payload.leaving === true) {
      addActivity('conn', 'The other device left the room');
      link.peerLeftDeliberately = true;
      if (link.linkRecoveryActive && !link.transportOpen) {
        giveUpLinkRecovery(link, { peerLeft: true });
        return;
      }
    }
    const ready = !!(app.payload && app.payload.value);
    if (!link.peerStateKnown || ready !== link.peerReady) {
      addActivity('conn', ready ? 'The other device is ready to receive' : 'The other device is not ready to receive yet');
    }
    link.peerReady = ready;
    link.peerStateKnown = true;
    link.peerSessionToken = isFileId(app.payload && app.payload.sid) ? app.payload.sid : '';
    link.deviceName = sanitizeDeviceName(app.payload && app.payload.name) || link.deviceName;
    settleForeignInboundOffers(link, link.peerSessionToken);
    link.peerCryptoMode = (app.payload && app.payload.cryptoMode === 'passphrase')
      ? 'passphrase'
      : 'none';

    renderPeerState();
    updateSendButton();
    maybeSendPassphraseHandshake(link, 'peer ready').catch(() => {});
    ensurePassphraseHandshakeLoop(link);
    if (E2E_STATE) E2E_STATE.peerReady = link.peerReady;
    return;
  }
}

function handleTransportState(link, e) {
  const state = e && e.iceConnectionState ? e.iceConnectionState : null;
  if (E2E_STATE) E2E_STATE.iceConnectionState = state;

  if (!state) return;
  if (state !== link.lastIceState) {
    addActivity('conn', `Connection: ${state}`);
    link.lastIceState = state;
    // It may go another way now, unless the browser only stopped looking for one.
    if (state !== 'completed') link.flow.forget();
  }
  // Without the server nothing can carry an ICE restart, so a connection that
  // failed is over now rather than once it has gone quiet. Before it opened, too: Firefox
  // gives up on a second device's attempt about five seconds after its code is shown when
  // it cannot reach the first device by the name that one gave, and the second device then
  // shows a fresh code at once (offlineAttemptFailed).
  if (page.offline) {
    if (state === 'failed') handleTransportEnded(link);
    return;
  }
  // An attempt that failed before it opened goes on through Atonashi's relay.
  if (!link.transportOpen) {
    if (state === 'failed') {
      if (leads(link)) requestRelay(link, 'no direct route');
      else askForRelay(link, 'no direct route');
    }
    return;
  }
  if (!leads(link)) return;

  // Attempt ICE restart if the connection looks unhealthy.
  if (state === 'failed') {
    triggerIceRestart(link).catch(() => {});
    return;
  }

  if (state === 'disconnected') {
    // Give it a short window to self-heal; restart if it stays disconnected.
    if (link.restartTimer) return;
    link.restartTimer = setTimeout(() => {
      link.restartTimer = null;
      if (!link.transport || link.transport.destroyed) return;
      if (!link.transport.pc) return;
      if (link.transport.pc.iceConnectionState !== 'disconnected') return;
      triggerIceRestart(link).catch(() => {});
    }, 1500);
  }
}

export async function triggerIceRestart(link) {
  if (!leads(link)) return;
  if (link.restartInFlight) return;
  // Two guests go on once the other one can be told something again (sideIsHere).
  if (link.side && !link.side.here) return;
  if (!link.side && (!page.ws || page.ws.readyState !== WebSocket.OPEN)) {
    // Best-effort: try to regain signaling so ICE restart can happen.
    addActivity('warn', 'Looking for a way to the other device again once the server is back');
    scheduleSignalingReconnect();
    return;
  }
  if (!link.transport || link.transport.destroyed) return;
  // A screen or a call asked for a description over the connection, and it is not answered
  // yet: the restart waits until it is (transport.onSignalingStable), as two cannot be under
  // way at once.
  if (link.transport.pc && link.transport.pc.signalingState !== 'stable') {
    link.restartWaiting = true;
    return;
  }

  link.restartInFlight = true;
  if (E2E_STATE) {
    E2E_STATE.restartInFlight = true;
    E2E_STATE.restartCount = (E2E_STATE.restartCount || 0) + 1;
  }

  try {
    const offer = await link.transport.createOffer({ iceRestart: true });
    signal(link, { sdp: offer });
    addActivity('conn', 'Looking for a way to the other device again');
    setStatus('Reconnecting…');
  } catch (err) {
    link.restartInFlight = false;
    if (E2E_STATE) E2E_STATE.restartInFlight = false;
    addActivity('warn', 'Could not look for a way to the other device again');
    throw err;
  }
}
