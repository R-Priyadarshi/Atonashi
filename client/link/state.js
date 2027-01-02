/**
 * One connection to one other device
 *
 * Everything that belongs to a single peer connection: its transport, the checks made on
 * it, the transfers and offers that travel over it, and what is kept to continue them after
 * a drop. A guest has one; the device that made the room has one for each guest.
 *
 * Where everyone sends to everyone, a guest has one to each other guest as well. `side`
 * is what circle.js knows of the two: which one leads, the secret they were introduced with, and
 * the way to tell the other one something before they are connected.
 */

import { NOT_COMPARED } from '../capabilities.js';
import { sanitizeDeviceName } from '../app/format.js';

export function createPeerLink(side = null) {
  return {
    side,
    // Whether files and messages chosen here go to this device (its tick box). A guest never picked
    // the others of the room, so nothing goes to one of them that its person has not ticked.
    ticked: !side,
    // Row labels that name this device (addTransferRow).
    labels: new Set(),
    transport: null,
    receiver: null,
    sessionManager: null,
    transportOpen: false,
    everOpen: false,
    peerReady: false,
    // The other device has said where it stands (its session, its crypto mode and
    // whether it has chosen where files go). Nothing is sent to it before.
    peerStateKnown: false,
    peerCapabilities: null,
    capabilitiesCompatible: false,
    compatibilityReason: NOT_COMPARED,
    peerCryptoMode: 'none', // 'none' | 'passphrase'
    restartInFlight: false,
    restartTimer: null,
    // A restart that waits for a description under way to be answered.
    restartWaiting: false,
    pendingIce: [],
    // The peer proved (by sending a handshake frame) that it uses a passphrase,
    // even if its crypto mode has not been announced over signaling yet.
    peerHandshakeSeen: false,
    // This connection's check of the code.
    codeExchange: null,
    // On the device that made the room, whether this connection's device has shown
    // it holds the room's invite link (by starting the check); whether that check passed on
    // this connection; and how the connection was last shown to have no one in between:
    // 'code', 'link' or 'scan' (app/check.js).
    linkKeyStarted: false,
    linkKeyChecked: false,
    checkedBy: '',
    // Guidance timers: purely presentational, RAM only, cleared on cleanup.
    connectSlow: false,
    connectSlowTimer: null,
    cryptoCheckSlow: false,
    cryptoCheckTimer: null,
    // How the two devices reach each other: 'direct', 'relay' (through a TURN server) or ''
    // while it is not known. Read from the connection's own statistics (client/route.js).
    connectionRoute: '',
    routeProbeTimer: null,
    routeProbeToken: 0,
    passphraseVerified: false,
    handshakeLastSentAt: 0,
    handshakeSending: false,
    // Bumped whenever the peer link is built or torn down, for work tied to one transport.
    linkEpoch: 0,
    connectDeadlineTimer: null,
    // When the device that made the room stops waiting for a direct route
    // (requestRelay), and whether Atonashi's relay has carried all it may today.
    relayFallbackTimer: null,
    relayLimitReached: false,
    // How often this guest has tried to reach the other one since it last could.
    sideTries: 0,
    // Several files go out side by side.
    activeSenders: new Set(),
    // Track outbound transfers by transferId so we can:
    // - abort sending if the receiver requests it (peer ABORT)
    // - mark "delivered" when the receiver sends a receipt META
    outboundTransfers: new Map(), // Map<string(hexId), { row, sender, receiptTimer, delivered }>
    // Offers (client/offer.js): batches offered and not answered yet, both ways; which
    // transfer carried each offer here, so a withdrawal finds it; the files let in, so one cut
    // off can continue; and the last few ABORTs that named no transfer here.
    outboundOffers: new Map(), // offer id → { entries, row, sender, ... }
    inboundOffers: new Map(), // offer id → { state, offer, admission, row, reply, ... }
    inboundOfferByTransfer: new Map(), // transfer id (hex) → offer id
    admittedFiles: new Map(), // file id → { offerId, name, size }
    strayAborts: [],
    offerReaskTimer: null,
    legacyRefusalNoticeShown: false,
    // The other device holds its transfers (it said so over the connection), and what
    // comes in here that shows a pause, theirs or this device's, on its row.
    peerPaused: false,
    holdWatchers: new Set(),
    // When the last pause on this connection ended, and when the other device last confirmed more
    // of anything. A receipt that waits behind either is waited for in full again from then.
    holdEndedAt: 0,
    confirmedAt: 0,
    // How much of what this connection carries may be on its way at once.
    flow: null,
    // A page is open on both devices; and what tells the other one how much of each file
    // coming in has been taken in.
    pageBeside: false,
    confirming: new Set(),
    // Transfers cut off by a dropped connection (client/resume.js). All of it
    // lives in this tab's memory and is let go of after RESUME_HOLD_MS or by cleanup().
    outboundResumables: new Map(), // fileId -> what is needed to continue sending
    inboundPartials: new Map(), // fileId -> the half-received file, still open
    inboundCompleted: new Map(), // fileId -> { totalBytes, sink, expiresAt }
    linkRecoveryActive: false,
    // Set when the other device announced it is leaving; reset by cleanup().
    peerLeftDeliberately: false,
    peerSessionToken: '',
    linkRecoveryTimer: null,
    recoveryOfferTimer: null,
    resumeScheduled: false,
    lastIceState: null,
    securityCodeEpoch: 0,
    localLinkNonce: null,
    peerLinkNonce: null,
    linkSecretCache: null,
    // This connection's quantum-safe exchange, and an offer that came before the
    // capabilities said it would.
    pq: null,
    earlyPqFrame: null,
    // fileId -> { own, peer, row, state }, the fingerprints of this device's files
    // with this one; and fileId -> what came for a file before this device had begun with it.
    fingerprints: new Map(),
    fingerprintsEarly: new Map(),
    // Keys of this connection for one purpose and one direction, made once: { secret, made }.
    directionKeys: null,
    // How many messages about the shared page have gone, and come; what is on its way out
    // and in; and what came before this device had checked the connection.
    boardSent: 0,
    boardTaken: 0,
    boardOutbox: Promise.resolve(),
    boardInbox: Promise.resolve(),
    boardEarly: [],
    handshakeRetryTimer: null,
    handshakeRetryStep: 0,
    handshakeTypingTimer: null,
    handshakeInboundAt: -Infinity,
    handshakeInboundTimer: null,
    // ABORT and META frames are handled strictly in arrival order. Opening an
    // encrypted receipt takes a key derivation, so without this queue an ABORT
    // sent right after a receipt would overtake it and the reason it carried
    // would be lost.
    controlFrameTail: Promise.resolve(),
    outboundRunning: 0,
    outboundQueueEpoch: 0,
    outboundWaiters: [],
    inboundAttempts: new Map(),
    // On the device that made the room: the guest this connection is with, by its
    // id on the signaling server, and whether it is in the room right now.
    peerId: null,
    peerPresent: false,
    // The session marker its device entered the room with. It outlives a break, unlike
    // peerSessionToken: a device that comes back is known by it before it has said a word.
    peerMarker: '',
    // What the other device calls itself, and the join code its guest came with (host side).
    deviceName: side ? sanitizeDeviceName(side.name) : '',
    joinCode: null,
    securityCode: '',
    securityDigest: '',
    // Transfers running on this connection (liveTransferCount counts the page's).
    ownLiveTransfers: 0,
  };
}
