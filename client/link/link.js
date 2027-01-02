/**
 * A connection as a whole: given to the device it is for, checked by scanning, and ended.
 */

import { NOT_COMPARED } from '../capabilities.js';
import { stopRouteProbe } from './route.js';
import { showSecurityCode, resetLinkBinding } from './keys.js';
import { resetPassphraseVerification } from './passphrase-proof.js';
import { clearOutboundTransfers } from './receipts.js';
import { clearConnectGuidance } from './connecting.js';
import { linkGone } from './recovery.js';
import { resetOutboundQueue } from './outbound-batch.js';
import { clearResumeState } from './resuming.js';
import { clearOffers } from './offering.js';

// A device has come to this connection: its id on the server, and the marker it entered the room with.
export function bindPeer(link, id, marker) {
  link.peerId = id;
  link.peerMarker = marker;
  link.peerPresent = true;
}

// The other device's code, read by the camera, is this connection's own.
export function markScanned(link) {
  if (link.transportOpen && link.securityCode) link.checkedBy = 'scan';
}

// The session is over for this connection: stop everything it runs and let go of what
// it holds.
export function destroy(link) {
  linkGone(link, true);
  link.linkEpoch += 1;
  resetLinkBinding(link);
  resetOutboundQueue(link);
  link.transportOpen = false;
  stopRouteProbe(link);
  showSecurityCode(link, null);
  link.peerReady = false;
  link.peerStateKnown = false;
  link.peerCapabilities = null;
  link.capabilitiesCompatible = false;
  link.compatibilityReason = NOT_COMPARED;
  link.peerCryptoMode = 'none';
  resetPassphraseVerification(link);
  link.lastIceState = null;
  link.restartInFlight = false;
  if (link.restartTimer) {
    clearTimeout(link.restartTimer);
    link.restartTimer = null;
  }
  link.pendingIce = [];
  link.peerHandshakeSeen = false;
  clearConnectGuidance(link);
  clearOutboundTransfers(link);
  clearResumeState(link);
  clearOffers(link);

  // Structured layers first: channel death aborts every session at once.
  if (link.sessionManager) {
    link.sessionManager.handleClose();
    link.sessionManager.destroy();
    link.sessionManager = null;
  }
  // The protocol layer detaches from the transport.
  if (link.receiver) {
    link.receiver.destroy();
    link.receiver = null;
  }
  // Every sender still running (several transfers can be in flight).
  for (const s of link.activeSenders) {
    try { s.destroy(); } catch {}
  }
  link.activeSenders.clear();
  // Last, the transport itself, which closes the data channel.
  if (link.transport) {
    link.transport.destroy();
    link.transport = null;
  }
}
