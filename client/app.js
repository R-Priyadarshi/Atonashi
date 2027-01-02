/**
 * Starts the page.
 *
 * What the page shows and does is in app/, a file for each part of it. What belongs to one connection
 * to one other device is in link/. The files next to this one do work that needs to know of neither.
 *
 * Nothing is kept. No storage of the browser is touched, files pass through in pieces, and the one
 * place that holds any is the download mode a person chooses, within a budget (download-sink.js).
 * cleanup() (app/leaving.js) lets go of all that a session had.
 */

import { guardSecondPress } from './button-answer.js';
import { PARAMS, PAGE_NOTE, IS_E2E } from './app/address.js';
import { page } from './app/state.js';
import { joinRoomBtn } from './app/elements.js';
import { addActivity, startActivity } from './app/activity.js';
import { renderTransferLedger, startTransferLog } from './app/transfer-log.js';
import { startProgress } from './app/progress.js';
import { renderIceState, startServers } from './app/servers.js';
import { startPassphrase } from './app/passphrase.js';
import {
  updateJoinLink, resetInvitePackageState, resetQrPairingUi, takeInviteFromAddress, startInvite,
} from './app/invite.js';
import { startQrReading } from './app/qr-reading.js';
import { startCheck } from './app/check.js';
import { startConnectionDetails } from './app/connection-details.js';
import { startRoomOwner } from './app/room-owner.js';
import { startViews } from './app/views.js';
import { startGuide } from './app/guide.js';
import { startDevicesLine } from './app/devices-line.js';
import { updateSendButton, renderPeerState, startDashboard } from './app/dashboard.js';
import { startIntoView } from './app/into-view.js';
import { startReceiving } from './app/receiving.js';
import { syncOutboundSelectionSummary, startChosenFiles } from './app/chosen-files.js';
import { startHiddenDetails } from './app/details-check.js';
import { openNoteFromLink, startTools } from './app/tools.js';
import { startArrivals } from './app/arrivals.js';
import { startFingerprints } from './app/fingerprints.js';
import { startDevices } from './app/devices.js';
import { startEveryone } from './app/everyone.js';
import { askForJoinCodes, startJoinCodes } from './app/join-codes.js';
import { startSending } from './app/sending.js';
import { startSeenOnce } from './app/seen-once.js';
import { startScreens } from './app/screen.js';
import { startCalls } from './app/call.js';
import { startCallView } from './app/call-view.js';
import { startCallBreak } from './app/call-break.js';
import { startOffline } from './app/offline.js';
import { startWriteAndDraw } from './app/write-and-draw.js';
import { startLeaving } from './app/leaving.js';
import { startMessages } from './app/messages.js';
import { syncNearby, startNearbyDevices } from './app/nearby-devices.js';
import { startRooms } from './app/rooms.js';
import { startQuickExit } from './app/quick-exit.js';
import { startIdle } from './app/idle.js';
import { startForTests } from './app/for-tests.js';

// All other files the page starts with. Those above import them; named here too, they are fetched side by
// side, and not one layer after the other. They come last, so that nothing runs in another order.
import './alerts.js';
import './board-session.js';
import './board-view.js';
import './board.js';
import './capabilities.js';
import './capture.js';
import './circle.js';
import './cpace.js';
import './crypto.js';
import './disguise.js';
import './download-sink.js';
import './fetched-later.js';
import './file-check.js';
import './flow.js';
import './fourier.js';
import './group-call.js';
import './hidden-details.js';
import './hold-button.js';
import './howl.js';
import './i18n.js';
import './invite-package.js';
import './invite-qr.js';
import './join-code.js';
import './live-relay.js';
import './marks.js';
import './microphone.js';
import './mlkem.js';
import './nearby.js';
import './note-sheet.js';
import './offer.js';
import './offline-code.js';
import './pace.js';
import './photo-edit.js';
import './pq-link.js';
import './print-only.js';
import './receiver.js';
import './relay.js';
import './resume.js';
import './room-watch.js';
import './route.js';
import './scan-pdf.js';
import './seal-sheet.js';
import './sealed-note.js';
import './sealed.js';
import './sender.js';
import './sha256.js';
import './sha3.js';
import './small-window.js';
import './split-words.js';
import './spoken-code.js';
import './subtitles.js';
import './tally.js';
import './thread.js';
import './transport.js';
import './wake-lock.js';
import './words-box.js';
import './zip.js';
import './app/abilities.js';
import './app/call-extras.js';
import './app/format.js';
import './app/live-line.js';
import './app/offers.js';
import './app/qr-drawing.js';
import './app/server-line.js';
import './app/test-state.js';
import './app/transfer-row.js';
import './app/watch-room.js';
import './app/zip-batch.js';
import './link/app-frames.js';
import './link/board-frames.js';
import './link/code-check.js';
import './link/connecting.js';
import './link/fingerprint-exchange.js';
import './link/frames.js';
import './link/inbound-end.js';
import './link/inbound-meta.js';
import './link/inbound-state.js';
import './link/inbound-target.js';
import './link/inbound.js';
import './link/keys.js';
import './link/link.js';
import './link/offering.js';
import './link/outbound-batch.js';
import './link/outbound.js';
import './link/passphrase-proof.js';
import './link/ready.js';
import './link/receipts.js';
import './link/recovery.js';
import './link/resuming.js';
import './link/route.js';
import './link/state.js';
import './session/SessionManager.js';
import './session/TransferSession.js';

guardSecondPress();

// Each part gets its buttons and its keys. The order counts where several listen for the same key: an
// Esc that closes something comes before the one that leaves the page (app/quick-exit.js).
startProgress();
startQrReading();
startInvite();
startPassphrase();
startCheck();
startViews();
startDevicesLine();
startDashboard();
startIntoView();
startTools();
startFingerprints();
startEveryone();
startSeenOnce();
startScreens();
startCalls();
startCallBreak();
startCallView();
startOffline();
startWriteAndDraw();
startTransferLog();
startActivity();
startMessages();
startNearbyDevices();
startChosenFiles();
startRoomOwner();
startJoinCodes();
startRooms();
startDevices();
startLeaving();
startSending();
startQuickExit();
startIdle();
startServers();
startConnectionDetails();
startReceiving();
startArrivals();
startHiddenDetails();
startGuide();

resetInvitePackageState();
resetQrPairingUi();
syncOutboundSelectionSummary();
askForJoinCodes();
renderTransferLedger();
// The line of states and the Send button, before anything is pressed.
renderIceState();
updateSendButton();
addActivity('conn', 'App ready');

takeInviteFromAddress();
if (IS_E2E) {
  startForTests();
} else {
  updateJoinLink();
  renderPeerState();
  // Joining is safe by itself: nothing is received before the person has said where it goes.
  if (PARAMS.has('autojoin') && joinRoomBtn && !page.ws) joinRoomBtn.click();
}

page.nearbyHeldForStartUp = false;
syncNearby();
// The note in this page's own link, once everything is in place.
if (PAGE_NOTE) openNoteFromLink(PAGE_NOTE);
