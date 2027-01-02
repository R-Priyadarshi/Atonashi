/**
 * Sends what was chosen to every device that is ticked, and says what became of it.
 */

import { isFileId } from '../resume.js';
import { IS_E2E } from './address.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { sendFileBtn, sendWeightInput, sendWeightValue } from './elements.js';
import { addActivity, setStatus } from './activity.js';
import { updateTransferLedgerTransfer } from './transfer-log.js';
import { updateSendButton } from './dashboard.js';
import { clearOutboundPickerValues, setPendingOutboundEntries } from './chosen-files.js';
import { entriesToSend } from './details-check.js';
import { sendTargets, getPageSendGate } from './devices.js';
import { heldWanted, heldGateOptions, printKinds, showKinds, sendSeenOnce } from './seen-once.js';
import { OFFER_SETTLED_TEXT } from './offers.js';
import { launchOutboundBatch } from '../link/outbound-batch.js';
import { peerSupportsOffers, offerBatch } from '../link/offering.js';

// What the sending device says once the receipt is in, by what the receiver did with the
// file.
export const DELIVERED_TEXT = {
  saved: 'The other device confirmed it has the complete file and saved it to its folder.',
  download: 'The other device confirmed it has the complete file and offered it as a download in its browser.',
  discarded: 'The other device received it in test mode and kept nothing.',
  shown: 'The other device received the message and shows it.',
};

// What was sent to be seen once.
export const SEEN_ONCE_DELIVERED = Object.freeze({
  photo: 'The other device has it to see once. It keeps no copy, and the photo is gone once seen.',
  message: 'The other device has it to read once. It keeps no copy, and the message is gone once read.',
  video: 'The other device has it to see once. It keeps no copy, and the video is gone once seen.',
  recording: 'The other device has it to hear once. It keeps no copy, and the recording is gone once heard.',
  text: 'The other device has it to read once. It keeps no copy, and the text is gone once read.',
  print: 'The other device has it to print. It saves no file, and lets it go once that is done. Its print window could still make a PDF of it.',
});

export function describeReceiverRefusal(reason) {
  if (reason === 'too_large') {
    return {
      status: 'Refused · too large for the other device',
      outcome: 'The other device receives in download mode, which holds files in memory and has a size limit. Ask them to choose “Save to a folder” (Chrome or Edge on a computer) for a file this large.',
    };
  }
  if (reason === 'cannot_resume') {
    return {
      status: 'Could not continue',
      outcome: 'The other device no longer has the first part of this file, so it could not continue. Send the file again.',
    };
  }
  if (reason === 'not_accepted') {
    return {
      status: 'Refused · not accepted',
      outcome: 'The other device only takes files from a batch it has accepted, and this file was not part of one. Send it again.',
    };
  }
  return {
    status: 'Stopped by the other device',
    outcome: 'The other device stopped this transfer. Nothing was kept on their side.',
  };
}

// Why this device did not take a transfer (client/session/SessionManager.js).
export const NOT_TAKEN_TEXT = Object.freeze({
  replayed: 'it had been sent before',
  too_many_active: 'too many at once',
  connection_limit: 'too many on one connection',
});

const RESUME_DROP_TEXT = Object.freeze({
  cancelled: 'Cancelled while paused.',
  unsupported: 'The other device runs a version of Atonashi that cannot continue a file. Send it again.',
  different: 'A different device connected, so this file was not continued. Send it again if that device should have it.',
  expired: 'The connection did not come back in time. Send the file again.',
  gone: 'The other device is no longer connected. Send the file again if it comes back.',
});

// A message, or something to see once, is not continued after a drop.
export const LINK_LOST_TEXT = 'The connection was lost before this arrived. Send it again.';

// A paused transfer that will not be continued: say why on its row.
export function settleDroppedResumable(rec, why) {
  if (rec.expiryTimer) {
    clearTimeout(rec.expiryTimer);
    rec.expiryTimer = null;
  }
  const text = RESUME_DROP_TEXT[why] || RESUME_DROP_TEXT.expired;
  try {
    if (rec.row) {
      rec.row.setCancel(null);
      rec.row.setProgress(-1);
      rec.row.setStatus(why === 'cancelled' ? 'Cancelled' : 'Not sent');
      rec.row.setOutcome(text, { warn: true });
    }
  } catch {}
  if (rec.ledgerTransfer) {
    updateTransferLedgerTransfer(rec.ledgerTransfer, { state: 'cancelled', detail: text });
  }
  addActivity('warn', `Paused transfer not continued (${why})`);
}

// Files are sent a few at a time; the rest wait their turn. One data channel is no
// faster with more of them in flight, every running transfer holds a window of memory
// on the other device, and that device refuses more than 64 at once.
export const MAX_CONCURRENT_OUTBOUND = 8;

export function sendWeight() {
  return Number(sendWeightInput?.value || 1) || 1;
}

async function sendSelectedFile() {
  const targets = sendTargets();
  if (!targets.length || targets.some((l) => !l.transport)) return;

  if (!Array.isArray(page.pendingOutboundEntries) || page.pendingOutboundEntries.length === 0) return;

  const how = heldWanted();
  const gate = getPageSendGate(how ? heldGateOptions(how) : undefined);
  if (!gate.enabled) {
    setStatus(gate.reason || 'Not ready to send', { named: gate.named });
    return;
  }
  let shown = null;
  if (how) {
    const chosen = page.pendingOutboundEntries;
    const devices = targets.map((l) => l.peerSessionToken);
    shown = await (how === 'print' ? printKinds(chosen) : showKinds(chosen));
    // Reading them takes a moment, in which the choice may change, or the connection.
    if (!shown || page.pendingOutboundEntries !== chosen) return;
    const now = getPageSendGate(heldGateOptions(how));
    if (!now.enabled || targets.some((l, i) => l.peerSessionToken !== devices[i])) {
      setStatus(now.enabled ? OFFER_SETTLED_TEXT.different.outcome : now.reason);
      return;
    }
  }

  const all = entriesToSend(page.pendingOutboundEntries.slice());
  const weight = sendWeight();
  if (E2E_STATE) E2E_STATE.lastSendWeight = weight;
  setPendingOutboundEntries([], 'none');
  clearOutboundPickerValues();
  updateSendButton();
  page.sentAt = performance.now();

  if (how) {
    sendSeenOnce(all.map((entry, i) => ({ ...entry, show: shown[i] })), targets, weight);
    return;
  }

  // A device that can accept or decline a batch is asked first. Test-only: a
  // scenario can send without asking, or under an offer that was never made, to check
  // that the other device refuses what it did not accept.
  const skipOffer = IS_E2E ? window.__e2eSkipOffer : undefined;
  const forged = typeof skipOffer === 'string' && isFileId(skipOffer) ? skipOffer : '';
  // Each device gets the batch on its own connection: the same files, read once per device.
  await Promise.all(targets.map((l) => {
    const entries = all.map((entry) => (forged ? { ...entry, offerId: forged } : { ...entry }));
    if (peerSupportsOffers(l) && !skipOffer) return offerBatch(l, entries, { weight });
    return launchOutboundBatch(l, entries, { weight, peerToken: l.peerSessionToken });
  }));
}

export function startSending() {
  sendFileBtn.onclick = sendSelectedFile;

  if (sendWeightInput && sendWeightValue) {
    sendWeightInput.oninput = () => {
      sendWeightValue.textContent = String(sendWeightInput.value);
    };
  }
}
