/**
 * What its sender says of a transfer: its name and folder, its size and type, and whether it is a
 * message, something to be seen once or an offer.
 *
 * Read once, when the first chunk or the end has arrived. The sender puts the metadata before both, so
 * it is here by then if there is any.
 */

import { decryptMeta } from '../crypto.js';
import { isFileId, readResumeFields } from '../resume.js';
import { readRunFields } from '../tally.js';
import { OFFER_MAX_BYTES } from '../offer.js';
import { E2E_STATE } from '../app/test-state.js';
import {
  _dec, sanitizeFileName, sanitizeRelativeTransferPath, getTransferPathBasename,
} from '../app/format.js';
import { updateTransferLedgerTransfer } from '../app/transfer-log.js';
import { VIEW_LIMITS, VIEW_LEDGER_TITLES, reserveSeenOnce } from '../app/seen-once.js';
import { META_FLAG_ENCRYPTED, TEXT_MAX_BYTES } from './frames.js';

const TYPE_RE = /^[a-z0-9][a-z0-9.+-]{0,60}\/[a-z0-9][a-z0-9.+-]{0,60}$/;

export async function readMeta(transfer) {
  const said = await openMeta(transfer);
  if (!said) return;

  readName(transfer, said);
  readSize(transfer, said);
  // Only used to label a download; never trusted beyond that.
  const type = typeof said.type === 'string' ? said.type.trim().toLowerCase() : '';
  if (TYPE_RE.test(type)) transfer.metaType = type;

  // Throws if what it says of continuing contradicts itself or the stated size.
  const resumeFields = readResumeFields(said, transfer.expectedBytes);
  if (said.kind === 'text') readMessage(transfer, said);
  else if (said.kind === 'view') readSeenOnce(transfer, said);
  else if (said.kind === 'offer') readOfferId(transfer, said);
  else {
    // Only a file joins a run, and is continued after the connection broke off.
    transfer.resumeFields = resumeFields;
    transfer.run = readRunFields(said);
    transfer.fileName = said.name;
    transfer.filePath = said.path;
    transfer.fileOfferId = isFileId(said.offer) ? said.offer : '';
  }
  const whole = transfer.resumeFields ? transfer.resumeFields.total : null;
  transfer.totalExpected = Number.isSafeInteger(whole) ? whole : transfer.expectedBytes;
}

// The metadata, opened, or null where there is none that can be read. With a passphrase it must be
// there: it is the only authenticated statement of how long the file is, and without it nothing would
// notice a transfer that was cut short on the way.
async function openMeta({ session, meta, aesKey }) {
  const unread = (why) => {
    if (aesKey) throw new Error(why);
    return null;
  };
  let bytes = meta && meta.meta;
  if (!(bytes instanceof Uint8Array)) return unread('Encrypted transfer arrived without metadata');

  const flags = (meta.flags || 0) & 0xff;
  const encrypted = (flags & META_FLAG_ENCRYPTED) !== 0;
  if (encrypted && !aesKey) throw new Error('Encrypted transfer requires passphrase');
  if (!encrypted && aesKey) throw new Error('Unencrypted metadata on an encrypted transfer');
  if (encrypted) bytes = await decryptMeta(aesKey, session.transferId, flags, bytes);

  let said = null;
  try {
    said = JSON.parse(_dec.decode(bytes));
  } catch {
    // Said below.
  }
  if (!said || typeof said !== 'object' || said.v !== 1) return unread('Encrypted transfer metadata is unreadable');
  return said;
}

function readName(transfer, said) {
  const path = sanitizeRelativeTransferPath(said.path);
  const name = sanitizeFileName(said.name);
  const title = path || name;
  if (!title) return;
  transfer.saveRelativePath = path || '';
  transfer.saveName = name || getTransferPathBasename(path);

  transfer.row.setTitle(title);
  transfer.ledgerEntry.title = title;
  updateTransferLedgerTransfer(transfer.ledgerTransfer, { title, detail: `Receiving ${title}` });
  if (!E2E_STATE) return;
  E2E_STATE.recvTitle = title;
  E2E_STATE.recvTitles.push(title);
}

function readSize(transfer, said) {
  if (Number.isSafeInteger(said.size) && said.size >= 0) {
    transfer.expectedBytes = said.size;
    updateTransferLedgerTransfer(transfer.ledgerTransfer, { totalBytes: said.size });
  } else if (transfer.aesKey) {
    throw new Error('Encrypted transfer metadata does not state the file size');
  }
}

// What is not a file says how large it is, and that it is small enough for what it says it is.
const fits = (transfer, most) => transfer.expectedBytes !== null && transfer.expectedBytes <= most;

function readMessage(transfer, said) {
  transfer.kind = 'text';
  if (!fits(transfer, TEXT_MAX_BYTES)) throw new Error('Message too long');
  transfer.textOnce = said.once === true;
  transfer.ledgerEntry.source = 'text';
  entitle(transfer, 'Message');
  transfer.row.setTitle('Message', { ours: true });
}

// A photo, a video, a recording or a text to be seen once, held in this tab until it is seen: only so
// much of it at a time.
function readSeenOnce(transfer, said) {
  transfer.kind = 'view';
  if (VIEW_LIMITS[said.show]) transfer.viewHint = said.show;
  if (!fits(transfer, VIEW_LIMITS[transfer.viewHint])) throw new Error('Too large to see once');
  if (!reserveSeenOnce(transfer.expectedBytes)) throw new Error('Too much waiting to be seen');
  transfer.seenOnceReserved = transfer.expectedBytes;
  entitle(transfer, VIEW_LEDGER_TITLES[transfer.viewHint]);
}

function readOfferId(transfer, said) {
  transfer.kind = 'offer';
  if (!isFileId(said.offer) || !fits(transfer, OFFER_MAX_BYTES)) throw new Error('Offer unreadable');
  transfer.offerId = said.offer;
}

// In the list it goes by words of the page and not by a name.
function entitle(transfer, title) {
  transfer.ledgerEntry.title = title;
  updateTransferLedgerTransfer(transfer.ledgerTransfer, { ours: true, title });
}
