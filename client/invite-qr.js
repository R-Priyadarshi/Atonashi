/**
 * The QR code of an invite
 *
 * It holds a plain join link, so a phone's camera app or Google Lens can open
 * it and the page joins the room on its own. All it says goes in the fragment, which browsers
 * never send to a server, and the page removes the join key and the passphrase from the address
 * bar as soon as it has read them.
 * Atonashi's own scanner reads the same link (parseInvitePackageText).
 */

import { sanitizePassphrase } from './crypto.js';
import { sanitizeRoomJoinKey } from './invite-package.js';

function buildInviteQrPayload({ roomId = '', roomJoinKey = '', joinLink = '', passphrase = '' } = {}) {
  const rid = typeof roomId === 'string' ? roomId.trim() : '';
  const key = sanitizeRoomJoinKey(roomJoinKey);
  const link = typeof joinLink === 'string' ? joinLink.trim() : '';
  const pass = sanitizePassphrase(typeof passphrase === 'string' ? passphrase : '') || '';

  if (!rid || !key || !link) return '';

  let url;
  try {
    url = new URL(link);
  } catch {
    return '';
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';

  for (const k of ['roomId', 'autojoin', 'roomJoinKey', 'joinKey', 'passphrase']) url.searchParams.delete(k);

  const secret = new URLSearchParams(url.hash.replace(/^#/, ''));
  secret.delete('joinKey');
  secret.set('roomId', rid);
  secret.set('autojoin', '1');
  secret.set('roomJoinKey', key);
  if (pass) secret.set('passphrase', pass);
  else secret.delete('passphrase');
  url.hash = `#${secret.toString()}`;

  return url.toString();
}

export {
  buildInviteQrPayload,
};
