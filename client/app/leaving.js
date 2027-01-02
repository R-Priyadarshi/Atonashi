/**
 * Leaves the session: says goodbye, and lets go of everything it had.
 */

import { wordsFor } from '../button-answer.js';
import { createFileId } from '../resume.js';
import { DEFAULT_ROOM_SEATS, page } from './state.js';
import { E2E_STATE } from './test-state.js';
import {
  roomJoinKeyInput, createRoomBtn, joinRoomBtn, disconnectBtn, invitePackageInput, fileInput,
  sendWeightInput, sendWeightValue, transfersEl, passphraseInput, sharePassphraseBtn,
  includePassphraseLinkInput, includeIceLinkInput, iceServersJsonInput, togglePassphraseBtn,
} from './elements.js';
import { addActivity, setStatus } from './activity.js';
import { releasePauseWaiters, renderPauseControl, resetOverallProgress } from './progress.js';
import { renderIceState } from './servers.js';
import { getLocalCryptoMode } from './passphrase.js';
import { updateJoinLink, resetInvitePackageState, resetQrPairingUi } from './invite.js';
import { resetRoomAuthority } from './room-owner.js';
import { clearNotice } from './guide.js';
import { updateSendButton, renderPeerState } from './dashboard.js';
import { awaited, setAwaited } from './into-view.js';
import { syncReceiveDestinationUI, releaseHeldDownloads } from './receiving.js';
import { endZipWork } from './zip-batch.js';
import { clearOutboundPickerValues, setPendingOutboundEntries } from './chosen-files.js';
import { renderDevices } from './devices.js';
import { circleHost, circleGuest } from './everyone.js';
import { renderJoinCode } from './join-codes.js';
import { clearSignalingReconnect, sendApp } from './server-line.js';
import { dropSeenOnce } from './seen-once.js';
import { stopScreen } from './screen.js';
import { hangUp } from './call.js';
import { hideCallOver } from './call-break.js';
import { endOfflinePairing } from './offline.js';
import { board } from './write-and-draw.js';
import { quickExiting } from './quick-exit.js';
import { sendLeaving } from '../link/ready.js';
import { letGoodbyeLeave } from '../link/app-frames.js';
import { destroy } from '../link/link.js';
import { createPeerLink } from '../link/state.js';

export function cleanup() {
  addActivity('conn', 'Everything of this session is cleared');
  page.sessionEpoch += 1;
  endOfflinePairing();
  page.localReady = false;
  page.isInitiator = false;
  page.activeRoomId = null;
  page.activeRoomJoinKey = null;
  resetRoomAuthority();
  clearSignalingReconnect();
  if (E2E_STATE) {
    E2E_STATE.signalingConnected = false;
    E2E_STATE.transportOpen = false;
    E2E_STATE.peerReady = false;
    E2E_STATE.capabilitiesCompatible = false;
    E2E_STATE.peerProtocolVersion = null;
    E2E_STATE.iceConnectionState = null;
    E2E_STATE.restartInFlight = false;
  }
  page.receiveDirHandle = null;
  page.receiveSinkMode = 'discard';
  page.hostJoinCode = null;
  page.typedJoinCode = null;
  page.hostLinkKey = null;
  page.inviteLinkKey = null;
  renderJoinCode();
  page.securityPromptShown = false;
  page.sessionFinishedTransfers = 0;
  page.liveTransferCount = 0;
  // What came in whole is handed over before the memory is given back; after a
  // quick exit, nothing is.
  endZipWork({ drop: quickExiting });
  releaseHeldDownloads();
  dropSeenOnce();
  // The screen stops being taken, and any screen watched here closes.
  stopScreen();
  circleHost.reset();
  circleGuest.reset();
  page.circleRow = null;
  for (const l of page.links) destroy(l);
  page.link = createPeerLink();
  page.links = [page.link];
  // Whoever is looking at the shared page may still save it.
  board.keep(page.links);
  if (!page.boardView?.visible || board.board.empty) board.close();
  page.roomSeats = DEFAULT_ROOM_SEATS;
  page.hostKey = null;
  renderDevices();
  // The next session is not linkable to this one by its marker.
  page.localSessionToken = createFileId();
  resetOverallProgress();
  // A pause belongs to the session; the speed limit stays with the page.
  page.transfersPaused = false;
  releasePauseWaiters();
  renderPauseControl();

  if (page.ws) {
    // Its handlers see that it is no longer the live socket and stand down; an attempt
    // that was still connecting is settled that way instead of being left hanging.
    const socket = page.ws;
    page.ws = null;
    try { socket.close(); } catch {}
  }

  createRoomBtn.disabled = false;
  joinRoomBtn.disabled = false;
  disconnectBtn.disabled = true;

  // Files chosen for this session are not carried into the next one: whoever connects
  // next may be somebody else.
  setPendingOutboundEntries([], 'none');
  clearOutboundPickerValues();
  fileInput.value = '';
  if (sendWeightInput) sendWeightInput.value = '1';
  if (sendWeightValue) sendWeightValue.textContent = '1';
  if (transfersEl) {
    for (const el of [...awaited.keys()]) if (transfersEl.contains(el)) setAwaited(el);
    transfersEl.textContent = '';
  }
  updateSendButton();
  syncReceiveDestinationUI();
  if (passphraseInput) {
    passphraseInput.value = '';
    passphraseInput.classList.add('is-covered');
  }
  if (togglePassphraseBtn) {
    wordsFor(togglePassphraseBtn, false, 'Hide', 'Show');
    togglePassphraseBtn.setAttribute('aria-pressed', 'false');
  }
  if (roomJoinKeyInput) roomJoinKeyInput.value = '';
  if (invitePackageInput) invitePackageInput.value = '';
  resetInvitePackageState();
  resetQrPairingUi();
  if (sharePassphraseBtn) sharePassphraseBtn.disabled = true;
  if (includePassphraseLinkInput) includePassphraseLinkInput.checked = false;
  if (includeIceLinkInput) includeIceLinkInput.checked = false;
  page.iceServersOverride = null;
  page.iceServersInvalid = false;
  if (iceServersJsonInput) iceServersJsonInput.value = '';
  renderIceState();
  renderPeerState();
  setStatus('');
  if (E2E_STATE) E2E_STATE.lastInboundOutcome = '';
  if (E2E_STATE) E2E_STATE.invitePackageParseState = '';

  // Nothing of the last room stays in the link.
  updateJoinLink();
}

// Tell the other device this is a goodbye, so it does not wait for this one to come back.
// Best effort: the socket is closed right after.
export function announceLeaving() {
  if (page.offline) {
    sendLeaving(page.link);
    return;
  }
  for (const l of page.links) if (l.side) sendLeaving(l);
  try {
    if (page.activeRoomId && page.ws && page.ws.readyState === WebSocket.OPEN) {
      sendApp('ready', { value: false, cryptoMode: getLocalCryptoMode(), leaving: true });
    }
  } catch {}
}

// Without the server, and between guests, the goodbye travels on the connection about to be closed.
export async function goodbyesLeft() {
  await Promise.all(page.links.filter((l) => page.offline || l.side).map((l) => letGoodbyeLeave(l)));
}

export function startLeaving() {
  disconnectBtn.onclick = async () => {
    clearNotice();
    // The other device hears that the call was ended, and not that a connection was lost.
    hangUp();
    hideCallOver();
    announceLeaving();
    await goodbyesLeft();
    cleanup();
  };
}
