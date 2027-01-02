/**
 * Numbers, keys, names and sizes: how they are made, and how they are written.
 */

export const _dec = new TextDecoder();
export const _enc = new TextEncoder();
const DEVICE_NAME_MAX = 40;

/* ---------- Numbers and keys ---------- */

export function generateRoomId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex.match(/.{1,4}/g).join('-');
}

export function sanitizePeerId(value) {
  if (typeof value !== 'string') return '';
  const s = value.trim();
  if (!s) return '';
  if (s.length < 8 || s.length > 64) return '';
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return '';
  return s;
}

// What an invite link checks the connection with: 16 random bytes, base64url.
export function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function generateLinkKey() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}

export function generateRoomJoinKey() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function shortPeerId(peerId) {
  const s = sanitizePeerId(peerId);
  if (!s) return 'unknown';
  if (s.length <= 8) return s;
  return s.slice(0, 8);
}

/* ---------- Sizes and names ---------- */

export function formatBytes(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let x = v;
  while (x >= 1024 && i < units.length - 1) {
    x /= 1024;
    i++;
  }
  const s = i === 0 ? String(Math.floor(x)) : x.toFixed(1);
  return `${s} ${units[i]}`;
}

// A name has to fit every file system it may land on: 255 bytes is the usual limit per
// name, and the limit is in UTF-8 bytes on most of them, so both lengths are bounded.
const MAX_FILE_NAME_UNITS = 120;
const MAX_FILE_NAME_UTF8_BYTES = 200;
const WINDOWS_RESERVED_NAME_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

function utf8ByteLength(text) {
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    bytes += cp < 0x80 ? 1 : (cp < 0x800 ? 2 : (cp < 0x10000 ? 3 : 4));
  }
  return bytes;
}

// Longest prefix of whole characters that fits both budgets.
function clipText(text, maxUnits, maxUtf8Bytes) {
  let out = '';
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    const size = cp < 0x80 ? 1 : (cp < 0x800 ? 2 : (cp < 0x10000 ? 3 : 4));
    if (out.length + ch.length > maxUnits || bytes + size > maxUtf8Bytes) break;
    out += ch;
    bytes += size;
  }
  return out;
}

/**
 * Shorten `name` to a length every file system accepts. The extension is kept, and
 * `suffix` (what makes a name unique) goes in front of it, so neither is ever the part
 * that gets cut off.
 */
export function fitFileName(name, suffix = '') {
  const dot = name.lastIndexOf('.');
  const hasExt = dot > 0 && dot < name.length - 1 && (name.length - dot) <= 16;
  const ext = hasExt ? name.slice(dot) : '';
  const base = hasExt ? name.slice(0, dot) : name;
  const tail = `${suffix}${ext}`;
  const head = clipText(
    base,
    Math.max(1, MAX_FILE_NAME_UNITS - tail.length),
    Math.max(1, MAX_FILE_NAME_UTF8_BYTES - utf8ByteLength(tail))
  );
  return `${head}${tail}`;
}

export function sanitizeFileName(value) {
  if (typeof value !== 'string') return null;
  let s = value.trim();
  if (!s) return null;

  // No path semantics and no control characters. The characters Windows and removable
  // media refuse are replaced as well, so a file can be saved on any device and copied
  // anywhere afterwards.
  s = s.replace(/[\\/]/g, '_');
  s = s.replace(/[\u0000-\u001f\u007f]/g, '_');
  // Nor the characters that turn text around, which make a name read as another.
  s = s.replace(/[\u202A-\u202E\u2066-\u2069]/g, '');
  s = s.replace(/[<>:"|?*]/g, '_');
  s = s.replace(/[. ]+$/g, '');

  if (!s || s === '.' || s === '..') return null;
  if (WINDOWS_RESERVED_NAME_RE.test(s)) s = `_${s}`;

  if (s.length > MAX_FILE_NAME_UNITS || utf8ByteLength(s) > MAX_FILE_NAME_UTF8_BYTES) {
    s = fitFileName(s).replace(/[. ]+$/g, '');
    if (!s) return null;
  }

  return s;
}

export function sanitizeRelativeTransferPath(value) {
  if (typeof value !== 'string') return null;
  let s = value.trim();
  if (!s) return null;

  s = s.replace(/\\/g, '/');
  s = s.replace(/^\/+/, '');
  s = s.replace(/\/+/g, '/');
  if (!s) return null;

  const rawSegments = s.split('/').filter(Boolean);
  if (rawSegments.length < 1 || rawSegments.length > 24) return null;

  const safeSegments = [];
  for (let i = 0; i < rawSegments.length; i++) {
    const seg = rawSegments[i];
    if (!seg || seg === '.' || seg === '..') return null;
    const safe = sanitizeFileName(seg);
    if (!safe) return null;
    safeSegments.push(safe);
  }

  const out = safeSegments.join('/');
  if (!out || out.length > 768) return null;
  return out;
}

export function getTransferPathBasename(value) {
  const safe = sanitizeRelativeTransferPath(value);
  if (!safe) return null;
  const parts = safe.split('/');
  return parts.length > 0 ? parts[parts.length - 1] : null;
}

export function getOutboundEntryDisplayName(entry) {
  if (!entry || typeof entry !== 'object') return 'unnamed';
  const safePath = sanitizeRelativeTransferPath(entry.relativePath);
  if (safePath) return safePath;
  const safeName = sanitizeFileName(entry.name || (entry.file && entry.file.name) || '');
  return safeName || 'unnamed';
}

export function getOutboundBatchRoot(entries) {
  const list = Array.isArray(entries) ? entries : [];
  for (let i = 0; i < list.length; i++) {
    const safePath = sanitizeRelativeTransferPath(list[i] && list[i].relativePath);
    if (!safePath) continue;
    const parts = safePath.split('/');
    if (parts.length > 1) return parts[0];
  }
  return '';
}

export function buildOutboundBatchTitle(entries, source) {
  const list = Array.isArray(entries) ? entries : [];
  const count = list.length;
  if (source === 'folder') {
    const root = getOutboundBatchRoot(list) || 'folder';
    if (count <= 1) return `Folder send · ${getOutboundEntryDisplayName(list[0])}`;
    return `Folder batch · ${root}`;
  }
  if (count <= 1) return `Sent · ${getOutboundEntryDisplayName(list[0])}`;
  return `Sent · ${count} files`;
}

export function hexId(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i++) {
    s += u8[i].toString(16).padStart(2, '0');
  }
  return s;
}

export function hexBytes(hex) {
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

// Sixteen of the sixty-four characters, in fours: enough to compare by eye.
export function shortFingerprint(hex) {
  return hex.slice(0, 16).toUpperCase().match(/.{4}/g).join(' ');
}

export function sanitizeDeviceName(value) {
  if (typeof value !== 'string') return '';
  // No control or direction characters: a name has to read as what it is.
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .trim()
    .slice(0, DEVICE_NAME_MAX);
}
