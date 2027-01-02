/**
 * The line to the server: entering a room, what the server says, and coming back after a break.
 */

import { readRelayTicket } from '../relay.js';
import { isFileId } from '../resume.js';
import { sanitizeRoomJoinKey } from '../invite-package.js';
import { SIGNALING_URL } from './address.js';
import { localCapabilities } from './abilities.js';
import { DEFAULT_ROOM_SEATS, page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { roomIdInput, roomJoinKeyInput } from './elements.js';
import { sanitizePeerId, generateRoomJoinKey } from './format.js';
import { addActivity, setStatus } from './activity.js';
import { hasLiveTransfers } from './progress.js';
import { updateJoinLink } from './invite.js';
import { isLocalRoomOwner, applyRoomAuthorityFromMessage } from './room-owner.js';
import { showNotice } from './guide.js';
import { renderStateStrip, updateSendButton, renderPeerState } from './dashboard.js';
import {
  seatFree, anyLinkOpen, anyLinkRecovering, deviceLabel, linkOfPeer, linkForArrival, endLink,
  requestSeats,
} from './devices.js';
import { renderJoinCode, requestJoinCode, handleRoomCode, noteRoomEntered } from './join-codes.js';
import { cleanup } from './leaving.js';
import { sendReadySignal } from '../link/ready.js';
import {
  useRelayTicket, relayUnavailable, resetPeerLink, startConnection, takeSignal, triggerIceRestart,
} from '../link/connecting.js';
import { sendAppFrame } from '../link/app-frames.js';
import { handleTransportEnded, scheduleRecoveryOffer } from '../link/recovery.js';

// The Cloudflare copy pings each socket with a message, as a Worker cannot send a WebSocket
// ping (cloudflare/worker/worker.js); a socket that does not answer is closed. The app server pings
// at the WebSocket level, which the browser answers by itself.
function answerServerPing(socket, msg) {
  if (msg.type !== 'ping') return false;
  try { socket.send(JSON.stringify({ type: 'pong' })); } catch {}
  return true;
}

// What is said when two pages cannot work together; the activity log has the versions.
export const SERVER_UNREACHABLE = 'Could not reach the server';

export function sendLocalCapabilities(to = null) {
  try {
    sendApp('capabilities', localCapabilities(), to);
  } catch {
    // The server may be out of reach; the caller sees to reconnecting.
  }
}

export function clearSignalingReconnect() {
  if (page.signalingReconnectTimer) {
    clearTimeout(page.signalingReconnectTimer);
    page.signalingReconnectTimer = null;
  }
  page.signalingReconnectAttempts = 0;
  page.signalingReconnectInFlight = false;
  page.signalingReconnectNotBefore = 0;
}

/**
 * A host that is still waiting for its peer (room open, no negotiation yet)
 * can lose signaling without losing anything else. Its room must come back,
 * because the invite it already shared points at it.
 */
function canRecoverWaitingRoom() {
  return !!(page.isInitiator && page.activeRoomId && !page.links.some((l) => l.transport || l.transportOpen));
}

function sessionWantsSignaling() {
  return !!(!page.offline && page.activeRoomId && (anyLinkOpen() || anyLinkRecovering() || canRecoverWaitingRoom()));
}

export function scheduleSignalingReconnect() {
  if (!sessionWantsSignaling()) return;
  if (page.ws && (page.ws.readyState === WebSocket.OPEN || page.ws.readyState === WebSocket.CONNECTING)) return;
  if (page.signalingReconnectTimer || page.signalingReconnectInFlight) return;

  const attempt = Math.max(0, Math.floor(page.signalingReconnectAttempts));
  const base = 250;
  const max = 10_000;
  const backoff = Math.min(max, base * (2 ** attempt)) + Math.floor(Math.random() * 200);
  const delay = Math.max(backoff, page.signalingReconnectNotBefore - Date.now());
  addActivity('conn', `Reconnecting to the server in ${(delay / 1000).toFixed(1)} s (attempt ${attempt + 1})`);

  page.signalingReconnectTimer = setTimeout(() => {
    page.signalingReconnectTimer = null;
    attemptSignalingReconnect().catch(() => false).then((ok) => {
      page.signalingReconnectAttempts = ok ? 0 : Math.min(30, page.signalingReconnectAttempts + 1);
      if (!ok) scheduleSignalingReconnect();
    });
  }, delay);
}

// A network is there again: no reason to wait out the pause before the next attempt, and the
// pauses begin again.
export function retrySignalingNow() {
  page.signalingReconnectAttempts = 0;
  if (!page.signalingReconnectTimer) return;
  clearTimeout(page.signalingReconnectTimer);
  page.signalingReconnectTimer = null;
  scheduleSignalingReconnect();
}

/**
 * Messages that mean the same thing on the first signaling socket and on a
 * reconnected one. Returns true when the message was handled.
 */
async function handleRoomMessage(msg) {
  if (msg.type === 'room-code') {
    handleRoomCode(msg);
    return true;
  }

  if (msg.type === 'peer-joined') {
    if (!page.isInitiator) return true;
    const peerId = sanitizePeerId(msg.peerId);
    if (!peerId) return true;
    const l = linkForArrival(peerId, isFileId(msg.sid) ? msg.sid : '');
    noteRoomEntered(msg.code === true, l);
    applyRoomAuthorityFromMessage(msg);
    // A device that has just (re)joined cannot have seen an offer made before it was
    // here: replace an attempt that is still waiting for an answer.
    if (l.transport && !l.transportOpen) resetPeerLink(l);
    // Only negotiate a new connection if we don't already have one.
    if (!l.transport) {
      try {
        await startConnection(l);
      } catch {
        addActivity('warn', 'Could not create the connection offer');
        if (l.transport && !l.transportOpen) handleTransportEnded(l);
      }
    } else {
      setStatus('The other device is in touch with the server again');
      l.transport.expectWord();
    }
    renderPeerState();
    updateSendButton();
    return true;
  }

  // A ticket for Atonashi's relay, or why there is none.
  if (msg.type === 'relay' || msg.type === 'relay-unavailable') {
    const l = linkOfPeer(msg.peer);
    if (!l) return true;
    if (msg.type === 'relay-unavailable') {
      relayUnavailable(l, msg.reason);
    } else {
      const ticket = readRelayTicket(msg);
      if (ticket) useRelayTicket(l, ticket);
    }
    return true;
  }

  if (msg.type === 'signal') {
    const l = linkOfPeer(msg.from);
    if (!l) return true;
    await takeSignal(l, msg.payload);
    return true;
  }

  if (msg.type === 'peer-left') {
    applyRoomAuthorityFromMessage(msg);
    const l = linkOfPeer(msg.peerId);
    if (!l) return true;
    if (page.isInitiator) l.peerPresent = false;
    if (l.transportOpen) {
      // Signaling presence is not authoritative once P2P is established.
      // Transport close is the source of truth.
      setStatus('The other device lost the server; the two stay connected');
      return true;
    }

    if (page.isInitiator) {
      // The host keeps the room: the invite it shared must stay valid if
      // the other device reloads or drops out before a channel exists.
      resetPeerLink(l);
      // With other devices in the session, one that left before it was connected leaves
      // nothing behind but its seat, which waits for it.
      if (page.links.length > 1 && !l.linkRecoveryActive) {
        endLink(l, null, { keepSeat: true });
        return true;
      }
      setStatus(l.linkRecoveryActive
        ? 'The other device dropped off. Waiting for it to come back…'
        : 'The other device left before connecting. Still waiting for it to join.');
      renderPeerState();
      return true;
    }

    if (page.link.linkRecoveryActive) {
      // Its network may have dropped with ours; it rejoins the room when it is back.
      // LINK_RECOVERY_MS bounds the wait.
      setStatus('The other device dropped off. Waiting for it to come back…');
      return true;
    }

    cleanup();
    showNotice({
      tone: 'warn',
      title: 'The other device left the room',
      text: 'The room closed before a connection was made. Ask for a new invite, or create a room yourself.',
    });
    return true;
  }

  if (msg.type === 'room-key-rotated') {
    if (typeof msg.roomJoinKey === 'string') {
      const nextJoinKey = sanitizeRoomJoinKey(msg.roomJoinKey);
      if (nextJoinKey) {
        page.activeRoomJoinKey = nextJoinKey;
        if (roomJoinKeyInput) roomJoinKeyInput.value = nextJoinKey;
        updateJoinLink();
      }
    }
    applyRoomAuthorityFromMessage(msg);
    if (E2E_STATE) E2E_STATE.roomKeyRotatedCount = (E2E_STATE.roomKeyRotatedCount || 0) + 1;
    const rotatedBy = sanitizePeerId(msg.rotatedByPeerId);
    if (rotatedBy && page.localPeerId && rotatedBy === page.localPeerId) {
      setStatus('The room has a new join key');
    } else {
      setStatus('The owner gave the room a new join key');
    }
    return true;
  }

  if (msg.type === 'room-seats') {
    if (Number.isInteger(msg.seats) && msg.roomId === page.activeRoomId) page.roomSeats = msg.seats;
    // A seat nobody has taken gets a code, as a new room does; one taken back loses it.
    if (!seatFree()) page.hostJoinCode = null;
    else if (!page.hostJoinCode) requestJoinCode();
    renderJoinCode();
    renderPeerState();
    updateSendButton();
    return true;
  }

  if (msg.type === 'room-removed') {
    if (msg.roomId !== page.activeRoomId) return true;
    cleanup();
    showNotice({
      tone: 'info',
      title: 'The host removed this device',
      text: 'The device that made the room disconnected this one. Ask it for a new invite to connect again.',
    });
    return true;
  }

  if (msg.type === 'room-owner-changed') {
    applyRoomAuthorityFromMessage(msg);
    setStatus(isLocalRoomOwner() ? 'This device now owns the room' : 'The room has a new owner');
    return true;
  }

  if (msg.type === 'room-closed') {
    const closedBy = sanitizePeerId(msg.closedByPeerId);
    const closedByMe = !!(closedBy && page.localPeerId && closedBy === page.localPeerId);
    cleanup();
    setStatus('The owner closed the room');
    if (!closedByMe) {
      showNotice({
        tone: 'info',
        title: 'The room was closed',
        text: 'The device that created the room closed it for everyone. Ask for a new invite to connect again.',
      });
    }
    return true;
  }

  return false;
}

/**
 * The live signaling socket closed after the room had been entered.
 */
function handleSignalingSocketClosed() {
  page.ws = null;
  if (E2E_STATE) E2E_STATE.signalingConnected = false;

  // After P2P is established, signaling must not be able to kill an active
  // transfer. Keep the WebRTC transport alive; only renegotiation (ICE
  // restart) waits until signaling returns.
  if (anyLinkOpen()) {
    setStatus('The server is out of reach; the devices stay connected');
    scheduleSignalingReconnect();
    return;
  }

  // Still waiting for the other device: bring the room back so the invite
  // that was already shared keeps working.
  if (canRecoverWaitingRoom()) {
    setStatus('Lost the connection to the server. Reconnecting…');
    renderStateStrip();
    scheduleSignalingReconnect();
    return;
  }

  // The peer link is being restored. A network change usually takes this
  // socket down as well, a little later; restoring the link needs it back, whichever
  // device this is. LINK_RECOVERY_MS bounds the wait.
  if (anyLinkRecovering() && page.activeRoomId) {
    setStatus('Lost the connection to the server. Reconnecting…');
    renderStateStrip();
    scheduleSignalingReconnect();
    return;
  }

  cleanup();
  showNotice({
    tone: 'warn',
    title: 'Lost the connection to the server',
    text: 'The connection dropped before the two devices were linked, so the room is gone. Check your internet connection, then create or join a room again.',
  });
}

const SIGNALING_RECONNECT_ATTEMPT_MS = 15_000;
const SIGNALING_RETRY_AFTER_MAX_MS = 60_000;

async function attemptSignalingReconnect() {
  if (!sessionWantsSignaling()) return false;
  if (page.ws && page.ws.readyState === WebSocket.OPEN) return true;
  if (page.signalingReconnectInFlight) return false;

  page.signalingReconnectInFlight = true;

  try {
    const epoch = page.sessionEpoch;
    const roomId = page.activeRoomId;
    const roomJoinKey = sanitizeRoomJoinKey(
      page.activeRoomJoinKey || (roomJoinKeyInput ? roomJoinKeyInput.value : '')
    );
    if (!roomJoinKey) {
      addActivity('warn', 'Cannot go back into the room: its join key is missing');
      return false;
    }
    const initiator = !!page.isInitiator;
    // The host comes back as the owner with its key; a guest names its session.
    const rejoin = initiator && page.hostKey
      ? { type: 'join-room', roomId, roomJoinKey, hostKey: page.hostKey }
      : { type: 'join-room', roomId, roomJoinKey, sid: page.localSessionToken };

    // The session this attempt belongs to can end, or be replaced by a new room, while
    // the socket is still connecting. Then it must not be adopted.
    const stale = () => epoch !== page.sessionEpoch || page.activeRoomId !== roomId || !sessionWantsSignaling();

    const socket = new WebSocket(SIGNALING_URL);
    let settled = false;
    let triedCreate = false;

    const ok = await new Promise((resolve) => {
      // Every attempt ends: adopted, refused, closed, or out of time. An attempt that
      // could stay open forever would block all later ones.
      let finished = false;
      const finish = (result) => {
        if (finished) return;
        finished = true;
        clearTimeout(attemptTimer);
        if (!result) {
          try { socket.close(); } catch {}
        }
        resolve(result);
      };
      const attemptTimer = setTimeout(() => {
        if (settled) return;
        addActivity('warn', 'The server did not answer in time');
        finish(false);
      }, SIGNALING_RECONNECT_ATTEMPT_MS);

      socket.onopen = () => {
        if (stale()) {
          finish(false);
          return;
        }

        try {
          socket.send(JSON.stringify(rejoin));
        } catch {
          finish(false);
        }
      };

      socket.onmessage = async (e) => {
        // Before this socket is adopted it only matters while its session is still
        // the current one; afterwards only while it is the live socket.
        if (settled) {
          if (page.ws !== socket) return;
        } else if (stale()) {
          finish(false);
          return;
        }

        let msg = null;
        try {
          msg = JSON.parse(e.data);
        } catch {
          return;
        }
        if (msg && answerServerPing(socket, msg)) return;

        if (!msg || typeof msg.type !== 'string') return;

        if (!settled && (msg.type === 'room-joined' || msg.type === 'room-created')) {
          settled = true;
          if (typeof msg.roomJoinKey === 'string') {
            page.activeRoomJoinKey = sanitizeRoomJoinKey(msg.roomJoinKey) || roomJoinKey;
            if (roomJoinKeyInput && page.activeRoomJoinKey) roomJoinKeyInput.value = page.activeRoomJoinKey;
            updateJoinLink();
          }
          applyRoomAuthorityFromMessage(msg);
          page.ws = socket;
          if (E2E_STATE) {
            E2E_STATE.signalingConnected = true;
            E2E_STATE.signalingReconnects = (E2E_STATE.signalingReconnects || 0) + 1;
          }

          // Re-announce readiness state after reconnect so the peer UI remains correct.
          try {
            sendLocalCapabilities();
            for (const l of page.links) sendReadySignal(l);
          } catch {}

          // A room made again holds two devices: ask for the seats it had.
          if (initiator && page.roomSeats > DEFAULT_ROOM_SEATS) requestSeats(page.roomSeats);
          for (const l of page.links) {
            // A connection lost while signaling was down is offered again now.
            if (initiator && l.linkRecoveryActive && !l.transportOpen) scheduleRecoveryOffer(l);
            // If the transport is unhealthy, try an ICE restart now that signaling is back.
            try {
              if (initiator && l.transport && l.transport.pc) {
                const state = l.transport.pc.iceConnectionState;
                if (state === 'failed' || state === 'disconnected') {
                  triggerIceRestart(l).catch(() => {});
                }
              }
            } catch {}
          }
          // A room made again has no room number: the code shown gets a new one.
          if (page.hostJoinCode) requestJoinCode();

          setStatus('In touch with the server again');
          finish(true);
          return;
        }

        if (msg.type === 'error') {
          const message = typeof msg.message === 'string' ? msg.message : SERVER_UNREACHABLE;

          if (settled) {
            setStatus(message);
            return;
          }

          const joinUnavailable = (
            message === 'Join unavailable'
            || message === 'Room not found'
            || message === 'Room full'
          );

          // During reconnect, join can fail if signaling restarted or if the room has
          // reached peer capacity. For initiators, attempt recreate once as a repair path.
          if (joinUnavailable && initiator && !triedCreate) {
            triedCreate = true;
            addActivity('conn', 'Could not rejoin the room; making it again');
            try {
              socket.send(JSON.stringify({ type: 'create-room', roomId, roomJoinKey, ...(page.hostKey ? { hostKey: page.hostKey } : null) }));
              return;
            } catch {}
          }

          if (!joinUnavailable && initiator && message === 'Room already exists') {
            // Race: if the peer recreated the room, try join.
            try {
              socket.send(JSON.stringify(rejoin));
              return;
            } catch {}
          }

          // Anything else ends this attempt. The server may say how long to wait
          // (a rate limit, a full server); the next attempt respects that.
          const retryAfterMs = Number(msg.retryAfterMs);
          if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
            page.signalingReconnectNotBefore = Date.now() + Math.min(retryAfterMs, SIGNALING_RETRY_AFTER_MAX_MS);
          }
          addActivity('warn', `The server refused: ${message}`);
          finish(false);
          return;
        }

        if (settled) await handleRoomMessage(msg);
      };

      // An error is always followed by a close.
      socket.onclose = () => {
        if (page.ws === socket) {
          // This was the live socket: same handling as the first one.
          handleSignalingSocketClosed();
          return;
        }

        // If we never settled, this attempt failed.
        if (!settled) {
          finish(false);
        }
      };
    });

    return ok;
  } finally {
    page.signalingReconnectInFlight = false;
  }
}

// With a nameplate, the room is the one a join code names.
export function connectSignaling(roomId, initiator, roomJoinKey, nameplate = null) {
  return new Promise((resolve, reject) => {
    // One signaling socket at a time. A socket left over from an earlier attempt would
    // still enter the room when it opens, and take the seat the other device needs.
    if (page.ws) {
      const previous = page.ws;
      page.ws = null;
      try { previous.close(); } catch {}
    }

    const socket = new WebSocket(SIGNALING_URL);
    page.ws = socket;
    page.isInitiator = !!initiator;
    if (initiator) page.hostKey = generateRoomJoinKey();
    let settled = false;
    const normalizedRoomJoinKey = sanitizeRoomJoinKey(roomJoinKey);

    // This socket was replaced by a newer attempt, or the session was torn down while it
    // was still connecting. Settle the caller, and leave alone the state that now
    // belongs to whatever replaced it.
    const standDown = () => {
      if (settled) return;
      settled = true;
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try { socket.close(); } catch {}
      const err = new Error(SERVER_UNREACHABLE);
      err.superseded = true;
      reject(err);
    };

    // The room was never entered: drop this socket so the page returns to a
    // clean "not connected" state and the person can simply try again.
    // (Leaving it open used to strand the UI as "connected" with every
    // start/join control disabled.)
    const failBeforeRoom = (message) => {
      if (settled) return;
      settled = true;
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try { socket.close(); } catch {}
      if (page.ws === socket) page.ws = null;
      page.isInitiator = false;
      if (E2E_STATE) E2E_STATE.signalingConnected = false;
      reject(new Error(message));
    };

    socket.onopen = () => {
      if (page.ws !== socket) {
        standDown();
        return;
      }
      try {
        // A guest names its session, so that the host knows it again after a drop.
        socket.send(JSON.stringify(nameplate ? { type: 'join-code', nameplate, sid: page.localSessionToken } : {
          type: initiator ? 'create-room' : 'join-room',
          roomId,
          roomJoinKey: normalizedRoomJoinKey,
          ...(initiator ? { hostKey: page.hostKey } : { sid: page.localSessionToken }),
        }));
      } catch {
        failBeforeRoom(SERVER_UNREACHABLE);
      }
    };

    socket.onmessage = async (e) => {
      if (page.ws !== socket) {
        standDown();
        return;
      }

      let msg = null;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;
      if (answerServerPing(socket, msg)) return;

      if (!settled && (msg.type === 'room-created' || msg.type === 'room-joined')) {
        const enteredRoomId = nameplate ? msg.roomId : roomId;
        if (typeof enteredRoomId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}$/.test(enteredRoomId)) {
          failBeforeRoom(SERVER_UNREACHABLE);
          return;
        }
        settled = true;
        page.activeRoomId = enteredRoomId;
        if (nameplate && roomIdInput) roomIdInput.value = enteredRoomId;
        page.activeRoomJoinKey = sanitizeRoomJoinKey(msg.roomJoinKey) || normalizedRoomJoinKey;
        if (roomJoinKeyInput && page.activeRoomJoinKey) roomJoinKeyInput.value = page.activeRoomJoinKey;
        applyRoomAuthorityFromMessage(msg);
        updateJoinLink();
        page.signalingReconnectAttempts = 0;
        if (E2E_STATE) E2E_STATE.signalingConnected = true;
        sendLocalCapabilities();
        resolve();
        return;
      }

      if (msg.type === 'error') {
        const message = typeof msg.message === 'string' && msg.message ? msg.message : SERVER_UNREACHABLE;
        if (!settled) {
          failBeforeRoom(message);
          return;
        }
        // Already connected. Keep transport alive; surface message.
        setStatus(message);
        return;
      }

      if (settled) await handleRoomMessage(msg);
    };

    socket.onerror = () => {
      if (page.ws !== socket) {
        standDown();
        return;
      }
      if (!settled) failBeforeRoom(SERVER_UNREACHABLE);
    };

    socket.onclose = () => {
      if (page.ws !== socket) {
        standDown();
        return;
      }

      if (!settled) {
        failBeforeRoom(SERVER_UNREACHABLE);
        return;
      }

      handleSignalingSocketClosed();
    };
  });
}

// `to`: the guest a signal is for, on the device that made the room. Without it
// a guest's goes to the host, and the host's to every guest.
export function sendSignal(payload, to = null) {
  // Without the server, descriptions go by QR code, whole, and what the devices
  // tell each other goes over their connection.
  if (page.offline) {
    if (payload && payload.app) sendAppFrame(page.link, payload.app);
    return;
  }
  if (page.ws && page.ws.readyState === WebSocket.OPEN) {
    page.ws.send(JSON.stringify(to ? { type: 'signal', to, payload } : { type: 'signal', payload }));
  }
}

export function sendApp(type, payload, to = null) {
  sendSignal({ app: { type, payload } }, to);
}

// Asks the rooms for a relay session with the device `to` (client/relay.js).
export function requestRelaySession(to) {
  if (page.offline || !page.ws || page.ws.readyState !== WebSocket.OPEN || !to) return false;
  page.ws.send(JSON.stringify({ type: 'relay', to }));
  return true;
}

export const CONNECT_FAILED_TEXT = 'The two browsers could not find a direct route to each other. A strict firewall, a VPN or a mobile carrier is usually what blocks it. Try a different network on one of the devices, or turn the VPN off.';
export const RELAY_LIMIT_TEXT = 'The two browsers could not find a direct route to each other, and Atonashi’s relay has carried all it can for today. It is back at midnight UTC. Until then, try a different network on one of the devices, or turn the VPN off.';

export function handlePeerProtocolError(reason, l) {
  const hadLiveTransfers = hasLiveTransfers();
  addActivity('warn', `Closing the connection: the other device sent something unreadable (${reason})`);
  if (E2E_STATE) E2E_STATE.protocolErrorCount = (E2E_STATE.protocolErrorCount || 0) + 1;
  if (!endLink(l, {
    tone: 'error',
    title: `The connection to ${deviceLabel(l)} was closed`,
    text: 'It sent data this version of Atonashi does not understand. Reload the page there and connect it again. The other devices are still connected.',
  })) return;
  showNotice({
    tone: 'error',
    title: 'The connection was closed',
    text: hadLiveTransfers
      ? 'The other device sent data this version of Atonashi does not understand, so the connection was closed and the running transfer was stopped. Reload the page on both devices and connect again.'
      : 'The other device sent data this version of Atonashi does not understand. Reload the page on both devices and connect again.',
  });
}
