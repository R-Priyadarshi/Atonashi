/**
 * Takes in what the other device sends: opens it piece by piece, puts it where it goes, and tells the
 * sender how far it has come. inbound-state.js says where the other steps are.
 */

import { AtonashiReceiver } from '../receiver.js';
import { SessionManager } from '../session/SessionManager.js';
import { decryptChunk } from '../crypto.js';
import { RateMeter } from '../tally.js';
import { checkReceivedFile, HEAD_BYTES } from '../file-check.js';
import { E2E_RECV_DELAY_MS } from '../app/address.js';
import { page } from '../app/state.js';
import { E2E_STATE } from '../app/test-state.js';
import { formatBytes } from '../app/format.js';
import { addActivity, setStatus } from '../app/activity.js';
import { updateTransferLedgerTransfer } from '../app/transfer-log.js';
import { receivePace, untilUnpaused } from '../app/progress.js';
import { showNotice } from '../app/guide.js';
import { renderStateStrip } from '../app/dashboard.js';
import { handlePeerProtocolError } from '../app/server-line.js';
import { NOT_TAKEN_TEXT } from '../app/sending.js';
import { VIEW_WORDS, releaseSeenOnce } from '../app/seen-once.js';
import { NotAcceptedError } from '../app/offers.js';
import { FLOW_ACK_EVERY_CHUNKS, FLOW_ACK_EVERY_MS, INLINE_FOLD_BYTES } from './frames.js';
import { VERSIONS_DIFFER } from './ready.js';
import { heldSecret, linkKeying, deriveInboundKey } from './keys.js';
import { peerConfirmsAll, sendFlowAck, sendPeerAbort } from './receipts.js';
import { holdText } from './app-frames.js';
import { releaseInboundAttempt } from './resuming.js';
import { handleStrayAbort, admitInboundFile } from './offering.js';
import { createInbound, cancelInbound, hideInbound, throwIfCancelled } from './inbound-state.js';
import { readMeta } from './inbound-meta.js';
import { settleTarget } from './inbound-target.js';
import { finishInbound, failInbound } from './inbound-end.js';

export function initReceiver(link) {
  if (!link.transport) return;

  // Reset old layers if any (new transport)
  if (link.receiver) {
    link.receiver.destroy();
    link.receiver = null;
  }
  if (link.sessionManager) {
    link.sessionManager.handleClose();
    link.sessionManager.destroy();
    link.sessionManager = null;
  }

  link.receiver = new AtonashiReceiver(link.transport);
  const receiverEpoch = link.linkEpoch;
  link.receiver.onProtocolError = (reason) => {
    // Decoding has stopped for good. Finish the frame that is being handled, then end
    // the connection: transfers would otherwise wait forever on both devices.
    setTimeout(() => {
      if (receiverEpoch === link.linkEpoch) handlePeerProtocolError(reason, link);
    }, 0);
  };

  link.sessionManager = new SessionManager();

  link.receiver.onSessionEvent = (event) => link.sessionManager.handleEvent(event);

  // A transfer this side will not take (a transfer id it has already seen, or too many
  // at once) is aborted so the sender does not wait for it.
  let limitNoticeShown = false;
  link.sessionManager.onRefuse = (transferId, reason) => {
    addActivity('warn', `Did not take a transfer: ${NOT_TAKEN_TEXT[reason]}`);
    if (E2E_STATE) E2E_STATE.refusedInboundCount = (E2E_STATE.refusedInboundCount || 0) + 1;
    sendPeerAbort(link, transferId);
    if (reason === 'connection_limit' && !limitNoticeShown) {
      limitNoticeShown = true;
      showNotice({
        tone: 'warn',
        title: 'This connection has carried as many files as it can',
        text: 'Disconnect and connect again to keep sending. Files already delivered are not affected.',
      });
    }
  };

  link.sessionManager.onSession = (session) => takeIn(link, session);
  link.sessionManager.onStrayAbort = (transferId) => handleStrayAbort(link, transferId);

  link.receiver.start();
}

async function takeIn(link, session) {
  if (E2E_STATE) E2E_STATE.sessionWeakRefs.push(new WeakRef(session));
  // At once: how long this takes tells the other device how long the road is (client/flow.js).
  if (peerConfirmsAll(link) && !link.transport.relay) sendFlowAck(link, session.transferId, 0);

  const transfer = createInbound(link, session);
  if (!openInbound(transfer)) return;
  const confirmRest = () => {
    if (transfer.acks && transfer.chunks > transfer.ackedChunks) confirmChunks(transfer, performance.now());
  };
  link.confirming.add(confirmRest);
  page.liveTransferCount += 1;
  link.ownLiveTransfers += 1;
  renderStateStrip();

  try {
    const keying = linkKeying(link);
    if (keying) {
      transfer.row.setStatus('Preparing');
      transfer.aesKey = await deriveInboundKey(link, keying, session.transferId);
    }
    // Nothing is named or opened before the first chunk, or the end, is here. Deciding any earlier would
    // be deciding before the sender's metadata has arrived, and the file would be saved under a
    // placeholder name.
    const first = await transfer.reader.read();
    throwIfCancelled(transfer);
    await readMeta(transfer);
    introduce(transfer);
    await settleTarget(transfer);
    await takePieces(transfer, first);
    confirmRest();
    await finishInbound(transfer);
  } catch (err) {
    await failInbound(transfer, err);
  } finally {
    // Whatever this attempt leaves behind is in place by now: a continuation may decide.
    releaseInboundAttempt(link, transfer.attempt);
    link.confirming.delete(confirmRest);
    if (transfer.seenOnceReserved) releaseSeenOnce(transfer.seenOnceReserved);
    try { transfer.reader.releaseLock(); } catch {}
    // A paused file keeps the Discard button keepInboundPartial() gave its row.
    if (!transfer.keptAsPartial) transfer.row.setCancel(null);
    page.liveTransferCount = Math.max(0, page.liveTransferCount - 1);
    link.ownLiveTransfers = Math.max(0, link.ownLiveTransfers - 1);
    renderStateStrip();
  }
}

// Whether it is read at all. Nothing comes in from a device that runs another version than this one can
// talk to, or whose join code or invite link is not checked yet.
function openInbound(transfer) {
  const { link, session, row, ledgerTransfer } = transfer;
  const refuse = (why) => {
    updateTransferLedgerTransfer(ledgerTransfer, { state: 'blocked', detail: `Not taken: ${why}` });
    addActivity('warn', `Did not take a transfer: ${why}`);
    sendPeerAbort(link, session.transferId);
    return false;
  };

  if (!link.capabilitiesCompatible) {
    row.reveal();
    row.setStatus('Failed · the two devices run different versions');
    refuse(link.compatibilityReason);
    setStatus(VERSIONS_DIFFER);
    return false;
  }
  const unchecked = heldSecret(link);
  if (unchecked) {
    row.destroy();
    return refuse(unchecked.kind === 'code' ? 'the join code is not checked yet' : 'the invite link is not checked yet');
  }
  const stream = session.getStream();
  if (!stream) {
    row.reveal();
    row.setStatus('Failed');
    updateTransferLedgerTransfer(ledgerTransfer, {
      state: 'aborted',
      detail: 'Could not read what the other device sent',
    });
    addActivity('warn', 'Could not read what the other device sent');
    return false;
  }

  transfer.reader = stream.getReader();
  // The metadata may be here already.
  transfer.meta = session.getMeta();
  session.onMeta = (meta) => { transfer.meta = meta; };
  row.setCancel(() => cancelInbound(transfer), { label: 'Stop' });
  return true;
}

// Once its metadata has said what it is. An offer is a question for this device and no transfer, and a
// file is taken only as part of a batch this device accepted.
function introduce(transfer) {
  const { link, row, kind, resumeFields } = transfer;
  if (kind === 'offer') {
    hideInbound(transfer);
    return;
  }
  row.reveal();
  if (kind === 'view') row.setTitle(VIEW_WORDS[transfer.viewHint].waiting, { ours: true });
  if (kind === 'file' && !admitInboundFile(link, {
    offerId: transfer.fileOfferId,
    name: transfer.fileName,
    path: transfer.filePath,
    size: transfer.totalExpected,
    fileId: resumeFields ? resumeFields.fileId : '',
  })) {
    throw new NotAcceptedError();
  }
}

// One piece after the other, from the one that was read already, until there is none left or the person
// stops it.
async function takePieces(transfer, first) {
  const { link, session, reader, row, aesKey, kind, baseOffset, totalExpected } = transfer;
  const isFile = kind === 'file';
  const testMode = transfer.sinkMode === 'discard' ? ' · test mode' : '';
  const percent = () => (totalExpected > 0
    ? Math.min(100, Math.floor(((baseOffset + transfer.bytes) / totalExpected) * 100))
    : 0);
  const showStatus = (held) => row.setStatus(`${held || 'Receiving'} · ${percent()}%${testMode}`);

  // Held on either device, the row says why. A message, an offer or something to be seen once is never
  // held.
  const showHold = () => {
    if (transfer.cancelled) return;
    const held = holdText(link);
    showStatus(held);
    if (held) row.setSpeed('');
  };
  if (isFile) {
    link.holdWatchers.add(showHold);
    if (holdText(link)) showHold();
  }

  const showMoved = createReadout(transfer);
  let shownPct = null;
  let index = 0;
  try {
    for (let next = first; !next.done && !transfer.cancelled; next = await reader.read()) {
      let piece = next.value instanceof Uint8Array ? next.value : new Uint8Array(next.value);
      if (aesKey) piece = await decryptChunk(aesKey, session.transferId, index++, piece);
      transfer.bytes += piece.byteLength;
      const now = performance.now();
      showMoved(now, piece.byteLength);

      // From its first bytes on, what the file really is.
      if (isFile && baseOffset === 0 && transfer.disguise === undefined) {
        transfer.disguise = checkReceivedFile(transfer.fileName, piece.subarray(0, HEAD_BYTES));
      }
      await putAway(transfer, piece);

      if (totalExpected > 0) {
        const pct = percent();
        // A message goes in one piece, so its row has no bar.
        if (kind !== 'text') row.setProgress(pct);
        if (pct !== shownPct) showStatus(isFile && holdText(link));
        shownPct = pct;
      }

      // A device that is slow to store what it gets, for the tests. Where the sender keeps to what this
      // side has taken in, it slows down; otherwise the queue here runs over and the transfer ends.
      if (E2E_RECV_DELAY_MS > 0 && !transfer.alreadyComplete) await sleep(E2E_RECV_DELAY_MS);

      transfer.chunks += 1;
      const every = transfer.relay && !link.pageBeside ? FLOW_ACK_EVERY_CHUNKS : 1;
      if (transfer.acks && (transfer.chunks - transfer.ackedChunks >= every || now - transfer.lastAckAt >= FLOW_ACK_EVERY_MS)) {
        confirmChunks(transfer, now);
      }
      if (transfer.acks && isFile) await keepPace(reader, piece.byteLength);
    }
  } finally {
    // What the row says from here on is how it ended.
    link.holdWatchers.delete(showHold);
  }
}

// Shows how much has come, and how fast.
function createReadout(transfer) {
  const { row, ledgerTransfer, baseOffset, kind } = transfer;
  const meter = new RateMeter();
  let speedShownAt = 0;
  return (now, more) => {
    const { bytes } = transfer;
    row.setBytes(baseOffset + bytes);
    updateTransferLedgerTransfer(ledgerTransfer, { bytes: baseOffset + bytes, state: 'receiving' });
    if (now - speedShownAt >= 250) {
      speedShownAt = now;
      meter.sample(now, bytes);
      const bps = meter.rate();
      if (bps > 0) row.setSpeed(`${formatBytes(bps)}/s`);
    }
    if (!E2E_STATE || kind === 'offer') return;
    E2E_STATE.recvBytes = bytes;
    E2E_STATE.recvTotalBytes += more;
  };
}

// A piece goes where the transfer goes. In test mode that is nowhere.
async function putAway(transfer, piece) {
  const { inline, memorySink, writable } = transfer;
  if (!inline) {
    // Throws DownloadBudgetExceededError once all that is held here reaches its limit.
    if (memorySink) memorySink.write(piece);
    else if (writable) await writable.write(piece);
    return;
  }
  if (transfer.bytes > inline.limit) throw new Error(inline.tooLong);
  inline.parts.push(piece);
  inline.pending += piece.byteLength;
  // A video to be seen once can be large: what came is handed to the browser as a Blob every few
  // megabytes, so the page itself holds only the newest part.
  if (inline.pending < INLINE_FOLD_BYTES) return;
  inline.parts = [new Blob(inline.parts)];
  inline.pending = 0;
}

function confirmChunks(transfer, now) {
  transfer.ackedChunks = transfer.chunks;
  transfer.lastAckAt = now;
  sendFlowAck(transfer.link, transfer.session.transferId, transfer.chunks);
}

// The speed limit, and a pause on this device, slow down what this side takes in, and the flow window
// carries that back to the sender. Without the window the sender would not slow down, and the queue here
// would run over.
async function keepPace(reader, taken) {
  const wait = receivePace.delay(taken);
  if (wait > 0) await sleep(wait);
  const held = untilUnpaused();
  // Stopped or cut off while paused: the next read says which.
  if (held) await Promise.race([held, reader.closed.then(() => {}, () => {})]);
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
