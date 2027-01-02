/**
 * Every batch is offered first, and goes once the other side has accepted (offer.js). Both ends of
 * that are here.
 */

import { AtonashiSender } from '../sender.js';
import { peerSupportsFeature, FEATURE_OFFER } from '../capabilities.js';
import { createFileId } from '../resume.js';
import { writeOffer, OfferAdmission, OFFER_PENDING_MAX, jpegDataUrl } from '../offer.js';
import { checkReceivedFile } from '../file-check.js';
import { IS_E2E } from '../app/address.js';
import { downloadBudget, page } from '../app/state.js';
import { E2E_STATE } from '../app/test-state.js';
import { zipBatchesInput } from '../app/elements.js';
import { formatBytes, hexId } from '../app/format.js';
import { addActivity, setStatus } from '../app/activity.js';
import { getPreflightState, renderStateStrip } from '../app/dashboard.js';
import {
  getReceiveDestinationState, chooseReceiveFolder, chooseReceiveDownload,
} from '../app/receiving.js';
import { addTransferRow } from '../app/transfer-row.js';
import { countOf } from '../app/details-check.js';
import { tellArrival, describeDisguisedOffer } from '../app/arrivals.js';
import {
  OFFER_ROW_DELAY_MS, OFFER_REASK_MS, STRAY_ABORTS_KEPT, OFFER_SETTLED_TEXT, OFFER_FROM_GONE_TEXT,
  inboundFileName, outboundOfferListing, makeOfferThumbnails, describeOfferTitle, buildOfferBody,
  outboundOfferView,
} from '../app/offers.js';
import { getSendGateState } from './ready.js';
import { linkKeying, deriveOutboundKey } from './keys.js';
import { STOPPED_THERE, outboundWindow, dropOutbound, sendPeerAbort } from './receipts.js';
import { launchOutboundBatch } from './outbound.js';
import { resumeInterruptedNow } from './resuming.js';

export function peerSupportsOffers(link) {
  return peerSupportsFeature(link.peerCapabilities, FEATURE_OFFER);
}

// Whether files can be sent to the other device now. One that is asked before each batch
// takes an offer whether or not it has chosen where files go; an older one has to choose
// first. Either way, not before it has said where it stands.
export function peerAcceptsFiles(link) {
  return link.peerReady || (link.peerStateKnown && peerSupportsOffers(link));
}

// Offers whose row shows. For its first OFFER_ROW_DELAY_MS an offer counts as files on
// their way, so a device that accepts at once never shows a wait.
export function countWaitingOutboundOffers(link) {
  let n = 0;
  for (const offer of link.outboundOffers.values()) {
    if (!offer.rowTimer) n += 1;
  }
  return n;
}

export function countPendingInboundOffers(link) {
  let n = 0;
  for (const rec of link.inboundOffers.values()) {
    if (rec.state === 'pending') n += 1;
  }
  return n;
}

/* Sending: offer, wait for the answer, then send what was accepted. */

export async function offerBatch(link, entries, { weight }) {
  const offer = {
    id: createFileId(),
    entries,
    weight,
    // The device it is offered to, and the only one its files go to.
    peerToken: link.peerSessionToken,
    totalBytes: entries.reduce((sum, entry) => sum + Math.max(0, Number(entry.file && entry.file.size) || 0), 0),
    thumbs: [],
    body: null,
    row: null,
    rowTimer: null,
    sender: null,
    transferId: null,
    transferKey: '',
    // Delivered again once the connection is back.
    resend: false,
  };
  link.outboundOffers.set(offer.id, offer);
  // Its place among the rows is kept from now; it is shown once the delay is over.
  addOutboundOfferRow(link, offer);
  offer.rowTimer = setTimeout(() => {
    offer.rowTimer = null;
    if (link.outboundOffers.get(offer.id) !== offer) return;
    offer.row.reveal();
    renderStateStrip();
  }, OFFER_ROW_DELAY_MS);
  setStatus(entries.length === 1 ? 'Asking the other device to accept 1 file' : `Asking the other device to accept ${entries.length} files`);
  if (E2E_STATE) E2E_STATE.offersMade = (E2E_STATE.offersMade || 0) + 1;
  renderStateStrip();

  const thumbs = await makeOfferThumbnails(entries);
  if (link.outboundOffers.get(offer.id) !== offer) return;
  offer.thumbs = thumbs;
  offer.body = writeOffer(entries.map(outboundOfferListing), thumbs);
  if (thumbs.length > 0) offer.row.setBody(buildOfferBody(outboundOfferView(offer)));
  // The pictures took a moment. If the connection was lost in it, the next one may be another
  // device's, or not checked yet.
  offer.resend = true;
  resumeInterruptedNow(link);
}

function addOutboundOfferRow(link, offer) {
  const view = outboundOfferView(offer);
  const row = addTransferRow({
    direction: 'out',
    title: describeOfferTitle(offer.entries.length, view.files[0] && view.files[0].label),
    hidden: true,
    device: link,
    // "3 files" is Atonashi's; a single file's name is not.
    ours: offer.entries.length !== 1,
  });
  offer.row = row;
  row.setBytes(offer.totalBytes);
  row.setBody(buildOfferBody(view));
  row.setStatus('Waiting for the other device to accept');
  row.setCancel(() => withdrawOutboundOffer(link, offer));
}

async function deliverOffer(link, offer) {
  if (link.outboundOffers.get(offer.id) !== offer || !offer.body) return;
  if (!link.transport || !link.transportOpen) {
    offer.resend = true;
    return;
  }
  const keying = linkKeying(link);
  const keyHolder = { key: null };
  const sender = new AtonashiSender(link.transport, {
    weight: 8,
    ...(keying ? {
      deriveKey: async (id) => {
        keyHolder.key = await deriveOutboundKey(link, keying, id);
        return keyHolder.key;
      },
    } : null),
    ...outboundWindow(link, true),
    meta: { name: 'offer', type: 'application/json', size: offer.body.byteLength, kind: 'offer', offer: offer.id },
  });
  link.activeSenders.add(sender);
  const sending = sender.start(new Blob([offer.body]).stream());
  const key = hexId(sender.transferId);
  offer.sender = sender;
  offer.transferId = sender.transferId;
  offer.transferKey = key;
  offer.resend = false;
  // Test-only: known before its first frame goes out, so the harness can tell an offer's
  // frames from those of the files it tampers with.
  if (IS_E2E && E2E_STATE) E2E_STATE.offerTransferIds = [...(E2E_STATE.offerTransferIds || []), key];
  offer.row.setStatus('Waiting for the other device to accept');
  // Tracked like a transfer, so that flow control, the answer and a refusal find it.
  link.outboundTransfers.set(key, {
    offer,
    row: null,
    sender,
    receiptTimer: null,
    delivered: false,
    ledgerTransfer: null,
    encrypted: !!keying,
    keyHolder,
    getSentBytes: null,
    resumeInfo: null,
    share: sender.share,
  });
  try {
    await sending;
    if (sender.cancelReason) throw new Error(String(sender.cancelReason));
    const tracked = link.outboundTransfers.get(key);
    if (tracked && tracked.offer === offer) tracked.sender = null;
  } catch {
    const tracked = link.outboundTransfers.get(key);
    if (tracked && tracked.offer === offer) dropOutbound(link, key);
    if (link.outboundOffers.get(offer.id) !== offer || offer.transferKey !== key) return;
    // Cut off by the link: offered again once it is back.
    if (sender.linkLost && link.linkRecoveryActive) {
      offer.resend = true;
      return;
    }
    const refused = sender.cancelReason === STOPPED_THERE;
    settleOutboundOffer(link, offer, refused && sender.peerAbortReason === 'busy' ? 'busy' : 'failed');
  } finally {
    if (offer.sender === sender) offer.sender = null;
    link.activeSenders.delete(sender);
  }
}

// The other device answered (a receipt), or refused the offer (an ABORT).
export function handleOfferAnswer(link, entry, key, answer) {
  const offer = entry.offer;
  dropOutbound(link, key);
  if (link.outboundOffers.get(offer.id) !== offer || offer.transferKey !== key) return;
  if (answer === 'accepted') {
    startAcceptedOffer(link, offer);
    return;
  }
  if (entry.sender) {
    // Refused while still arriving: deliverOffer() settles it once the sender stops.
    entry.sender.peerAbortReason = answer;
    try { entry.sender.cancel(STOPPED_THERE, { notifyPeer: false }); } catch {}
    return;
  }
  settleOutboundOffer(link, offer, answer === 'declined' || answer === 'busy' ? answer : 'failed');
}

function startAcceptedOffer(link, offer) {
  // Only to the device it was offered to, and only while the link passes every check.
  if (offer.peerToken !== link.peerSessionToken || !getSendGateState(link, { ignoreFiles: true }).enabled) {
    settleOutboundOffer(link, offer, 'changed');
    return;
  }
  link.outboundOffers.delete(offer.id);
  if (offer.rowTimer) {
    clearTimeout(offer.rowTimer);
    offer.rowTimer = null;
  }
  offer.row.destroy();
  addActivity('transfer', `The other device takes ${countOf(offer.entries.length, 'file')}`);
  if (E2E_STATE) E2E_STATE.lastOfferOutcome = 'accepted';
  // Test-only: send other files than the ones accepted, to check they are refused.
  const swap = IS_E2E && Array.isArray(window.__e2eOfferSwap) ? window.__e2eOfferSwap.map((file) => ({ file })) : null;
  const entries = (swap || offer.entries).map((entry) => ({ ...entry, offerId: offer.id }));
  launchOutboundBatch(link, entries, { weight: offer.weight, peerToken: offer.peerToken });
}

function settleOutboundOffer(link, offer, why) {
  if (link.outboundOffers.get(offer.id) !== offer) return;
  link.outboundOffers.delete(offer.id);
  if (offer.rowTimer) {
    clearTimeout(offer.rowTimer);
    offer.rowTimer = null;
  }
  if (offer.transferKey) {
    const tracked = link.outboundTransfers.get(offer.transferKey);
    if (tracked && tracked.offer === offer) dropOutbound(link, offer.transferKey);
  }
  const text = OFFER_SETTLED_TEXT[why] || OFFER_SETTLED_TEXT.failed;
  const { row } = offer;
  row.reveal();
  row.setCancel(null);
  row.setStatus(text.status);
  row.setOutcome(text.outcome, { warn: why !== 'withdrawn' });
  if (E2E_STATE) E2E_STATE.lastOfferOutcome = why;
  setStatus(text.status === 'Declined' ? 'The other device declined the files' : text.outcome);
  renderStateStrip();
}

function withdrawOutboundOffer(link, offer) {
  if (link.outboundOffers.get(offer.id) !== offer) return;
  if (offer.sender) {
    // Still on its way: stopping it tells the other device.
    try { offer.sender.cancel('Transfer cancelled by sender'); } catch {}
  } else if (offer.transferId && !offer.resend) {
    // Arrived: the same ABORT, after the fact, withdraws it there.
    sendPeerAbort(link, offer.transferId);
  }
  settleOutboundOffer(link, offer, 'withdrawn');
}

// The link dropped: offers not answered yet are delivered again once it is back, to the
// same device only.
export function interruptOutboundOffers(link) {
  for (const offer of link.outboundOffers.values()) {
    if (offer.transferKey) {
      const tracked = link.outboundTransfers.get(offer.transferKey);
      if (tracked && tracked.offer === offer) dropOutbound(link, offer.transferKey);
    }
    if (offer.body) offer.resend = true;
    offer.row.setStatus('Paused · connection lost');
  }
}

export function hasOffersToResend(link) {
  for (const offer of link.outboundOffers.values()) {
    if (offer.resend) return true;
  }
  return false;
}

export function resendOutboundOffers(link) {
  for (const offer of Array.from(link.outboundOffers.values())) {
    if (!offer.resend) continue;
    if (!offer.peerToken || offer.peerToken !== link.peerSessionToken || !peerSupportsOffers(link)) {
      settleOutboundOffer(link, offer, 'different');
      continue;
    }
    deliverOffer(link, offer);
  }
}

// An offer read in full. Offered again after the connection came back, it is answered as
// before; otherwise it is shown, or taken at once when this device does not ask.
export function receiveOffer(link, id, offer, transferKey, reply) {
  const known = link.inboundOffers.get(id);
  if (known) {
    if (known.state !== 'pending' && known.state !== 'accepted' && known.state !== 'declined') return;
    known.reply = reply;
    known.transferKey = transferKey;
    known.away = false;
    link.inboundOfferByTransfer.set(transferKey, id);
    if (known.state === 'accepted') {
      reply({ status: 'ok', sink: 'accepted', bytes: 0 }).catch(() => {});
      if (known.row) {
        known.row.destroy();
        known.row = null;
      }
    } else if (known.state === 'declined') {
      reply({ status: 'abort', reason: 'declined' }).catch(() => {});
    } else {
      renderInboundOfferChoices(link, known);
    }
    return;
  }
  // Withdrawn before it had been read to the end.
  if (link.strayAborts.includes(transferKey)) return;
  if (countPendingInboundOffers(link) >= OFFER_PENDING_MAX) {
    reply({ status: 'abort', reason: 'busy' }).catch(() => {});
    addActivity('warn', 'More files were offered than can wait for an answer');
    return;
  }

  const rec = {
    id,
    offer,
    state: 'pending',
    reply,
    transferKey,
    peerToken: link.peerSessionToken,
    admission: null,
    row: null,
    // The connection dropped since it arrived; it should be offered again once back.
    away: false,
  };
  link.inboundOffers.set(id, rec);
  link.inboundOfferByTransfer.set(transferKey, id);
  if (E2E_STATE) E2E_STATE.offersReceived = (E2E_STATE.offersReceived || 0) + 1;
  if (!page.askEachBatch && page.localReady) {
    acceptInboundOffer(link, rec);
    return;
  }
  showInboundOffer(link, rec);
}

function showInboundOffer(link, rec) {
  const { offer } = rec;
  tellArrival('offer');
  const files = offer.files.map((f) => ({ label: inboundFileName(f.name, f.path) || 'Unnamed file', size: f.size }));
  const row = addTransferRow({ direction: 'in', title: describeOfferTitle(offer.count, files[0] && files[0].label), device: link, ours: offer.count !== 1 });
  rec.row = row;
  // A name made to look like something it is not is told before anything comes.
  const disguised = offer.files.map((f) => checkReceivedFile(f.name)).filter(Boolean);
  rec.careful = describeDisguisedOffer(disguised);
  rec.named = disguised.length === 1;
  row.setBytes(offer.totalBytes);
  row.setBody(buildOfferBody({
    files,
    more: offer.more,
    thumbs: offer.thumbs.map((t) => ({ index: t.index, src: jpegDataUrl(t.bytes) })),
  }));
  renderInboundOfferChoices(link, rec);
  row.setAwaited('Files to accept or decline', { answer: true });
  setStatus(offer.count === 1 ? 'The other device wants to send a file' : `The other device wants to send ${offer.count} files`);
  if (E2E_STATE) E2E_STATE.offersShown = (E2E_STATE.offersShown || 0) + 1;
  renderStateStrip();
}

// Accept and Decline, or the choice of where the files go if none has been made yet.
function renderInboundOfferChoices(link, rec) {
  const row = rec.row;
  if (!row || rec.state !== 'pending') return;
  const decline = { label: 'Decline', onClick: () => declineInboundOffer(link, rec) };
  const pf = getPreflightState();
  const downloading = page.localReady ? page.receiveSinkMode === 'download' && !page.receiveDirHandle : !pf.folderSaveCapable;
  const tooLarge = downloading && !downloadBudget.canHold(rec.offer.totalBytes)
    ? ` Download mode holds ${formatBytes(downloadBudget.limitBytes)} at a time here; a file that does not fit is refused.`
    : '';
  row.setStatus(rec.away ? 'Waiting for your answer · connection lost' : 'Waiting for your answer');
  if (page.localReady) {
    const state = getReceiveDestinationState();
    let where = 'Test mode: accepted files are checked and not kept.';
    if (state.mode === 'saved') where = `Accepting saves them into “${state.folderName || 'the chosen folder'}”.`;
    else if (state.mode === 'download') {
      where = rec.offer.count > 1 && zipBatchesInput && zipBatchesInput.checked
        ? 'Accepting downloads them as one zip once the last one is complete.'
        : 'Accepting downloads each one when it is complete.';
    }
    row.setActions([{ label: 'Accept', primary: true, onClick: () => acceptInboundOffer(link, rec) }, decline]);
    row.setOutcome(`${where}${tooLarge}${rec.careful}`, {
      warn: state.mode === 'discard' || !!tooLarge || !!rec.careful,
      named: rec.named || state.mode === 'saved',
    });
    return;
  }
  const actions = [];
  if (pf.folderSaveCapable) {
    actions.push({
      label: 'Save to a folder',
      primary: true,
      onClick: async () => {
        if (await chooseReceiveFolder()) acceptInboundOffer(link, rec);
      },
    });
  }
  actions.push({
    label: 'Download',
    primary: !pf.folderSaveCapable,
    onClick: () => {
      chooseReceiveDownload();
      acceptInboundOffer(link, rec);
    },
  });
  actions.push(decline);
  row.setActions(actions);
  const choose = rec.offer.count === 1 ? 'Choose where this file goes, or decline it.' : 'Choose where these files go, or decline them.';
  row.setOutcome(`${choose}${tooLarge}${rec.careful}`, { warn: !!tooLarge || !!rec.careful, named: rec.named });
}

export function refreshInboundOfferChoices(link) {
  for (const rec of link.inboundOffers.values()) renderInboundOfferChoices(link, rec);
}

function acceptInboundOffer(link, rec) {
  if (rec.state !== 'pending') return;
  rec.state = 'accepted';
  rec.admission = new OfferAdmission(rec.offer, inboundFileName);
  rec.offer = null;
  if (E2E_STATE) E2E_STATE.offersAccepted = (E2E_STATE.offersAccepted || 0) + 1;
  if (link.transportOpen && !rec.away) {
    rec.reply({ status: 'ok', sink: 'accepted', bytes: 0 }).catch(() => {});
    // The files' own rows follow.
    if (rec.row) {
      rec.row.destroy();
      rec.row = null;
    }
  } else if (rec.row) {
    // Sent when the other device offers it again, once the connection is back.
    rec.row.setActions([]);
    rec.row.setStatus('Accepted · waiting for the connection');
  }
  setStatus('Accepted. The files are on their way.');
  renderStateStrip();
}

function declineInboundOffer(link, rec) {
  if (rec.state !== 'pending') return;
  rec.state = 'declined';
  rec.offer = null;
  if (link.transportOpen && !rec.away) rec.reply({ status: 'abort', reason: 'declined' }).catch(() => {});
  if (rec.row) {
    rec.row.setActions([]);
    rec.row.setStatus('Declined');
    rec.row.setOutcome('Nothing was sent to this device.', {});
  }
  if (E2E_STATE) E2E_STATE.offersDeclined = (E2E_STATE.offersDeclined || 0) + 1;
  setStatus('Declined');
  renderStateStrip();
}

// The offer will not be sent after all: withdrawn by the other device, or from a device
// that is no longer the one connected.
function withdrawInboundOffer(link, rec, text) {
  if (rec.state !== 'pending' && rec.state !== 'accepted') return;
  const wasPending = rec.state === 'pending';
  rec.state = 'withdrawn';
  rec.offer = null;
  rec.admission = null;
  for (const [fileId, admitted] of link.admittedFiles) {
    if (admitted.offerId === rec.id) link.admittedFiles.delete(fileId);
  }
  if (rec.row) {
    rec.row.setActions([]);
    rec.row.setStatus(wasPending ? 'Withdrawn' : 'Not sent');
    rec.row.setOutcome(text, {});
  }
  addActivity('transfer', 'The files are no longer offered');
  if (E2E_STATE) E2E_STATE.offersWithdrawn = (E2E_STATE.offersWithdrawn || 0) + 1;
  renderStateStrip();
}

// An ABORT for a transfer that is over: the sender withdrawing an offer it made.
export function handleStrayAbort(link, transferId) {
  const transferKey = hexId(transferId);
  const id = link.inboundOfferByTransfer.get(transferKey);
  const rec = id ? link.inboundOffers.get(id) : null;
  if (!rec) {
    link.strayAborts.push(transferKey);
    if (link.strayAborts.length > STRAY_ABORTS_KEPT) link.strayAborts.shift();
    return;
  }
  // An earlier delivery of an offer sent again since: that one is not withdrawn.
  if (rec.transferKey !== transferKey) return;
  withdrawInboundOffer(link, rec, 'The other device cancelled before anything was sent.');
}

// The link dropped: unanswered offers wait for the sender to offer them again.
export function interruptInboundOffers(link) {
  for (const rec of link.inboundOffers.values()) {
    if (rec.state !== 'pending' && rec.state !== 'accepted' && rec.state !== 'declined') continue;
    rec.away = true;
    renderInboundOfferChoices(link, rec);
  }
}

// The connection is back. The other device offers again what it still means to send; an
// offer it does not, it has withdrawn in the meantime.
export function scheduleOfferReaskCheck(link) {
  if (link.offerReaskTimer) clearTimeout(link.offerReaskTimer);
  link.offerReaskTimer = setTimeout(() => {
    link.offerReaskTimer = null;
    if (!link.transportOpen) return;
    for (const rec of link.inboundOffers.values()) {
      if (!rec.away) continue;
      rec.away = false;
      if (rec.state === 'pending' || (rec.state === 'accepted' && rec.row)) {
        withdrawInboundOffer(link, rec, 'The other device did not offer these again after the connection came back.');
      }
    }
  }, OFFER_REASK_MS);
}

// A different device has connected: what the previous one offered is void.
export function settleForeignInboundOffers(link, token) {
  if (!token) return;
  for (const rec of link.inboundOffers.values()) {
    if (rec.peerToken && rec.peerToken !== token) {
      withdrawInboundOffer(link, rec, OFFER_FROM_GONE_TEXT);
    }
  }
}

// Whether this device takes an incoming file: one it accepted as part of an offer (each
// listed file once), or the rest of a file already let in. Without an offer, only when
// this device does not ask first and has chosen where files go, as with an older Atonashi.
export function admitInboundFile(link, { offerId, name, path, size, fileId }) {
  const label = inboundFileName(name, path);
  const previous = fileId ? link.admittedFiles.get(fileId) : null;
  if (previous) {
    return previous.offerId === offerId && previous.name === label && previous.size === size;
  }
  if (offerId) {
    const rec = link.inboundOffers.get(offerId);
    if (!rec || rec.state !== 'accepted' || !rec.admission) return false;
    if (!rec.admission.admit(name, path, size)) return false;
    if (rec.admission.remaining === 0) rec.admission = null;
  } else if (page.askEachBatch || !page.localReady) {
    return false;
  }
  if (fileId) link.admittedFiles.set(fileId, { offerId, name: label, size });
  return true;
}

export function clearOffers(link) {
  for (const offer of link.outboundOffers.values()) settleOutboundOffer(link, offer, 'gone');
  for (const rec of link.inboundOffers.values()) {
    if (rec.row) withdrawInboundOffer(link, rec, OFFER_FROM_GONE_TEXT);
  }
  link.inboundOffers.clear();
  link.inboundOfferByTransfer.clear();
  link.admittedFiles.clear();
  link.strayAborts.length = 0;
  if (link.offerReaskTimer) {
    clearTimeout(link.offerReaskTimer);
    link.offerReaskTimer = null;
  }
  link.legacyRefusalNoticeShown = false;
}
