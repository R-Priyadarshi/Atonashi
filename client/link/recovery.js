/**
 * What happens when a connection breaks: it is looked for again, for a while, and what was under
 * way is kept.
 */

import { RELAY_CLOSE_LIMIT } from '../relay.js';
import { encodeAliveFrame } from '../receiver.js';
import { peerSupportsFeature, FEATURE_ALIVE } from '../capabilities.js';
import { LINK_RECOVERY_MS } from '../resume.js';
import { page } from '../app/state.js';
import { E2E_STATE } from '../app/test-state.js';
import { addActivity, setStatus } from '../app/activity.js';
import { scheduleOverallRender, hasLiveTransfers } from '../app/progress.js';
import { showNotice } from '../app/guide.js';
import { updateSendButton } from '../app/dashboard.js';
import { deviceLabel, endLink } from '../app/devices.js';
import { SIDE_TRY_MOST_MS } from '../app/everyone.js';
import {
  scheduleSignalingReconnect, CONNECT_FAILED_TEXT, RELAY_LIMIT_TEXT,
} from '../app/server-line.js';
import { screenLinkGone } from '../app/screen.js';
import { callWaits } from '../app/call.js';
import { callLinkGone } from '../app/call-break.js';
import { offlineAttemptFailed, restartOfflinePairing } from '../app/offline.js';
import { board } from '../app/write-and-draw.js';
import { leads, hasUnconfirmedOutbound } from './ready.js';
import { stopRouteProbe } from './route.js';
import { showSecurityCode } from './keys.js';
import { resetPeerLink, startConnection } from './connecting.js';
import { interruptTransfersAwaitingReceipt } from './resuming.js';
import { interruptOutboundOffers, interruptInboundOffers } from './offering.js';

// With a device that takes the beat, one that vanishes is noticed in seconds
// (transport.js startLiveness).
export function startLinkLiveness(link) {
  if (!link.transport || !link.transportOpen || !link.capabilitiesCompatible) return;
  if (!peerSupportsFeature(link.peerCapabilities, FEATURE_ALIVE)) return;
  link.transport.startLiveness(encodeAliveFrame());
  if (E2E_STATE) E2E_STATE.liveness = true;
}

// What goes live over the connection hears that it ended, or that the device is gone `forGood`.
export function linkGone(link, forGood = false) {
  screenLinkGone(link);
  callLinkGone(link, forGood);
  board.linkGone(link);
}

/**
 * The WebRTC transport closed or errored. Say what happened instead of
 * silently dropping the person back at the start.
 */
export function handleTransportEnded(link) {
  linkGone(link);
  if (link.transport && link.transport.wentSilent) {
    addActivity('conn', `Nothing heard from the other device for ${Math.round(link.transport.silentMs / 1000)} seconds`);
    if (E2E_STATE) E2E_STATE.silentDrops = (E2E_STATE.silentDrops || 0) + 1;
  }
  if (link.transport && link.transport.relay && link.transport.channel && link.transport.channel.closeCode === RELAY_CLOSE_LIMIT) {
    link.relayLimitReached = true;
    addActivity('warn', 'Atonashi’s relay has carried all it can today');
  }
  const failedText = link.relayLimitReached ? RELAY_LIMIT_TEXT : CONNECT_FAILED_TEXT;
  const wasOpen = link.transportOpen;
  const hadLiveTransfers = hasLiveTransfers();
  const hadOwnTransfers = link.ownLiveTransfers > 0 || hasUnconfirmedOutbound(link);

  // Without the server, an attempt that did not connect, a first one or one replacing a
  // lost connection, is tried again by swapping codes.
  if (!wasOpen && page.offline && page.activeRoomId) {
    resetPeerLink(link);
    offlineAttemptFailed();
    return;
  }

  // A working connection dropped, or an attempt to replace one did not work out: keep the
  // room and connect again, so interrupted transfers can continue. Not when the
  // other device has said it is leaving. Two guests try for as long as both are in the room.
  if ((wasOpen || link.linkRecoveryActive || link.side) && page.activeRoomId && !link.peerLeftDeliberately) {
    beginLinkRecovery(link, { wasOpen, hadLiveTransfers });
    return;
  }

  if (!wasOpen && page.isInitiator && page.activeRoomId && page.ws && page.ws.readyState === WebSocket.OPEN) {
    resetPeerLink(link);
    setStatus('Could not connect to the other device. The room is still open.');
    showNotice({
      tone: 'warn',
      title: 'Could not connect to the other device',
      text: `${failedText} The room is still open, so they can try the same invite again.`,
    });
    return;
  }

  // Of a guest that left, the list says enough, unless something was moving.
  if (!endLink(link, link.side && !hadOwnTransfers ? null : wasOpen ? {
    tone: hadOwnTransfers ? 'error' : 'info',
    title: link.peerLeftDeliberately ? `${deviceLabel(link)} left` : `${deviceLabel(link)} disconnected`,
    text: hadOwnTransfers
      ? 'What was moving between it and this device was stopped. The other devices are still connected.'
      : 'The other devices are still connected.',
  } : {
    tone: 'warn',
    title: `Could not connect to ${deviceLabel(link, 'the new device')}`,
    text: failedText,
  })) return;

  if (wasOpen) {
    showNotice({
      tone: hadLiveTransfers ? 'error' : 'info',
      title: 'The connection to the other device ended',
      text: hadLiveTransfers
        ? 'A transfer was still running and was stopped. Nothing is kept, so reconnect and send that file again from the start.'
        : 'They left, closed the tab, or the network dropped. Start or join a room to connect again.',
    });
  } else {
    showNotice({
      tone: 'warn',
      title: 'Could not connect to the other device',
      text: failedText,
    });
  }
}

/**
 * The peer link is gone but the room is not. Running transfers become
 * interrupted ones (kept in memory), the link is reset, and the device that made the
 * room offers a new connection. Whoever comes back has to pass the same checks as before
 * anything continues. If no connection is back within LINK_RECOVERY_MS, the session ends
 * the way it always did.
 */
export function beginLinkRecovery(link, { wasOpen = false } = {}) {
  // Senders still running were cut off by the link, not stopped by anybody.
  for (const s of link.activeSenders) {
    try { s.linkLost = true; } catch {}
  }
  interruptTransfersAwaitingReceipt(link);
  interruptOutboundOffers(link);
  interruptInboundOffers(link);

  resetPeerLink(link);
  link.transportOpen = false;
  stopRouteProbe(link);
  showSecurityCode(link, null);
  if (E2E_STATE) {
    E2E_STATE.transportOpen = false;
    if (wasOpen) E2E_STATE.linkRecoveries = (E2E_STATE.linkRecoveries || 0) + 1;
  }

  if (!link.linkRecoveryActive && (wasOpen || !link.side)) {
    link.linkRecoveryActive = true;
    if (E2E_STATE) E2E_STATE.linkRecoveryActive = true;
    // The device that opened the room says when another guest is gone for good (circle.js).
    if (!link.side) link.linkRecoveryTimer = setTimeout(() => giveUpLinkRecovery(link), LINK_RECOVERY_MS);
    addActivity('conn', 'Connection to the other device lost; reconnecting in the same room');
    // Who waits for it in a call, or watched a room through it, has been told more than this (roomLost).
    if (page.offline || !(page.roomWatched === link || (callWaits() && page.call.lost.has(link)))) showNotice(page.offline ? {
      tone: 'warn',
      title: 'Connection lost. Swap codes again',
      text: 'Transfers that were running continue from where they stopped once the two devices are connected again.',
    } : {
      tone: 'warn',
      title: 'Connection lost. Reconnecting…',
      text: 'The room is still open. Transfers that were running continue from where they stopped once the other device is back.',
    });
  }
  setStatus('Reconnecting to the other device…');

  if (page.offline) restartOfflinePairing();
  else if (leads(link)) scheduleRecoveryOffer(link, link.side ? Math.min(750 * 2 ** link.sideTries++, SIDE_TRY_MOST_MS) : 750);
  else if (!link.side && (!page.ws || page.ws.readyState !== WebSocket.OPEN)) scheduleSignalingReconnect();
  updateSendButton();
  scheduleOverallRender({ now: true });
}

export function endLinkRecovery(link, { quiet = false } = {}) {
  if (link.recoveryOfferTimer) {
    clearTimeout(link.recoveryOfferTimer);
    link.recoveryOfferTimer = null;
  }
  if (link.linkRecoveryTimer) {
    clearTimeout(link.linkRecoveryTimer);
    link.linkRecoveryTimer = null;
  }
  if (!link.linkRecoveryActive) return;
  link.linkRecoveryActive = false;
  if (E2E_STATE) E2E_STATE.linkRecoveryActive = false;
  if (!quiet) addActivity('conn', 'Reconnected to the other device');
  scheduleOverallRender({ now: true });
}

export function giveUpLinkRecovery(link, { peerLeft = false } = {}) {
  link.linkRecoveryTimer = null;
  if (!link.linkRecoveryActive) return;
  endLinkRecovery(link, { quiet: true });
  if (link.transportOpen) return;
  const hadInterrupted = link.outboundResumables.size > 0 || link.inboundPartials.size > 0;
  if (!endLink(link, {
    tone: peerLeft ? 'info' : 'error',
    title: peerLeft ? `${deviceLabel(link)} left` : `${deviceLabel(link)} did not come back`,
    text: hadInterrupted
      ? 'Its interrupted transfers were stopped and nothing partial was kept. The other devices are still connected.'
      : 'The other devices are still connected.',
  })) return;
  let text = 'They left, closed the tab, or the network dropped. Start or join a room to connect again.';
  if (peerLeft) {
    text = hadInterrupted
      ? 'They left the room, so the interrupted transfers were stopped and nothing partial was kept.'
      : 'They left the room. Start or join a room to connect again.';
  } else if (hadInterrupted) {
    text = 'It could not be restored within two minutes, so the interrupted transfers were stopped and nothing partial was kept. Start or join a room to connect again.';
  }
  showNotice({
    tone: peerLeft ? 'info' : 'error',
    title: 'The connection to the other device ended',
    text,
  });
}

// The device that made the room offers the replacement connection, and of two guests the one
// that leads offers the first one too, once the other can be told something (sideIsHere).
export function scheduleRecoveryOffer(link, wait = 750) {
  if (!leads(link) || link.recoveryOfferTimer) return;
  link.recoveryOfferTimer = setTimeout(async () => {
    link.recoveryOfferTimer = null;
    if (!leads(link) || link.transportOpen || !(link.side ? link.side.here : link.linkRecoveryActive)) return;
    if (!link.side && (!page.ws || page.ws.readyState !== WebSocket.OPEN)) {
      // Offered again once signaling is back (attemptSignalingReconnect).
      scheduleSignalingReconnect();
      return;
    }
    // An attempt nobody answered is replaced, not stacked.
    if (link.transport) resetPeerLink(link);
    try {
      await startConnection(link);
    } catch {
      addActivity('warn', 'Could not create the connection offer');
      if (link.transport && !link.transportOpen) handleTransportEnded(link);
    }
  }, wait);
}
