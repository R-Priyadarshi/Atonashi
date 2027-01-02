/**
 * Takes in a file: opens it piece by piece, writes it where the person chose, and confirms what has
 * arrived.
 */

import { AtonashiReceiver } from '../receiver.js';
import { SessionManager } from '../session/SessionManager.js';
import { decryptChunk, decryptMeta } from '../crypto.js';
import { isFileId, readResumeFields, planInboundResume } from '../resume.js';
import { readRunFields, RateMeter } from '../tally.js';
import { readOffer, OFFER_MAX_BYTES } from '../offer.js';
import { checkReceivedFile, HEAD_BYTES } from '../file-check.js';
import { DownloadBudgetExceededError, MemoryDownloadSink } from '../download-sink.js';
import { IS_E2E, E2E_RECV_DELAY_MS } from '../app/address.js';
import { downloadBudget, page } from '../app/state.js';
import { E2E_STATE } from '../app/test-state.js';
import {
  _dec, formatBytes, sanitizeFileName, sanitizeRelativeTransferPath, getTransferPathBasename, hexId,
} from '../app/format.js';
import { addActivity, setStatus } from '../app/activity.js';
import {
  createTransferLedgerEntry, createTransferLedgerTransfer, updateTransferLedgerTransfer,
  dropTransferLedgerEntry,
} from '../app/transfer-log.js';
import { receivePace, untilUnpaused, joinInboundRun } from '../app/progress.js';
import { showNotice } from '../app/guide.js';
import { renderStateStrip } from '../app/dashboard.js';
import {
  getReceiveDestinationState, buildReceiveDestinationPath, RECEIVE_DOWNLOAD_TEXT, RECEIVE_TEST_TEXT,
  describeReceiveDestination, resolveReceiveWriteTargetExclusive, removeUnfinishedReceiveFile,
  offerHeldDownload, DOWNLOAD_STARTED_TEXT,
} from '../app/receiving.js';
import { holdForZip } from '../app/zip-batch.js';
import { addTransferRow } from '../app/transfer-row.js';
import { warnDisguised } from '../app/arrivals.js';
import { handlePeerProtocolError } from '../app/server-line.js';
import { NOT_TAKEN_TEXT } from '../app/sending.js';
import {
  VIEW_LIMITS, VIEW_WORDS, reserveSeenOnce, releaseSeenOnce, VIEW_LEDGER_TITLES, readShown,
  offerSeenOnce,
} from '../app/seen-once.js';
import {
  NotAcceptedError, ResumeRefusedError, SILENT_ROW, isLinkLossError,
} from '../app/offers.js';
import { showReceivedMessage } from '../app/messages.js';
import {
  META_FLAG_ENCRYPTED, FLOW_ACK_EVERY_CHUNKS, FLOW_ACK_EVERY_MS, TEXT_MAX_BYTES, INLINE_FOLD_BYTES,
  canPreview,
} from './frames.js';
import { VERSIONS_DIFFER } from './ready.js';
import { heldSecret, linkKeying, deriveInboundKey } from './keys.js';
import { watchFingerprint, fingerprintOwn } from './fingerprint-exchange.js';
import {
  peerSupportsFlowControl, peerConfirmsAll, sendFlowAck, sendPeerAbort, sendReceipt,
} from './receipts.js';
import { holdText } from './app-frames.js';
import {
  keepInboundPartial, takeInboundPartial, discardInboundPartial, rememberCompletedFile,
  getCompletedFile, claimInboundAttempt, releaseInboundAttempt,
} from './resuming.js';
import {
  peerSupportsOffers, receiveOffer, handleStrayAbort, admitInboundFile,
} from './offering.js';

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

  link.sessionManager.onSession = (session) => {
    handleIncomingSession(link, session);
  };
  link.sessionManager.onStrayAbort = (transferId) => handleStrayAbort(link, transferId);

  link.receiver.start();
}

async function handleIncomingSession(link, session) {
  if (IS_E2E && E2E_STATE && Array.isArray(E2E_STATE.sessionWeakRefs) && typeof WeakRef !== 'undefined') {
    try { E2E_STATE.sessionWeakRefs.push(new WeakRef(session)); } catch {}
  }

  const id = hexId(session.transferId);
  // At once: how long this takes tells the other device how long the road is (client/flow.js).
  if (peerConfirmsAll(link) && !link.transport.relay) sendFlowAck(link, session.transferId, 0);

  // Shown once its metadata says what it is: an offer gets no row of its own.
  let row = addTransferRow({
    direction: 'in',
    title: id,
    hidden: true,
    device: link,
  });
  const ledgerEntry = createTransferLedgerEntry({
    direction: 'in',
    source: 'incoming',
    count: 1,
    totalBytes: 0,
    title: id.slice(0, 8),
    detail: 'Waiting for its name and size',
  });
  let ledgerTransfer = createTransferLedgerTransfer(ledgerEntry, {
    title: id.slice(0, 8),
    totalBytes: 0,
    state: 'receiving',
  });
  row.setStatus('Receiving');
  const { mode } = getReceiveDestinationState();
  row.setOutcome(describeReceiveDestination(), { warn: mode === 'discard', ok: mode === 'saved', named: mode === 'saved' });
  // What the lists call it: its name, once that is known.
  const nameNow = () => (ledgerTransfer ? ledgerTransfer.title : id.slice(0, 8));

  if (!link.capabilitiesCompatible) {
    row.reveal();
    row.setStatus('Failed · the two devices run different versions');
    updateTransferLedgerTransfer(ledgerTransfer, {
      state: 'blocked',
      detail: `Not taken: ${link.compatibilityReason}`,
    });
    addActivity('warn', `Did not take a transfer: ${link.compatibilityReason}`);
    setStatus(VERSIONS_DIFFER);
    sendPeerAbort(link, session.transferId);
    return;
  }

  // Nothing comes in from a device whose join code or invite link is not checked yet.
  const unchecked = heldSecret(link);
  if (unchecked) {
    const why = unchecked.kind === 'code' ? 'the join code is not checked yet' : 'the invite link is not checked yet';
    row.destroy();
    updateTransferLedgerTransfer(ledgerTransfer, {
      state: 'blocked',
      detail: `Not taken: ${why}`,
    });
    addActivity('warn', `Did not take a transfer: ${why}`);
    sendPeerAbort(link, session.transferId);
    return;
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
    return;
  }

  let cancelled = false;
  let bytes = 0;
  let expectedBytes = null;
  let lastPct = null;
  const speedMeter = new RateMeter();
  let lastSpeedTs = 0;

  const reader = stream.getReader();
  let writable = null;
  let discard = false;
  let aesKey = null;
  let chunkIndex = 0;
  // Tell the sender how far this side has actually consumed, but
  // only if it advertised support (an older peer would reject the frame type).
  const ackFlow = peerSupportsFlowControl(link);
  const { relay } = link.transport;
  let consumedChunks = 0;
  let ackedChunks = 0;
  let lastAckTs = 0;
  const ackConsumed = (now) => {
    ackedChunks = consumedChunks;
    lastAckTs = now;
    sendFlowAck(link, session.transferId, consumedChunks);
  };
  const ackAll = () => { if (ackFlow && consumedChunks > ackedChunks) ackConsumed(performance.now()); };
  link.confirming.add(ackAll);

  let abortSignaled = false;
  const signalAbortOnce = () => {
    if (abortSignaled) return;
    abortSignaled = true;
    sendPeerAbort(link, session.transferId);
    addActivity('warn', `Told the other device to stop sending ${nameNow()}`);
  };

  const DEFAULT_NAME = `atonashi-${id}.bin`;
  let saveName = DEFAULT_NAME;
  let saveRelativePath = '';
  let outputName = saveName;
  let outputRelativePath = '';
  let metaType = '';
  let memorySink = null;
  let sinkMode = 'discard'; // 'folder' | 'download' | 'discard' | 'text'

  let metaEvent = null;
  // The file this transfer created in the receive folder, until it is complete.
  let createdTarget = null;

  // Which file this is, and where this transfer starts in it.
  let resumeFields = null;
  // The run this file belongs to, as the sender stated it (client/tally.js).
  let metaRun = null;
  // A message is collected here and shown, never written anywhere. So
  // is an offer, which is then asked about.
  let isText = false;
  let offerKind = false;
  let offerId = '';
  // A message to read once, or a photo to see once, and the bytes held for it.
  let textOnce = false;
  let isSeenOnce = false;
  // What the sender says it is, for its row while it arrives; the bytes decide.
  let viewHint = 'photo';
  let seenOnceReserved = 0;
  let seenOnceKept = false;
  // What the file really is, from its name and first bytes (client/file-check.js).
  let disguise = null;
  let disguiseChecked = false;
  let inlineParts = null;
  let inlinePending = 0;
  let inlineLimit = 0;
  let inlineError = '';
  // What a file's metadata says it is, and the offer it was accepted under.
  let fileName = null;
  let filePath = null;
  let fileOfferId = '';
  // The file this transfer saved in the receive folder, for its thumbnail.
  let savedFileHandle = null;
  let baseOffset = 0;
  let totalExpected = null;
  let targetReady = false;
  let keptAsPartial = false;
  let alreadyComplete = null;
  let inboundAttempt = null;
  // Shows a pause on this file's row while it is coming in.
  let showHold = null;
  const sessionEpochAtStart = page.sessionEpoch;

  // At most one receipt per transfer: the receipt has a single nonce under the transfer
  // key, so a second one with different content would reuse it.
  let receiptSent = false;
  const sendReceiptOnce = (details) => {
    if (receiptSent) return Promise.resolve();
    receiptSent = true;
    return sendReceipt(link, session.transferId, { aesKey, ...details });
  };

  /**
   * Read the sender's metadata (name, folder path, size, type). Called once, when the
   * first CHUNK or END has arrived: the sender puts META between START and the first
   * CHUNK, so it is here by then if it exists at all.
   *
   * With a passphrase the metadata is not optional. It is the only authenticated
   * statement of how long the file is, and without it nothing would notice a transfer
   * that was cut short on the way.
   */
  async function applyMeta() {
    const mustBeAuthentic = !!aesKey;

    if (!metaEvent) {
      if (mustBeAuthentic) throw new Error('Encrypted transfer arrived without metadata');
      return;
    }

    const flags = (metaEvent.flags || 0) & 0xff;
    const encrypted = (flags & META_FLAG_ENCRYPTED) !== 0;

    let payload = metaEvent.meta;
    if (!(payload instanceof Uint8Array)) {
      if (mustBeAuthentic) throw new Error('Encrypted transfer arrived without metadata');
      return;
    }

    if (encrypted && !aesKey) throw new Error('Encrypted transfer requires passphrase');
    if (!encrypted && aesKey) throw new Error('Unencrypted metadata on an encrypted transfer');
    if (encrypted) payload = await decryptMeta(aesKey, session.transferId, flags, payload);

    let obj = null;
    try {
      obj = JSON.parse(_dec.decode(payload));
    } catch {
      obj = null;
    }

    if (!obj || typeof obj !== 'object' || obj.v !== 1) {
      if (mustBeAuthentic) throw new Error('Encrypted transfer metadata is unreadable');
      return;
    }

    const safePath = sanitizeRelativeTransferPath(obj.path);
    const safeName = sanitizeFileName(obj.name);
    const displayName = safePath || safeName;
    if (displayName) {
      row.setTitle(displayName);
      ledgerEntry.title = displayName;
      updateTransferLedgerTransfer(ledgerTransfer, {
        title: displayName,
        detail: `Receiving ${displayName}`,
      });
      if (E2E_STATE) E2E_STATE.recvTitle = displayName;
      if (IS_E2E && E2E_STATE && Array.isArray(E2E_STATE.recvTitles)) {
        E2E_STATE.recvTitles.push(displayName);
      }
    }

    if (safePath) {
      saveRelativePath = safePath;
      const baseName = getTransferPathBasename(safePath);
      if (baseName) saveName = baseName;
    }

    if (safeName) saveName = safeName;

    if (Number.isSafeInteger(obj.size) && obj.size >= 0) {
      expectedBytes = obj.size;
      updateTransferLedgerTransfer(ledgerTransfer, {
        totalBytes: expectedBytes,
      });
    }

    if (mustBeAuthentic && expectedBytes === null) {
      throw new Error('Encrypted transfer metadata does not state the file size');
    }

    if (typeof obj.type === 'string') {
      // Only used to label a download-mode Blob; never trusted beyond that.
      const t = obj.type.trim().toLowerCase();
      if (/^[a-z0-9][a-z0-9.+-]{0,60}\/[a-z0-9][a-z0-9.+-]{0,60}$/.test(t)) metaType = t;
    }

    // Throws if the resume fields contradict each other or the stated size.
    resumeFields = readResumeFields(obj, expectedBytes);
    metaRun = readRunFields(obj);

    // A message joins no run and is never continued after a drop.
    if (obj.kind === 'text') {
      if (expectedBytes === null || expectedBytes > TEXT_MAX_BYTES) throw new Error('Message too long');
      isText = true;
      textOnce = obj.once === true;
      row.setTitle('Message', { ours: true });
      ledgerEntry.source = 'text';
      ledgerEntry.title = 'Message';
      updateTransferLedgerTransfer(ledgerTransfer, { ours: true, title: 'Message' });
      resumeFields = null;
      metaRun = null;
    } else if (obj.kind === 'view') {
      // A photo to see once, held in this tab until it is seen, and only so much.
      // Or a video, a recording or a text.
      if (VIEW_LIMITS[obj.show]) viewHint = obj.show;
      if (expectedBytes === null || expectedBytes > VIEW_LIMITS[viewHint]) throw new Error('Too large to see once');
      if (!reserveSeenOnce(expectedBytes)) throw new Error('Too much waiting to be seen');
      seenOnceReserved = expectedBytes;
      isSeenOnce = true;
      ledgerEntry.title = VIEW_LEDGER_TITLES[viewHint];
      updateTransferLedgerTransfer(ledgerTransfer, { ours: true, title: VIEW_LEDGER_TITLES[viewHint] });
      resumeFields = null;
      metaRun = null;
    } else if (obj.kind === 'offer') {
      // Neither does an offer.
      offerKind = true;
      if (!isFileId(obj.offer) || expectedBytes === null || expectedBytes > OFFER_MAX_BYTES) throw new Error('Offer unreadable');
      offerId = obj.offer;
      resumeFields = null;
      metaRun = null;
    } else {
      fileName = obj.name;
      filePath = obj.path;
      fileOfferId = isFileId(obj.offer) ? obj.offer : '';
    }
  }

  session.onMeta = (e) => {
    metaEvent = e;
  };

  // META can arrive before app wiring attaches the callback.
  try {
    if (!metaEvent && session && typeof session.getMeta === 'function') {
      metaEvent = session.getMeta();
    }
  } catch {}

  const onInboundCancel = () => {
    cancelled = true;
    row.setStatus('Stopping');
    updateTransferLedgerTransfer(ledgerTransfer, {
      state: 'cancelling',
      detail: `Cancelling ${nameNow()}`,
    });
    signalAbortOnce();
    try {
      if (writable) writable.abort();
    } catch {}
    try {
      const p = reader.cancel();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {}
  };
  row.setCancel(onInboundCancel, { label: 'Stop' });

  page.liveTransferCount += 1;
  link.ownLiveTransfers += 1;
  renderStateStrip();

  try {
    const keying = linkKeying(link);
    if (keying) {
      row.setStatus('Preparing');
      aesKey = await deriveInboundKey(link, keying, session.transferId);
    }

    // Nothing is named or opened before the first CHUNK (or END) is here. Deciding any
    // earlier would be deciding before the sender's metadata has arrived, and the file
    // would be saved under a placeholder name.
    let next = await reader.read();
    if (cancelled) throw new Error('cancelled');
    await applyMeta();

    if (offerKind) {
      // An offer is a question for this device, not a transfer.
      row.destroy();
      dropTransferLedgerEntry(ledgerEntry);
      row = SILENT_ROW;
      ledgerTransfer = null;
    } else {
      row.reveal();
      // A file is taken only as part of a batch this device accepted.
      const wholeSize = resumeFields && Number.isSafeInteger(resumeFields.total) ? resumeFields.total : expectedBytes;
      if (isSeenOnce) row.setTitle(VIEW_WORDS[viewHint].waiting, { ours: true });
      if (!isText && !isSeenOnce && !admitInboundFile(link, {
        offerId: fileOfferId,
        name: fileName,
        path: filePath,
        size: wholeSize,
        fileId: resumeFields ? resumeFields.fileId : '',
      })) {
        throw new NotAcceptedError();
      }
    }

    // An earlier attempt at this same file may still be finishing here. Let it,
    // before deciding what this transfer is: decided any sooner, a continuation would be
    // refused, or saved as a second copy, while the first attempt completes the file.
    if (resumeFields) {
      inboundAttempt = await claimInboundAttempt(link, resumeFields.fileId);
      if (cancelled) throw new Error('cancelled');
      if (!inboundAttempt) throw new ResumeRefusedError();
    }

    // The rest of a file that was cut off, a file this device already has, or
    // a new file (client/resume.js).
    const resumePlan = planInboundResume(resumeFields, {
      partial: resumeFields ? (link.inboundPartials.get(resumeFields.fileId) || null) : null,
      completed: resumeFields ? getCompletedFile(link, resumeFields.fileId) : null,
    });
    totalExpected = resumeFields && Number.isSafeInteger(resumeFields.total)
      ? resumeFields.total
      : expectedBytes;

    if (resumePlan.action === 'refuse') {
      if (resumePlan.dropPartial) {
        await discardInboundPartial(link, link.inboundPartials.get(resumeFields.fileId), 'replaced');
      }
      throw new ResumeRefusedError();
    }

    if (resumePlan.action === 'already') {
      // Completed here before the link dropped; the confirmation was lost with it. Take
      // the bytes without keeping them and confirm again.
      alreadyComplete = getCompletedFile(link, resumeFields.fileId);
      row.destroy();
      dropTransferLedgerEntry(ledgerEntry);
      row = SILENT_ROW;
      ledgerTransfer = null;
      discard = true;
      sinkMode = 'discard';
      targetReady = true;
      joinInboundRun(null, metaRun);
    } else if (resumePlan.action === 'resume') {
      const partial = takeInboundPartial(link, resumeFields.fileId);
      row.destroy();
      dropTransferLedgerEntry(ledgerEntry);
      row = partial.row;
      ledgerTransfer = partial.ledgerTransfer;
      joinInboundRun(ledgerTransfer, metaRun, resumeFields.fileId);
      row.setCancel(onInboundCancel, { label: 'Stop' });
      sinkMode = partial.sinkMode;
      discard = partial.discard;
      writable = partial.writable;
      memorySink = partial.memorySink;
      createdTarget = partial.createdTarget;
      savedFileHandle = createdTarget ? createdTarget.fileHandle || null : null;
      outputName = partial.outputName;
      outputRelativePath = partial.outputRelativePath;
      if (partial.metaType) metaType = partial.metaType;
      baseOffset = resumePlan.offset;
      // The sender continues from the last point it knows was stored, which can be a
      // little before what arrived here: everything after it is written again.
      if (writable) await writable.seek(baseOffset);
      if (memorySink) memorySink.truncate(baseOffset);
      targetReady = true;
      const pct = totalExpected > 0 ? Math.floor((baseOffset / totalExpected) * 100) : 0;
      row.setStatus(`Continuing from ${pct}%`);
      row.setOutcome('Continuing after the connection came back.', {});
      updateTransferLedgerTransfer(ledgerTransfer, {
        state: 'receiving',
        detail: `Resumed at ${formatBytes(baseOffset)}`,
      });
      addActivity('transfer', `Continuing to receive ${outputRelativePath || outputName}, from ${formatBytes(baseOffset)}`);
      if (E2E_STATE) {
        E2E_STATE.resumedInboundCount = (E2E_STATE.resumedInboundCount || 0) + 1;
        E2E_STATE.lastResumeOffset = baseOffset;
        E2E_STATE.recvBytes = 0;
      }
    } else {
      joinInboundRun(ledgerTransfer, metaRun, resumeFields ? resumeFields.fileId : '');
      if (resumeFields && !isText && !offerKind) watchFingerprint(link, resumeFields.fileId, row);
      outputName = saveName || DEFAULT_NAME;
      outputRelativePath = saveRelativePath || outputName;
      if (!isText && !offerKind && !isSeenOnce) addActivity('transfer', `Receiving: ${outputRelativePath}`);

      if (isText || offerKind || isSeenOnce) {
        // Shown whatever this device chose for files: nothing is saved.
        inlineParts = [];
        // A photo to see once holds no more than it said it would: that is what was set aside.
        inlineLimit = isText ? TEXT_MAX_BYTES : (isSeenOnce ? seenOnceReserved : OFFER_MAX_BYTES);
        inlineError = isText ? 'Message too long' : (isSeenOnce ? 'Too large to see once' : 'Offer unreadable');
        sinkMode = isText ? 'text' : (isSeenOnce ? 'view' : 'offer');
        row.setStatus('Receiving');
        updateTransferLedgerTransfer(ledgerTransfer, {
          state: 'receiving',
          detail: isSeenOnce ? `Receiving: ${VIEW_LEDGER_TITLES[viewHint]}` : 'Receiving a message',
        });
      } else if (page.receiveDirHandle && typeof page.receiveDirHandle.getFileHandle === 'function') {
        const target = await resolveReceiveWriteTargetExclusive(page.receiveDirHandle, id, {
          relativePath: saveRelativePath,
          fallbackName: saveName || DEFAULT_NAME,
        });
        createdTarget = target;
        outputName = target.fileName;
        outputRelativePath = target.savedRelativePath || target.fileName;
        const fileHandle = target.fileHandle;
        savedFileHandle = fileHandle;
        writable = await fileHandle.createWritable();
        row.setTitle(outputRelativePath);
        row.setStatus('Receiving');
        row.setOutcome(`Saving to ${buildReceiveDestinationPath(outputRelativePath)}`, { ok: true, named: true });
        updateTransferLedgerTransfer(ledgerTransfer, {
          title: outputRelativePath,
          state: 'receiving',
          detail: `Saving into ${buildReceiveDestinationPath(outputRelativePath)}`,
        });
        sinkMode = 'folder';
      } else if (page.receiveSinkMode === 'download') {
        // Download mode: collect in bounded memory, then hand the browser a file.
        sinkMode = 'download';
        if (Number.isFinite(expectedBytes) && expectedBytes > 0 && !downloadBudget.canHold(expectedBytes)) {
          throw new DownloadBudgetExceededError(downloadBudget.limitBytes);
        }
        memorySink = new MemoryDownloadSink(downloadBudget);
        row.setTitle(outputRelativePath || outputName);
        row.setStatus('Receiving');
        row.setOutcome(RECEIVE_DOWNLOAD_TEXT, {});
        updateTransferLedgerTransfer(ledgerTransfer, {
          title: outputRelativePath || outputName,
          state: 'receiving',
          detail: `Receiving ${outputRelativePath || outputName} for download`,
        });
      } else {
        discard = true;
        sinkMode = 'discard';
        row.setTitle(outputRelativePath || outputName);
        row.setStatus('Receiving · test mode');
        row.setOutcome(RECEIVE_TEST_TEXT, { warn: true });
        updateTransferLedgerTransfer(ledgerTransfer, {
          title: outputRelativePath || outputName,
          state: 'receiving',
          detail: `Discarding ${outputRelativePath || outputName} after verification`,
        });
      }
      targetReady = true;
    }

    const modeNote = sinkMode !== 'download' && discard ? ' · test mode' : '';

    // Held on either device, the row says why. A message, an offer or a photo to
    // see once is never held.
    const holdable = !inlineParts;
    if (holdable) {
      showHold = () => {
        if (cancelled) return;
        const by = holdText(link);
        const pct = totalExpected > 0 ? Math.min(100, Math.floor(((baseOffset + bytes) / totalExpected) * 100)) : 0;
        row.setStatus(`${by || 'Receiving'} · ${pct}%${modeNote}`);
        if (by) row.setSpeed('');
      };
      link.holdWatchers.add(showHold);
      if (holdText(link)) showHold();
    }

    while (true) {
      const { done, value } = next;
      if (done) break;
      if (cancelled) break;

      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      let out = chunk;
      if (aesKey) {
        out = await decryptChunk(aesKey, session.transferId, chunkIndex, chunk);
        chunkIndex++;
      }

      bytes += out.byteLength;
      row.setBytes(baseOffset + bytes);
      updateTransferLedgerTransfer(ledgerTransfer, {
        bytes: baseOffset + bytes,
        state: 'receiving',
      });
      if (E2E_STATE && !offerKind) E2E_STATE.recvBytes = bytes;
      if (IS_E2E && E2E_STATE && !offerKind) E2E_STATE.recvTotalBytes += out.byteLength;

      const now = performance.now();
      if (now - lastSpeedTs >= 250) {
        lastSpeedTs = now;
        speedMeter.sample(now, bytes);
        const bps = speedMeter.rate();
        if (bps > 0) row.setSpeed(`${formatBytes(bps)}/s`);
      }

      // From its first bytes on, what the file really is.
      if (!disguiseChecked && !inlineParts && baseOffset === 0) {
        disguiseChecked = true;
        disguise = checkReceivedFile(fileName, out.subarray(0, HEAD_BYTES));
      }

      if (inlineParts) {
        if (bytes > inlineLimit) throw new Error(inlineError);
        inlineParts.push(out);
        // A video to see once can be large: what came is handed to the browser as a Blob
        // every few megabytes, so the page itself holds only the newest part.
        inlinePending += out.byteLength;
        if (inlinePending >= INLINE_FOLD_BYTES) {
          inlineParts = [new Blob(inlineParts)];
          inlinePending = 0;
        }
      } else if (memorySink) {
        // Throws DownloadBudgetExceededError once the shared limit is hit.
        memorySink.write(out);
      } else if (!discard && writable) {
        await writable.write(out);
      }

      if (totalExpected && totalExpected > 0) {
        const pct = Math.min(100, Math.floor(((baseOffset + bytes) / totalExpected) * 100));
        if (!isText) row.setProgress(pct);
        if (pct !== lastPct) {
          lastPct = pct;
          row.setStatus(`${(holdable && holdText(link)) || 'Receiving'} · ${pct}%${modeNote}`);
        }
      }

      if (IS_E2E && E2E_RECV_DELAY_MS > 0 && !alreadyComplete) {
        // Test-only slow consumer simulation. With flow control negotiated the
        // sender is paced to this rate; without it the bounded receive queue
        // overflows and the transfer aborts by design.
        await new Promise((r) => setTimeout(r, E2E_RECV_DELAY_MS));
      }

      consumedChunks++;
      const ackEvery = relay && !link.pageBeside ? FLOW_ACK_EVERY_CHUNKS : 1;
      if (ackFlow && (consumedChunks - ackedChunks >= ackEvery || now - lastAckTs >= FLOW_ACK_EVERY_MS)) {
        ackConsumed(now);
      }

      // The speed limit, and a pause on this device, slow down what this side
      // takes in, and the flow window carries that back to the sender. Without the window
      // the sender would not slow down and the receive queue would overflow.
      if (ackFlow && holdable) {
        const wait = receivePace.delay(out.byteLength);
        if (wait > 0) await new Promise((resolve) => { setTimeout(resolve, wait); });
        const held = untilUnpaused();
        // Stopped or cut off while paused: the read below says which.
        if (held) await Promise.race([held, reader.closed.then(() => {}, () => {})]);
      }

      next = await reader.read();
    }
    ackAll();
    // Nothing more comes in: what the row says from here on is how it ended.
    if (showHold) link.holdWatchers.delete(showHold);

    // The sender said how long the file is. Anything else is not the file: keep nothing.
    if (!cancelled && expectedBytes !== null && bytes !== expectedBytes) {
      throw new Error(`Incomplete transfer: received ${bytes} of ${expectedBytes} bytes`);
    }

    if (writable && !cancelled) {
      await writable.close();
      writable = null;
      createdTarget = null;
    }

    if (cancelled) {
      if (memorySink) {
        memorySink.abort();
        memorySink = null;
      }
      if (writable) {
        try { await writable.abort(); } catch {}
        writable = null;
      }
      await removeUnfinishedReceiveFile(createdTarget);
      createdTarget = null;
      row.setStatus('Stopped');
      row.setProgress(-1);
      row.setSpeed('');
      row.setOutcome('Stopped before the file was complete. Nothing partial was kept.', { warn: true });
      addActivity('warn', `Stopped: ${nameNow()}`);
      updateTransferLedgerTransfer(ledgerTransfer, {
        bytes: baseOffset + bytes,
        state: 'cancelled',
        detail: `Cancelled ${nameNow()}`,
      });
      return;
    }

    if (alreadyComplete) {
      sendReceiptOnce({ status: 'ok', sink: alreadyComplete.sink, bytes }).catch(() => {});
      addActivity('receipt', 'Confirmed again a file that was already complete');
      return;
    }

    if (offerKind) {
      const offer = readOffer(new Uint8Array(await new Blob(inlineParts).arrayBuffer()));
      inlineParts = null;
      receiveOffer(link, offerId, offer, id, sendReceiptOnce);
      return;
    }

    if (isSeenOnce) {
      const blob = new Blob(inlineParts);
      inlineParts = null;
      // Only what this page can show is shown, whatever it was called: the bytes decide.
      const shown = await readShown(blob, viewHint);
      if (!shown) throw new Error('Not something that can be shown');
      seenOnceKept = true;
      offerSeenOnce(row, { ...shown, bytes: seenOnceReserved });
      row.setProgress(100);
      row.setSpeed('');
      updateTransferLedgerTransfer(ledgerTransfer, {
        bytes,
        state: 'received-text',
        detail: VIEW_LEDGER_TITLES[shown.kind],
      });
      addActivity('transfer', `Received: ${VIEW_LEDGER_TITLES[shown.kind]} (${formatBytes(bytes)})`);
      page.sessionFinishedTransfers += 1;
      sendReceiptOnce({ status: 'ok', sink: 'shown', bytes }).catch(() => {});
      return;
    }

    if (isText) {
      const text = await new Blob(inlineParts).text();
      inlineParts = null;
      if (textOnce) offerSeenOnce(row, { kind: 'message', text, bytes: 0 });
      else showReceivedMessage(row, text);
      row.setSpeed('');
      updateTransferLedgerTransfer(ledgerTransfer, {
        bytes,
        state: 'received-text',
        detail: textOnce ? 'Message to read once' : 'Message shown',
      });
      addActivity('transfer', `Received a message (${formatBytes(bytes)})`);
      page.sessionFinishedTransfers += 1;
      sendReceiptOnce({ status: 'ok', sink: 'shown', bytes }).catch(() => {});
      if (E2E_STATE && !textOnce) E2E_STATE.receivedMessages = [...(E2E_STATE.receivedMessages || []), text];
      return;
    }

    // An empty file, or one that continued after a drop: its name says what it can.
    if (!disguiseChecked) disguise = checkReceivedFile(fileName);
    const finalLabel = outputRelativePath || outputName;
    const receiptSink = sinkMode === 'download' ? 'download' : (discard ? 'discarded' : 'saved');
    let outcomeText = discard ? 'Checked, not kept' : `Saved to ${buildReceiveDestinationPath(finalLabel)}`;

    if (sinkMode === 'download') {
      const held = memorySink.finish(metaType);
      memorySink = null;
      const downloadName = sanitizeFileName(getTransferPathBasename(finalLabel) || finalLabel) || DEFAULT_NAME;
      if (resumeFields) fingerprintOwn(link, resumeFields.fileId, held.blob);
      // A file that is not what its name says is never zipped: it waits for
      // "Save anyway" on its own row.
      if (!disguise && holdForZip(metaRun, { path: finalLabel, name: downloadName, held, row })) {
        if (canPreview(metaType, bytes)) row.setThumbnail(held.blob);
        outcomeText = 'Goes into one zip';
      } else {
        const offered = offerHeldDownload(row, held, downloadName, { hold: !!disguise });
        if (!offered) throw new Error('Could not hand the file to the browser');
        if (canPreview(metaType, bytes)) row.setThumbnail(offered.url);
        outcomeText = disguise ? 'Held back: its name says something else' : 'Downloaded';
        // Received in full; whether the browser has saved it is for the line below to say.
        row.setStatus('Received');
        row.setOutcome(DOWNLOAD_STARTED_TEXT, { ok: true });
      }
    } else {
      row.setStatus(discard ? 'Checked · test mode' : 'Saved');
      // What was written, read back: the fingerprint is of the file as kept.
      if (savedFileHandle && !discard && (resumeFields || canPreview(metaType, bytes))) {
        savedFileHandle.getFile().then((saved) => {
          if (canPreview(metaType, bytes)) row.setThumbnail(saved);
          if (resumeFields) fingerprintOwn(link, resumeFields.fileId, saved);
        }).catch(() => {});
      }
    }
    updateTransferLedgerTransfer(ledgerTransfer, {
      bytes: baseOffset + bytes,
      state: sinkMode === 'download' ? 'received-download' : (discard ? 'received-discarded' : 'received-saved'),
      detail: outcomeText,
    });
    if (sinkMode !== 'download') {
      row.setOutcome(
        discard
          ? 'Checked and not kept: this device receives in test mode.'
          : `Saved to ${buildReceiveDestinationPath(finalLabel)}`,
        { ok: !discard, warn: discard, named: !discard }
      );
    }
    if (disguise) warnDisguised(row, disguise, sinkMode === 'download' ? 'held' : (discard ? 'discarded' : 'saved'));
    addActivity('transfer', `Received: ${finalLabel} (${formatBytes(baseOffset + bytes)}) · ${outcomeText}`);
    if (totalExpected && totalExpected > 0) row.setProgress(100);
    row.setSpeed('');
    page.sessionFinishedTransfers += 1;
    // A resumed copy of this file that arrives after a lost confirmation is confirmed
    // again instead of being saved twice.
    if (resumeFields) rememberCompletedFile(link, resumeFields.fileId, totalExpected, receiptSink);
    // The receipt counts the bytes of this transfer: that is what the sender checks.
    sendReceiptOnce({
      status: 'ok',
      sink: receiptSink,
      bytes,
    }).catch(() => {});
    if (IS_E2E && E2E_STATE) E2E_STATE.recvDoneCount = (E2E_STATE.recvDoneCount || 0) + 1;
    if (E2E_STATE) E2E_STATE.recvDone = true;
    if (E2E_STATE) E2E_STATE.lastInboundOutcome = outcomeText;
  } catch (err) {
    if (offerKind) {
      // An offer that cannot be read is refused whole, and leaves no row.
      row.destroy();
      dropTransferLedgerEntry(ledgerEntry);
      try {
        const p = reader.cancel();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {}
      if (!isLinkLossError(err)) {
        signalAbortOnce();
        if (E2E_STATE) E2E_STATE.offersRefused = (E2E_STATE.offersRefused || 0) + 1;
      }
      addActivity('warn', `Could not read what the other device offered (${err && err.message ? err.message : 'failed'})`);
      return;
    }
    row.reveal();

    const cutOffByLink = !cancelled && isLinkLossError(err)
      && page.sessionEpoch === sessionEpochAtStart && !!page.activeRoomId;

    // Cut off before anything of this transfer was stored (or while re-reading a
    // file this device already has). Nothing to keep and nothing to report: once the
    // devices are connected again the sender starts it again.
    if (cutOffByLink && (alreadyComplete || (!targetReady && !writable && !memorySink && !createdTarget))) {
      if (!alreadyComplete) {
        row.destroy();
        dropTransferLedgerEntry(ledgerEntry);
      }
      addActivity('transfer', 'Cut off before it started; it begins again with the connection');
      return;
    }

    // Cut off by the link, not stopped by anybody. Keep the file open in this
    // tab so the sender can continue it once the connection is back.
    if (cutOffByLink && targetReady && resumeFields) {
      keepInboundPartial(link, {
        fileId: resumeFields.fileId,
        totalBytes: totalExpected,
        writtenBytes: baseOffset + bytes,
        sinkMode,
        discard,
        writable,
        memorySink,
        createdTarget,
        outputName,
        outputRelativePath,
        metaType,
        row,
        ledgerTransfer,
        expiryTimer: null,
        discarded: false,
      });
      writable = null;
      memorySink = null;
      createdTarget = null;
      keptAsPartial = true;
      return;
    }

    const overLimit = err instanceof DownloadBudgetExceededError;
    const refused = err instanceof ResumeRefusedError;
    const notAccepted = err instanceof NotAcceptedError;
    if (memorySink) {
      memorySink.abort();
      memorySink = null;
    }
    row.setProgress(-1);
    row.setSpeed('');
    if (overLimit) {
      const limitText = formatBytes(downloadBudget.limitBytes);
      row.setStatus('Too large for download mode');
      row.setOutcome(
        `Download mode can hold ${limitText} at a time in this tab’s memory, and this file does not fit. Choose “Save to a folder” (Chrome or Edge on a computer), or remove finished downloads, then ask for the file again.`,
        { warn: true }
      );
      showNotice({
        tone: 'warn',
        title: 'That file is too large for download mode',
        text: `This browser can hold ${limitText} of incoming files in memory at a time. Switch to “Save to a folder” to receive larger files, then ask the other device to send it again.`,
      });
      // Tell the sender why. The receipt has to be queued before the abort
      // below (frames are sent in order), or the sender would stop tracking
      // this transfer before the explanation arrives.
      try {
        await sendReceiptOnce({ status: 'abort', reason: 'too_large' });
      } catch {}
    } else if (refused) {
      row.setStatus('Could not continue');
      row.setOutcome('The other device tried to continue a file this device does not have the first part of. Ask them to send it again.', { warn: true });
      // Queued before the abort below, so the sender learns why.
      try {
        await sendReceiptOnce({ status: 'abort', reason: 'cannot_resume' });
      } catch {}
    } else if (notAccepted) {
      row.setStatus('Refused · not accepted');
      row.setOutcome(
        page.askEachBatch
          ? 'Not part of a batch you accepted, so it was not taken. Nothing was kept.'
          : 'Not taken: choose where incoming files go in the Receive box first. Nothing was kept.',
        { warn: true }
      );
      try {
        await sendReceiptOnce({ status: 'abort', reason: 'not_accepted' });
      } catch {}
      // An older Atonashi cannot offer its files first.
      if (page.askEachBatch && !fileOfferId && !peerSupportsOffers(link) && !link.legacyRefusalNoticeShown) {
        link.legacyRefusalNoticeShown = true;
        showNotice({
          tone: 'warn',
          title: 'The other device runs an older Atonashi',
          text: 'It cannot show you its files before sending them, so they were not taken. Ask them to reload the page, or untick “Ask me before each batch of files” to take their files without being asked.',
        });
      }
    } else {
      row.setStatus(cancelled ? 'Stopped' : 'Failed');
      row.setOutcome(
        cancelled ? 'Stopped before the file was complete.' : 'The transfer failed before the file was complete.',
        { warn: true }
      );
    }
    try {
      if (writable) await writable.abort();
    } catch {}
    writable = null;
    await removeUnfinishedReceiveFile(createdTarget);
    createdTarget = null;
    try {
      const p = reader.cancel();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {}
    if (!cancelled) signalAbortOnce();
    if (!cancelled && IS_E2E && E2E_STATE) E2E_STATE.recvAbortCount = (E2E_STATE.recvAbortCount || 0) + 1;
    if (!cancelled && !refused && !notAccepted && E2E_STATE) E2E_STATE.error = err && err.message ? err.message : 'receive failed';
    if (refused && E2E_STATE) E2E_STATE.resumeRefusedCount = (E2E_STATE.resumeRefusedCount || 0) + 1;
    if (notAccepted && E2E_STATE) E2E_STATE.notAcceptedCount = (E2E_STATE.notAcceptedCount || 0) + 1;
    if (E2E_STATE && !cancelled) E2E_STATE.lastInboundOutcome = 'inbound aborted';
    const why = err && err.message ? err.message : 'receive failed';
    updateTransferLedgerTransfer(ledgerTransfer, {
      bytes: baseOffset + bytes,
      state: cancelled ? 'cancelled' : 'aborted',
      detail: cancelled ? `Cancelled ${nameNow()}` : `Not received: ${nameNow()}`,
    });
    addActivity('warn', cancelled ? `Stopped: ${nameNow()}` : `Not received: ${nameNow()} (${why})`);
  } finally {
    // Whatever this attempt leaves behind is in place by now: a continuation may decide.
    releaseInboundAttempt(link, inboundAttempt);
    link.confirming.delete(ackAll);
    if (showHold) link.holdWatchers.delete(showHold);
    if (seenOnceReserved && !seenOnceKept) releaseSeenOnce(seenOnceReserved);
    try { reader.releaseLock(); } catch {}
    // A paused file keeps the Discard button keepInboundPartial() gave its row.
    if (!keptAsPartial) row.setCancel(null);
    page.liveTransferCount = Math.max(0, page.liveTransferCount - 1);
    link.ownLiveTransfers = Math.max(0, link.ownLiveTransfers - 1);
    renderStateStrip();
  }
}
