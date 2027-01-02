/**
 * What the page knows at the moment, where more than one file changes it. What a single file
 * changes is kept in that file, and what belongs to one connection in link/state.js. All of it goes
 * with the page.
 */

import { createFileId } from '../resume.js';
import { DownloadBudget, pickDownloadBudgetBytes } from '../download-sink.js';
import { PAGE_NOTE, IS_E2E, E2E_ASK_EACH_BATCH, E2E_DOWNLOAD_LIMIT_BYTES } from './address.js';
import { createPeerLink } from '../link/state.js';

// The device that made a room can let more devices in, one seat at a time, and holds a connection to
// each (link/state.js); a guest has one, to the host.
export const DEFAULT_ROOM_SEATS = 2;
export const MAX_ROOM_SEATS = 9;

// Download mode: one byte budget for everything held in memory.
// The test-only override can make the budget smaller, never larger: it comes from the
// address bar, and a link somebody else wrote must not be able to raise a memory limit.
const DEVICE_DOWNLOAD_BUDGET_BYTES = pickDownloadBudgetBytes(typeof navigator !== 'undefined' ? navigator : null);
export const downloadBudget = new DownloadBudget(
  E2E_DOWNLOAD_LIMIT_BYTES ? Math.min(E2E_DOWNLOAD_LIMIT_BYTES, DEVICE_DOWNLOAD_BUDGET_BYTES) : DEVICE_DOWNLOAD_BUDGET_BYTES
);

// The first connection, before there is a device for it.
const first = createPeerLink();

export const page = {
  // Nobody nearby is looked for until the page has started: by then one opened from an invite link
  // has begun to join, where it would have been listed, and its socket cut, first.
  nearbyHeldForStartUp: true,
  // The connection whose screen is on the page (screen.js).
  screenViewLink: null,
  // Whether this device's voice goes out as another one (disguise.js), for as long as the page is open.
  disguised: false,
  // The call, while there is one: this device's part in it and its legs, one for each other device
  // (call.js).
  call: null,
  // The microphone is being asked for, to call or to answer.
  callStarting: false,
  // Why the last press under "Live" came to nothing: said under its buttons until the next.
  liveTrouble: '',
  // The device whose room this one watched when the connection broke: it goes on by itself.
  roomWatched: null,
  // How the shared page is shown (board-view.js): made when one is first opened.
  boardView: null,
  // A guest's row with the question whether it sends to the other guests as well (everyone.js).
  circleRow: null,
  // A sealed note opened from this page's link keeps the page off the network
  // (nearby devices) until its sheet closes.
  noteFromLink: !!PAGE_NOTE,

  ws: null,

  // The connection to the other device, replaced, not reset, when a session ends. A host with
  // several devices has one in `links` for each, and `link` is the one the page shows: the
  // first, or one that is connected while the first is not.
  link: first,
  links: [first],
  // Devices the room holds, this one included, as this device last asked for or was told.
  roomSeats: DEFAULT_ROOM_SEATS,
  // The secret that keeps the device that made the room its owner across a reconnect.
  hostKey: null,
  localReady: false,
  isInitiator: false,
  receiveDirHandle: null, // FileSystemDirectoryHandle (optional)
  // What happens to bytes received while "ready": 'folder' streams to disk,
  // 'download' collects in bounded memory and hands the browser a download,
  // 'discard' verifies and keeps nothing.
  receiveSinkMode: 'discard',
  // Ask before each batch of files is sent here (the Receive box's checkbox).
  askEachBatch: !IS_E2E || E2E_ASK_EACH_BATCH,
  transfersPaused: false,
  zipBatch: null,

  // Join codes (join-codes.js). The code this device shows, as { code },
  // until a device comes into the room with it; that device's connection then holds it.
  hostJoinCode: null,
  // The code typed on this device, until it is checked.
  typedJoinCode: null,
  // The secret an invite link carries in its fragment, which never reaches the
  // server. On the device that made the room, the one its links carry; on a device that came
  // by a link, the one that link carried. The connection is checked with it, the way a join
  // code checks it, before anything else goes over it.
  hostLinkKey: null,
  inviteLinkKey: null,
  // Whether this browser can check codes at all (X25519 in WebCrypto); null until known.
  joinCodesUsable: null,
  sessionFinishedTransfers: 0,
  liveTransferCount: 0,
  securityPromptShown: false,
  // The encryption card folds to one line once both devices are verified; true while the
  // person has opened it again.
  securityExpanded: false,

  iceServersOverride: null,
  // What was typed under Network is not a list of ICE servers; the defaults stay in use.
  iceServersInvalid: false,
  runtimeIceServers: null,
  iceRelayOnly: false,
  // This device's address is kept from the other one (each device decides for itself).
  hideAddress: false,
  // The server has a relay of Atonashi's own (runtime-config), for devices that cannot
  // reach each other directly (client/relay.js).
  relayAvailable: false,

  diagnosticsEnabled: false,
  diagnosticsTimer: null,
  lastDiagnosticsText: '',

  activeRoomId: null,
  signalingReconnectTimer: null,
  signalingReconnectAttempts: 0,
  signalingReconnectInFlight: false,
  // Earliest moment the next reconnect attempt may start (the server can ask for a pause).
  signalingReconnectNotBefore: 0,
  // Bumped by cleanup() (leaving.js). Asynchronous work that began in an earlier session compares it
  // and stands down instead of acting on the session that replaced it.
  sessionEpoch: 0,
  // True from the press on Create/Join until that attempt has succeeded or failed.
  roomEntryInFlight: false,
  activeRoomJoinKey: null,
  localPeerId: null,
  roomOwnerPeerId: null,
  localRoomRole: 'none', // 'none' | 'owner' | 'peer'
  lastInviteQrPayload: '',
  // Counts every request to show the invite code or to clear it. What draws the code may
  // still be on its way when the room is left or the code is cleared, and must not draw then.
  inviteQrRequest: 0,
  qrCameraStream: null,
  qrScanTimer: null,
  qrScanInFlight: false,
  // Two devices connecting by swapping QR codes, without the server. Null, or
  // { first, step, camera, code, offer, answeredAt }. `first`: this device shows the first
  // code. `step`: 'preparing' while its code is made, 'code' while it is on screen, 'scan'
  // while the other one is looked for, 'connecting' once the first device has read both.
  // `offer` and `answeredAt`, on the second device: the first one's description, and when it
  // was read, for a code made again (offlineAttemptFailed).
  offline: null,
  pendingOutboundEntries: [],
  pendingOutboundSource: 'none', // 'none' | 'files' | 'folder'
  filesDraggedOver: false,
  // What the box for files says of the last choice or drop, until the next.
  dropzoneNote: '',
  // A random marker each page makes for a session and sends with its "ready" message. A
  // transfer is only ever continued to the device that showed the same marker before the
  // drop: somebody else who joins the room in the meantime is sent nothing that was not sent
  // to them on purpose. It travels through the signaling server, so it is no defence against
  // that server; it tells two devices apart, it does not authenticate them.
  localSessionToken: createFileId(),
  overallRenderTimer: null,
  overallHeartbeatTimer: null,
  inboundRunGraceTimer: null,
  inboundRunGraceOver: false,
  activitySeq: 0,
  lastStatusText: '',
  // What has arrived and is told of over an open window (into-view.js).
  toldOver: null,

  // What has just been sent is followed to its row, which tells how it goes, unless the top of the
  // page is in view and tells it there. Of several, to the first.
  sentAt: -Infinity,

  // The microphone is on from the press until it is let go. Into a room that is watched it is asked
  // for with the first press, and not before.
  holding: false,
};
