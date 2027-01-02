/**
 * Draws the whole dashboard anew after each change, and decides what the Send button says.
 */

import { wordsFor } from '../button-answer.js';
import { englishText } from '../i18n.js';
import { NOT_COMPARED } from '../capabilities.js';
import { HAS_WEBRTC, IS_E2E, FORCE_NO_FOLDER_UPLOAD, hasTurnIceServer } from './address.js';
import { downloadBudget, page } from './state.js';
import { E2E_STATE } from './test-state.js';
import {
  createRoomBtn, joinRoomBtn, launchpadHostBtn, launchpadJoinBtn, copyInvitePackageBtn,
  applyInvitePackageBtn, applyJoinInvitePackageBtn, showInviteQrBtn, scanQrImageBtn,
  startQrCameraBtn, stopQrCameraBtn, pickReceiveFolderBtn, readyDiscardBtn, folderInput,
  pickSendFolderBtn, sendFileBtn, passphraseInput, includePassphraseLinkInput, guideTitleEl,
  guideDetailEl, guideWaysEl, inviteCardEl, joinCodeBoxEl, joinWithCodeBtn, readyDownloadBtn,
  withdrawSeatBtn,
} from './elements.js';
import { formatBytes } from './format.js';
import { setStatus } from './activity.js';
import { syncTransferWakeLock, hasLiveTransfers } from './progress.js';
import { getIceServers } from './servers.js';
import { getLocalPassphrase } from './passphrase.js';
import { buildInvitePackageText } from './invite.js';
import { renderSecurityCode } from './check.js';
import { diagnosedLinks } from './connection-details.js';
import { renderRoomHint, renderRoomAuthority } from './room-owner.js';
import { renderShellView } from './views.js';
import { getGuide, setStepState, setChip } from './guide.js';
import { settle, codesSwapped, renderThread } from './devices-line.js';
import { showBeginning } from './into-view.js';
import { getReceiveDestinationState, syncReceiveDestinationUI } from './receiving.js';
import { renderSendDropzone } from './chosen-files.js';
import {
  multiDevice, seatFree, anyLinkOpen, anyLinkRecovering, deviceLabel, sendTargets, getPageSendGate,
  renderDevices,
} from './devices.js';
import { followCircle } from './everyone.js';
import { heldWanted, heldGateOptions, renderHeldChoice } from './seen-once.js';
import { renderScreenButton, renderRecordingButton } from './screen.js';
import { renderTalkButton } from './call.js';
import { serverUnreachable, renderOffline } from './offline.js';
import { followBoardLinks } from './write-and-draw.js';
import { renderMessageComposer } from './messages.js';
import { getSecurityState, isSessionVerified } from '../link/ready.js';
import { pqActive, pqAgreed } from '../link/keys.js';
import { maybeResumeInterrupted } from '../link/resuming.js';
import { peerAcceptsFiles } from '../link/offering.js';

const productSignalLabelEl = document.getElementById('product-signal-label');
const productSignalMetaEl = document.getElementById('product-signal-meta');

const transferSection = document.getElementById('transfer-controls');
const peerStateEl = document.getElementById('peer-state');
const sendGateReasonEl = document.getElementById('send-gate-reason');
const cryptoStateEl = document.getElementById('crypto-state');
const stateSignalingEl = document.getElementById('state-signaling');
const stateP2PEl = document.getElementById('state-p2p');
const stateReadyEl = document.getElementById('state-ready');
const stateCryptoEl = document.getElementById('state-crypto');
const preflightSummaryEl = document.getElementById('preflight-summary');
const preflightSecureStateEl = document.getElementById('preflight-secure-state');
const preflightFolderStateEl = document.getElementById('preflight-folder-state');
const preflightWebrtcStateEl = document.getElementById('preflight-webrtc-state');
const preflightClipboardStateEl = document.getElementById('preflight-clipboard-state');
const preflightFixEl = document.getElementById('preflight-fix');

const connPillEl = document.getElementById('conn-pill');
const stepRoomEl = document.getElementById('step-room');
const stepConnectEl = document.getElementById('step-connect');
const stepVerifyEl = document.getElementById('step-verify');
const stepTransferEl = document.getElementById('step-transfer');
const connectStageEl = document.getElementById('room-controls');
const sealedCardEl = document.getElementById('sealed-card');
const lightCardEl = document.getElementById('light-card');
const cardPairEl = document.getElementById('card-pair');
const advancedPanelEl = document.getElementById('advanced-panel');
const inviteChipEl = document.getElementById('invite-chip');
const invitePassphraseNoteEl = document.getElementById('invite-passphrase-note');
const securityCardEl = document.getElementById('security-card');
const securityChipEl = document.getElementById('security-chip');
const securityCopyEl = document.getElementById('security-copy');
const securityPqEl = document.getElementById('security-pq');
const liveSoonEl = document.getElementById('live-soon');
const securityToggleEl = document.getElementById('security-toggle');
const footerRelayEl = document.getElementById('footer-relay');
const readyDownloadCopyEl = document.getElementById('ready-download-copy');
const receiveChipEl = document.getElementById('receive-chip');
const receiveCopyEl = document.getElementById('receive-copy');
const sendChipEl = document.getElementById('send-chip');
const inviteEyebrowEl = document.getElementById('invite-eyebrow');

function setSendGateReason(gate) {
  if (!sendGateReasonEl) return;
  const enabled = !!(gate && gate.enabled);
  const text = gate && gate.reason ? gate.reason : '';
  sendGateReasonEl.textContent = enabled ? 'Ready to send' : text;
  sendGateReasonEl.classList.toggle('notranslate', !enabled && !!gate?.named);
  sendGateReasonEl.classList.toggle('send-gate-reason-ok', enabled);
  // The warning colour is for something that blocks sending, not for an empty selection.
  sendGateReasonEl.classList.toggle('send-gate-reason-warn', !enabled && !(gate && gate.idle));
}

export function setStateChip(el, text, ok) {
  if (!el) return;
  el.textContent = text || '';
  el.classList.remove('state-chip-ok', 'state-chip-warn');
  el.classList.add(ok ? 'state-chip-ok' : 'state-chip-warn');
}

function setPreflightPill(el, ok) {
  if (!el) return;
  el.textContent = ok ? 'Yes' : 'No';
  el.classList.remove('preflight-pill-ok', 'preflight-pill-warn');
  el.classList.add(ok ? 'preflight-pill-ok' : 'preflight-pill-warn');
}

export function detectSenderFolderUploadCapable() {
  if (FORCE_NO_FOLDER_UPLOAD) return false;
  if (!folderInput) return false;
  return (
    'webkitdirectory' in folderInput
    || 'directory' in folderInput
    || 'mozdirectory' in folderInput
  );
}

export function getPreflightState() {
  const secureContext = !!window.isSecureContext;
  const hasDirectoryPicker = typeof window.showDirectoryPicker === 'function';
  const senderFolderUploadCapable = detectSenderFolderUploadCapable();
  const hasWebRTC = HAS_WEBRTC;
  const hasClipboard = !!(navigator.clipboard && typeof navigator.clipboard.writeText === 'function');
  const folderSaveCapable = secureContext && hasDirectoryPicker;

  let summary = '';
  let fix = '';

  if (!hasWebRTC && page.relayAvailable) {
    // Tor Browser, and any browser with WebRTC turned off.
    summary = 'Ready through Atonashi’s relay (WebRTC is off here)';
    fix = 'This browser has WebRTC turned off, as Tor Browser does: every connection goes through Atonashi’s relay, sealed end to end, and your address is never sent to the other device.';
  } else if (!hasWebRTC) {
    summary = 'Blocked: WebRTC unavailable';
    fix = 'This browser has WebRTC turned off, and no relay is available to connect through. Try again later, or use a browser with WebRTC on.';
  } else if (!folderSaveCapable) {
    summary = 'Ready (files arrive as downloads)';
    if (!secureContext) {
      fix = 'Saving into a folder needs a secure page (HTTPS). Use Download when finished.';
    } else {
      fix = 'This browser cannot save into a folder. Use Download when finished, or Chrome or Edge on a computer.';
    }
  } else if (!hasClipboard) {
    summary = 'Ready (copying may need your hand)';
    fix = 'This browser does not let a page copy for you. Select the text and copy it yourself.';
  } else {
    summary = 'Everything the app needs is here';
    fix = 'No action needed.';
  }

  return {
    secureContext,
    hasDirectoryPicker,
    senderFolderUploadCapable,
    folderSaveCapable,
    hasWebRTC,
    hasClipboard,
    summary,
    fix,
    overallOk: hasWebRTC || page.relayAvailable,
    folderSaveHint: folderSaveCapable
      ? ''
      : (!secureContext
        ? 'Saving into a folder needs a secure page (HTTPS)'
        : 'This browser cannot save into a folder'),
  };
}

export function renderPreflight() {
  const pf = getPreflightState();

  setPreflightPill(preflightSecureStateEl, pf.secureContext);
  setPreflightPill(preflightFolderStateEl, pf.folderSaveCapable);
  setPreflightPill(preflightWebrtcStateEl, pf.hasWebRTC);
  setPreflightPill(preflightClipboardStateEl, pf.hasClipboard);

  if (preflightSummaryEl) {
    preflightSummaryEl.textContent = pf.summary;
    preflightSummaryEl.classList.remove('preflight-summary-ok', 'preflight-summary-warn');
    preflightSummaryEl.classList.add(pf.overallOk ? 'preflight-summary-ok' : 'preflight-summary-warn');
  }
  if (preflightFixEl) preflightFixEl.textContent = pf.fix;

  if (pickReceiveFolderBtn) {
    pickReceiveFolderBtn.disabled = !pf.folderSaveCapable;
    pickReceiveFolderBtn.title = pf.folderSaveHint;
  }
  if (pickSendFolderBtn) {
    pickSendFolderBtn.disabled = !pf.senderFolderUploadCapable;
    pickSendFolderBtn.title = pf.senderFolderUploadCapable
      ? ''
      : 'This browser cannot choose a whole folder. Choose the files in it instead.';
  }

  if (E2E_STATE) {
    E2E_STATE.preflightFolderSaveCapable = pf.folderSaveCapable;
    E2E_STATE.preflightSenderFolderUploadCapable = pf.senderFolderUploadCapable;
    E2E_STATE.preflightWebRTC = pf.hasWebRTC;
    E2E_STATE.preflightSummary = pf.summary;
    E2E_STATE.preflightOverall = pf.overallOk;
  }
}

function renderTransferBay() {
  renderSendDropzone();
  if (pickSendFolderBtn) pickSendFolderBtn.hidden = !detectSenderFolderUploadCapable();
}

export function renderLaunchpad() {
  const signalingOpen = !!(page.ws && page.ws.readyState === WebSocket.OPEN);
  const signalingBusy = !!(page.ws && page.ws.readyState === WebSocket.CONNECTING);

  const inSession = !!(page.activeRoomId || page.link.transportOpen || signalingOpen || signalingBusy);
  if (launchpadHostBtn) launchpadHostBtn.disabled = inSession || !!createRoomBtn.disabled;
  if (launchpadJoinBtn) launchpadJoinBtn.disabled = inSession || !!joinRoomBtn.disabled;
  if (applyInvitePackageBtn) applyInvitePackageBtn.disabled = inSession;
  if (applyJoinInvitePackageBtn) applyJoinInvitePackageBtn.disabled = inSession || !!joinRoomBtn.disabled;
  if (joinWithCodeBtn) joinWithCodeBtn.disabled = inSession || !!joinRoomBtn.disabled;

  const inviteReady = !!buildInvitePackageText();
  if (copyInvitePackageBtn) copyInvitePackageBtn.disabled = !inviteReady;
  if (showInviteQrBtn) showInviteQrBtn.disabled = !inviteReady;
  if (scanQrImageBtn) scanQrImageBtn.disabled = inSession;
  const cameraScanSupported = !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
  if (startQrCameraBtn) {
    startQrCameraBtn.disabled = inSession || !cameraScanSupported || !!page.qrCameraStream;
    startQrCameraBtn.hidden = !!page.qrCameraStream;
  }
  if (stopQrCameraBtn) {
    stopQrCameraBtn.disabled = !page.qrCameraStream;
    stopQrCameraBtn.hidden = !page.qrCameraStream;
  }

  if (E2E_STATE) E2E_STATE.invitePackageReady = inviteReady;
}

/* ---------- The whole dashboard, drawn anew ---------- */

// A new step is a new page. Its cards take the place of the ones before, and whoever had
// pressed a button far down a phone's long page would stand in the middle of something else.
let stepShown = 'start';

export function renderExperience(gate) {
  const g = gate || getPageSendGate();
  const signalingOpen = !!(page.ws && page.ws.readyState === WebSocket.OPEN);
  const inRoom = !!page.activeRoomId;
  const security = getSecurityState(page.link);
  const verified = isSessionVerified(page.link, security);
  const guide = getGuide(g, security);

  // Guide
  if (guideTitleEl && englishText(guideTitleEl) !== guide.title) {
    guideTitleEl.textContent = guide.title;
    settle(guideTitleEl);
  }
  if (guideDetailEl && englishText(guideDetailEl) !== guide.detail) guideDetailEl.textContent = guide.detail;
  // What a relay is gets a sentence only where one can be used.
  if (footerRelayEl) footerRelayEl.hidden = !page.relayAvailable && !hasTurnIceServer(getIceServers());

  // Stepper
  const steps = [
    [stepRoomEl, inRoom],
    [stepConnectEl, inRoom && page.link.transportOpen],
    [stepVerifyEl, verified],
    [stepTransferEl, verified && page.sessionFinishedTransfers > 0 && !hasLiveTransfers()],
  ];
  let activeIndex = steps.findIndex(([, done]) => !done);
  if (activeIndex < 0) activeIndex = steps.length - 1;
  for (let i = 0; i < steps.length; i++) {
    setStepState(steps[i][0], { done: steps[i][1], active: i === activeIndex });
  }

  // Connection pill
  let pillState = 'offline';
  let pillLabel = 'Not connected';
  let pillMeta = 'Start a room or join one';
  if (inRoom && !page.link.transportOpen) {
    pillState = 'waiting';
    pillLabel = page.link.transport ? 'Connecting…' : (page.isInitiator ? 'Waiting for the other device' : 'Waiting for the host');
    pillMeta = signalingOpen ? 'Room is open' : 'Reconnecting to the server…';
    if (page.link.linkRecoveryActive) {
      pillLabel = 'Reconnecting…';
      pillMeta = signalingOpen ? 'The room is still open' : 'Reconnecting to the server…';
    }
  } else if (page.link.transportOpen && !verified) {
    pillState = security.key === 'needed' || security.key === 'mismatch' ? 'trouble' : 'checking';
    pillLabel = 'Connected';
    pillMeta = security.key === 'needed' ? 'Passphrase needed' : 'Checking security…';
  } else if (page.link.transportOpen) {
    pillState = security.key === 'verified' ? 'secure' : 'open';
    // Said only when it is known: a relayed session is not a direct one.
    pillLabel = page.link.connectionRoute === 'relay'
      ? (page.hideAddress || !HAS_WEBRTC ? 'Connected, your address hidden' : 'Connected through a relay')
      : (page.link.connectionRoute === 'direct' ? 'Connected directly' : 'Connected');
    pillMeta = security.key === 'verified'
      ? 'Encrypted with your passphrase'
      : (security.key === 'sealed' ? 'Encrypted, no passphrase set' : 'No passphrase set');
  }
  // With several devices, the pill speaks for all of them.
  const open = page.links.filter((l) => l.transportOpen);
  if (multiDevice() && page.links.length > 1 && open.length > 0) {
    const states = open.map((l) => getSecurityState(l));
    const allVerified = open.every((l, i) => isSessionVerified(l, states[i]));
    const allSecure = states.every((st) => st.key === 'verified');
    const allSealed = states.every((st) => st.key === 'verified' || st.key === 'sealed');
    pillState = !allVerified ? 'checking' : (allSecure ? 'secure' : 'open');
    pillLabel = open.length === 1 ? 'Connected to 1 device' : `Connected to ${open.length} devices`;
    pillMeta = !allVerified
      ? 'Checking security…'
      : (allSecure ? 'Encrypted with your passphrase' : (allSealed ? 'Encrypted, no passphrase set' : 'No passphrase set'));
  }
  // Without the server.
  if (page.offline && !page.link.transportOpen) {
    pillState = 'waiting';
    const connecting = codesSwapped();
    pillLabel = page.link.linkRecoveryActive ? 'Reconnecting…' : (connecting ? 'Connecting…' : 'Not connected');
    pillMeta = 'Without internet';
  } else if (page.offline && (pillState === 'secure' || pillState === 'open')) {
    pillLabel = 'Connected without internet';
  } else if (!inRoom && !page.offline && serverUnreachable()) {
    pillState = 'trouble';
    pillLabel = navigator.onLine === false ? 'No internet' : 'Server unreachable';
    pillMeta = 'Connect without internet below';
  }
  if (connPillEl) connPillEl.dataset.state = pillState;
  renderThread({ inRoom, checked: pillState === 'secure' || pillState === 'open' });
  if (productSignalLabelEl) productSignalLabelEl.textContent = pillLabel;
  if (productSignalMetaEl) productSignalMetaEl.textContent = pillMeta;

  // Which cards are on screen
  const transferring = anyLinkOpen() || (inRoom && anyLinkRecovering());
  const step = transferring ? 'transfer' : (page.offline ? page.offline.step : (inRoom ? 'room' : 'start'));
  // Whoever reads what stays, under Advanced, is left there.
  const turned = step !== stepShown && !(advancedPanelEl?.getBoundingClientRect().top < window.innerHeight / 2);
  stepShown = step;
  if (connectStageEl) {
    connectStageEl.hidden = inRoom || !!page.offline;
    // With no way to the server, connecting without it comes first.
    connectStageEl.dataset.noServer = String(!inRoom && serverUnreachable());
  }
  renderOffline();
  // A host with a device connected invites the next one into the seat it added.
  const inviting = page.isInitiator && anyLinkOpen() && multiDevice();
  if (inviteCardEl) {
    inviteCardEl.hidden = !(inRoom && page.isInitiator && (inviting
      ? seatFree()
      : (!page.link.transportOpen && !page.link.linkRecoveryActive)));
  }
  if (inviteEyebrowEl) inviteEyebrowEl.textContent = inviting ? 'Share this with the next device' : 'Share this with the other device';
  if (withdrawSeatBtn) withdrawSeatBtn.hidden = !inviting;
  // Once a device is connecting, the code has done its part.
  if (joinCodeBoxEl) joinCodeBoxEl.hidden = page.joinCodesUsable === false || (inviting ? !seatFree() : !!page.link.transport);
  if (securityCardEl) securityCardEl.hidden = !inRoom;
  if (transferSection) transferSection.hidden = !transferring;
  if (guideWaysEl) guideWaysEl.hidden = !transferSection || transferSection.hidden;
  if (liveSoonEl) liveSoonEl.hidden = !!transferSection && !transferSection.hidden;
  for (const card of [sealedCardEl, lightCardEl]) if (card) card.hidden = !!connectStageEl && connectStageEl.hidden;
  if (cardPairEl) cardPairEl.hidden = [sealedCardEl, lightCardEl, liveSoonEl].every((card) => !card || card.hidden);
  if (turned) showBeginning();

  if (inviteChipEl) {
    const label = inviting ? 'Waiting for the next device' : (page.link.transport ? 'Connecting…' : 'Waiting for them to join');
    if (inviteChipEl.lastChild && inviteChipEl.lastChild.nodeType === 3) inviteChipEl.lastChild.nodeValue = label;
  }
  if (invitePassphraseNoteEl) {
    const included = !!(includePassphraseLinkInput && includePassphraseLinkInput.checked);
    invitePassphraseNoteEl.textContent = included
      ? 'Anyone who gets this link can join and decrypt. Send it only through a channel you trust.'
      : 'Without it, the other device is asked for the passphrase below. Sending the link and the passphrase through two different apps is the safest option.';
  }

  // Encryption card. With several devices connected it speaks for all of them.
  const connected = page.links.filter((l) => l.transportOpen);
  const several = connected.length > 1;
  let checked = security.label;
  if (several && security.key === 'verified') {
    const same = connected.filter((l) => getSecurityState(l).key === 'verified').length;
    checked = same === connected.length ? 'Verified on every device' : `Verified on ${same} of ${connected.length} devices`;
  }
  setChip(securityChipEl, checked, security.tone);
  if (securityCardEl) {
    const attention = security.key === 'needed' || security.key === 'mismatch';
    if (attention) securityCardEl.dataset.attention = 'true';
    else delete securityCardEl.dataset.attention;

    // Bring the box to the person once, when it first becomes the blocker.
    if (security.key === 'needed' && !page.securityPromptShown) {
      page.securityPromptShown = true;
      try {
        if (passphraseInput && !IS_E2E) passphraseInput.focus({ preventScroll: false });
      } catch {}
    }
    if (security.key !== 'needed') page.securityPromptShown = false;

    // Verified: nothing is left to do in this card, so it folds to one line until the
    // person opens it. In every other state it is open.
    const foldable = security.key === 'verified';
    if (!foldable) page.securityExpanded = false;
    const folded = foldable && !page.securityExpanded;
    if (foldable) securityCardEl.dataset.compact = folded ? 'true' : 'open';
    else delete securityCardEl.dataset.compact;
    if (securityToggleEl) {
      securityToggleEl.hidden = !foldable;
      wordsFor(securityToggleEl, folded, 'Details', 'Hide');
      securityToggleEl.setAttribute('aria-expanded', String(!folded));
    }
  }
  if (securityCopyEl) {
    let copy = 'Files are encrypted on this device with this passphrase before they leave it. Both devices need the same one.';
    if (security.key === 'needed') copy = 'The other device encrypts with a passphrase. Enter the same one here to unlock the transfer.';
    else if (security.key === 'plain' || security.key === 'off') copy = 'No passphrase is set. Files still travel over WebRTC’s built-in encryption, but a passphrase adds protection that does not depend on the server.';
    else if (security.key === 'verified' && several) copy = 'Each device has to prove that it holds the same passphrase, and is sent nothing before that. Every file is encrypted with it before it leaves this device.';
    else if (security.key === 'verified') copy = 'Both devices proved they hold the same passphrase. Every file is encrypted with it before it leaves this device.';
    else if (security.key === 'sealed' && several) copy = 'No passphrase is set, yet every file is still encrypted on this device before it leaves, with keys agreed just now with each device. Compare the security codes to be sure nobody is in between, or add a passphrase.';
    else if (security.key === 'sealed') copy = 'No passphrase is set, yet every file is still encrypted on this device before it leaves, with keys the two devices agreed just now. Compare the security code to be sure nobody is in between, or add a passphrase.';
    if (englishText(securityCopyEl) !== copy) securityCopyEl.textContent = copy;
  }
  // Said only once every connected device has agreed the quantum-safe keys.
  if (securityPqEl) {
    securityPqEl.hidden = !(connected.length > 0 && connected.every((l) => pqAgreed(l)));
  }

  // Receive card
  const receiveState = getReceiveDestinationState();
  setChip(receiveChipEl, receiveState.ready ? 'Ready' : 'Not ready', receiveState.ready ? 'ok' : '');
  if (pickReceiveFolderBtn) pickReceiveFolderBtn.setAttribute('aria-pressed', String(receiveState.ready && receiveState.mode === 'saved'));
  if (readyDownloadBtn) readyDownloadBtn.setAttribute('aria-pressed', String(receiveState.ready && receiveState.mode === 'download'));
  if (readyDiscardBtn) readyDiscardBtn.setAttribute('aria-pressed', String(receiveState.ready && receiveState.mode === 'discard'));
  if (readyDownloadCopyEl) {
    const copy = `Works in every browser. Files are held in memory until complete, up to ${formatBytes(downloadBudget.limitBytes)} at a time.`;
    if (englishText(readyDownloadCopyEl) !== copy) readyDownloadCopyEl.textContent = copy;
  }
  if (receiveCopyEl) {
    const pf = getPreflightState();
    const when = page.askEachBatch
      ? 'Choose where files sent to this device go, now or when the other device offers them. You see each batch first and accept or decline it.'
      : 'Choose where files sent to this device go. Batches are then accepted without asking.';
    const copy = pf.folderSaveCapable
      ? when
      : `${when} This browser cannot write straight into a folder, so files are downloaded when they finish.`;
    if (englishText(receiveCopyEl) !== copy) receiveCopyEl.textContent = copy;
  }

  // Send card
  const staged = Array.isArray(page.pendingOutboundEntries) ? page.pendingOutboundEntries.length : 0;
  if (g && g.enabled) setChip(sendChipEl, 'Ready', 'ok');
  else if (verified && sendTargets().some((l) => l.transportOpen && peerAcceptsFiles(l))) setChip(sendChipEl, 'Choose files', '');
  else setChip(sendChipEl, 'Locked', 'wait');
  if (sendFileBtn) {
    let label = staged > 1 ? `Send ${staged} files` : (staged === 1 ? 'Send 1 file' : 'Send');
    // And to how many, when it is more than one.
    const targets = multiDevice() ? sendTargets().length : 0;
    if (targets > 1) label += ` to ${targets} devices`;
    if (englishText(sendFileBtn) !== label) sendFileBtn.textContent = label;
  }

  if (E2E_STATE) {
    E2E_STATE.guideTitle = guide.title;
    E2E_STATE.securityState = security.key;
  }
}

/* ---------- The line of states, and the Send button ---------- */

// What the connection to the server is doing, for Connection details and the statistics.
export function signalingState() {
  if (page.ws && page.ws.readyState === WebSocket.OPEN) return 'connected';
  // The two devices swapped codes, and no server is asked.
  if (page.offline) return 'not used';
  return page.activeRoomId ? 'reconnecting' : 'offline';
}

// What encrypts a connection, as its chip says it. With several devices, the least protected
// connection speaks for all of them.
const CRYPTO_CHIPS = {
  mismatch: [0, 'crypto: mismatch'],
  'peer-missing': [0, 'crypto: mismatch'],
  needed: [1, 'crypto: passphrase needed'],
  code: [2, 'crypto: verifying'],
  checking: [2, 'crypto: verifying'],
  off: [3, 'crypto: not connected'],
  plain: [4, 'crypto: plain'],
  set: [5, 'crypto: passphrase set'],
  sealed: [6, 'crypto: quantum-safe, verified'],
  verified: [6, 'crypto: verified'],
};

function cryptoChipOf(l) {
  const sec = getSecurityState(l);
  const [rank, text] = CRYPTO_CHIPS[sec.key] || CRYPTO_CHIPS.off;
  // The quantum-safe secret joins every key, the passphrase's too.
  const chip = sec.key === 'verified' && pqActive(l) ? 'crypto: passphrase + quantum-safe, verified' : text;
  return { rank, chip, ok: sec.tone === 'ok' };
}

export function renderStateStrip(gate) {
  const g = gate || getPageSendGate();
  const signaling = signalingState();
  setStateChip(stateSignalingEl, `signaling: ${signaling}`, signaling === 'connected' || (signaling === 'not used' && anyLinkOpen()));

  const shown = diagnosedLinks();
  const open = shown.filter((l) => l.transportOpen).length;
  const ready = shown.filter((l) => l.peerReady).length;
  if (shown.length > 1) {
    setStateChip(stateP2PEl, `p2p: ${open} of ${shown.length} connected`, open === shown.length);
    setStateChip(stateReadyEl, `peer: ${ready} of ${shown.length} ready`, ready === shown.length);
  } else {
    setStateChip(stateP2PEl, open ? 'p2p: connected' : 'p2p: down', open > 0);
    setStateChip(stateReadyEl, ready ? 'peer: ready' : 'peer: not ready', ready > 0);
  }
  const crypto = shown.map(cryptoChipOf).reduce((least, next) => (next.rank < least.rank ? next : least));
  setStateChip(stateCryptoEl, crypto.chip, crypto.ok);

  renderShellView();
  renderRoomAuthority();
  renderTransferBay();
  renderLaunchpad();
  renderRoomHint(g);
  renderPreflight();
  syncReceiveDestinationUI();
  renderExperience(g);
  syncTransferWakeLock();
}

// Why the last press of Send came to nothing, under the button until something else is chosen, or
// another way for it to go.
let sendRefused = null;
export function refuseSend(how, reason) {
  sendRefused = { entries: page.pendingOutboundEntries, how, reason };
  setStatus(reason, { named: true });
  updateSendButton();
}

export function updateSendButton() {
  // With several devices the page shows one that is connected, while there is one. A guest's shows
  // the device that made the room, whoever else it is connected to.
  if (page.isInitiator && multiDevice() && !page.link.transportOpen) {
    const open = page.links.find((l) => l.transportOpen);
    if (open) {
      page.link = open;
      renderSecurityCode(page.link.securityCode);
    }
  }
  renderHeldChoice();
  renderScreenButton();
  renderTalkButton();
  renderRecordingButton();
  followBoardLinks();
  followCircle();
  const how = heldWanted();
  const refused = sendRefused?.entries === page.pendingOutboundEntries && sendRefused.how === how;
  const gate = refused ? { enabled: false, reason: sendRefused.reason, named: true } : getPageSendGate(how ? heldGateOptions(how) : undefined);
  sendFileBtn.disabled = !gate.enabled;
  setSendGateReason(gate);
  renderMessageComposer();
  renderStateStrip(gate);
  renderDevices();
  for (const l of page.links) maybeResumeInterrupted(l);
}

// Connection details: a line for each device, its parts joined by " · " so that each reads in
// another language too. With several devices a line starts with the device's name, kept as
// it is, or with its number while its name is not known yet.
function setDeviceLines(el, lines) {
  if (!el) return;
  el.replaceChildren(...lines.map(({ name, number, text }) => {
    const line = document.createElement('span');
    line.className = 'device-line';
    if (name || number) {
      const label = document.createElement('span');
      label.translate = !name;
      label.textContent = name || `Device ${number}`;
      line.append(label, ': ');
    }
    line.append(text);
    return line;
  }));
}

function peerLine(l) {
  if (!l.transportOpen) return l.linkRecoveryActive ? 'Reconnecting…' : 'Not connected';
  const parts = [l.peerReady ? 'Peer ready' : 'Peer not ready'];
  if (!l.peerCapabilities) {
    parts.push(l.compatibilityReason !== NOT_COMPARED ? 'protocol: failed' : 'protocol: pending');
  } else {
    parts.push(l.capabilitiesCompatible ? `protocol: v${l.peerCapabilities.protocolVersion}, compatible` : 'protocol: mismatch');
  }
  if (l.connectionRoute === 'direct') parts.push('route: direct');
  else if (l.connectionRoute === 'relay') parts.push('route: relay');
  if (l.peerPaused) parts.push('paused on its side');
  return parts.join(' · ');
}

const CRYPTO_STATES = {
  // Until the join code or the invite link a device came by is checked.
  code: 'checking the join code…',
  link: 'checking the invite link…',
  verified: 'verified on both devices',
  sealed: 'verified on both devices',
  checking: 'verifying…',
  mismatch: 'not matching yet',
  'peer-missing': 'the other device has no passphrase',
  needed: 'type the passphrase the other device uses',
  plain: 'only the browser’s own encryption',
};

function cryptoLine(l) {
  const here = !!getLocalPassphrase();
  if (!l.transportOpen) return here ? 'Passphrase on this device' : 'No passphrase on this device';
  // What the other device uses is known once it has said so.
  const known = l.peerReady || !!l.peerCapabilities;
  const there = l.peerCryptoMode === 'passphrase';
  let passphrase = here ? 'Passphrase on this device' : 'No passphrase on this device';
  if (known) {
    if (here && there) passphrase = 'Passphrase on both devices';
    else if (here || there) passphrase = here ? 'Passphrase on this device only' : 'Passphrase on the other device only';
    else passphrase = 'No passphrase';
  }
  const parts = [passphrase];
  if (pqActive(l)) parts.push('quantum-safe keys (ML-KEM-768 with X25519)');
  else if (l.peerCapabilities) parts.push('no quantum-safe keys');
  const sec = getSecurityState(l);
  const state = CRYPTO_STATES[sec.key === 'code' ? sec.held : sec.key];
  if (state) parts.push(state);
  return parts.join(' · ');
}

export function renderPeerState() {
  const shown = diagnosedLinks();
  const several = shown.length > 1;
  const lines = (describe) => shown.map((l, i) => ({
    name: several && l.deviceName ? deviceLabel(l) : '',
    number: several && !l.deviceName ? i + 1 : 0,
    text: describe(l),
  }));
  setDeviceLines(peerStateEl, lines(peerLine));
  setDeviceLines(cryptoStateEl, lines(cryptoLine));
  renderStateStrip();
}

export function startDashboard() {
  if (securityToggleEl) {
    securityToggleEl.addEventListener('click', () => {
      page.securityExpanded = !page.securityExpanded;
      renderExperience();
    });
  }
}
