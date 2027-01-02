/**
 * The row of a transfer, with its bar and its buttons.
 */

import { copyFrom } from '../button-answer.js';
import { transfersEl } from './elements.js';
import { formatBytes, shortFingerprint } from './format.js';
import { setAwaited, followSent } from './into-view.js';
import { deviceLabel } from './devices.js';

let rowsMade = 0;

// `ours`: the title is Atonashi's own words, such as "A photo to see once", to be shown in the
// page's language. Any other title is a file's name and stays as it is.
export function addTransferRow({ direction, title, hidden = false, device = null, ours = false }) {
  const row = document.createElement('div');
  row.className = `transfer transfer-${direction}`;
  row.hidden = !!hidden;

  const head = document.createElement('div');
  head.className = 'transfer-head';

  const dir = document.createElement('span');
  dir.className = `transfer-dir transfer-dir-${direction}`;
  dir.textContent = direction === 'out' ? 'OUT' : 'IN';
  dir.title = direction === 'out' ? 'Sent from this device' : 'Received on this device';

  const name = document.createElement('span');
  name.className = 'transfer-title';
  name.id = `transfer-title-${rowsMade += 1}`;
  name.translate = ours;
  name.textContent = title;

  const actions = document.createElement('div');
  actions.className = 'transfer-actions';

  let onCancel = null;
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn transfer-cancel';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.hidden = true;
  cancelBtn.disabled = true;
  cancelBtn.onclick = () => {
    if (onCancel) onCancel();
  };
  actions.appendChild(cancelBtn);

  // Extra per-row actions (for example "Save again" in download mode).
  let extraButtons = [];
  const setActions = (list) => {
    for (const btn of extraButtons) {
      try { btn.remove(); } catch {}
    }
    extraButtons = [];
    const items = Array.isArray(list) ? list : [];
    // With nothing left to press, there is nothing left to answer.
    if (!items.length) setAwaited(head);
    for (const item of items) {
      if (!item || typeof item.onClick !== 'function') continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = item.primary ? 'btn btn-primary transfer-action' : 'btn transfer-action';
      btn.textContent = String(item.label || 'Action');
      if (item.title) {
        btn.title = String(item.title);
        btn.setAttribute('aria-label', String(item.title));
      }
      btn.onclick = () => item.onClick();
      actions.appendChild(btn);
      extraButtons.push(btn);
    }
  };

  head.appendChild(dir);
  head.appendChild(name);
  // Which device it is with, shown once there is more than one (renderDevices).
  if (device) {
    const peer = document.createElement('span');
    peer.className = 'transfer-device';
    peer.textContent = deviceLabel(device);
    device.labels.add(peer);
    head.appendChild(peer);
  }
  head.appendChild(actions);

  // A small picture of an image file. A Blob gets an address this row owns and
  // gives back; a string address belongs to whoever passed it.
  let thumb = null;
  let thumbUrl = null;
  const setThumbnail = (source) => {
    if (thumbUrl) {
      URL.revokeObjectURL(thumbUrl);
      thumbUrl = null;
    }
    if (!source) {
      if (thumb) thumb.remove();
      thumb = null;
      return;
    }
    if (!thumb) {
      thumb = document.createElement('img');
      thumb.className = 'transfer-thumb';
      thumb.alt = '';
      thumb.decoding = 'async';
      // Not a picture after all: no thumbnail.
      thumb.onerror = () => setThumbnail(null);
      dir.after(thumb);
    }
    if (source instanceof Blob) thumbUrl = URL.createObjectURL(source);
    thumb.src = thumbUrl || source;
  };

  const meta = document.createElement('div');
  meta.className = 'transfer-meta';

  const status = document.createElement('span');
  status.className = 'transfer-status';
  status.textContent = 'Waiting';

  const bytes = document.createElement('span');
  bytes.className = 'transfer-bytes';

  const speed = document.createElement('span');
  speed.className = 'transfer-speed';
  speed.textContent = '';

  meta.appendChild(status);
  meta.appendChild(bytes);
  meta.appendChild(speed);

  row.appendChild(head);
  row.appendChild(meta);

  const progress = document.createElement('div');
  progress.className = 'transfer-progress';
  progress.hidden = true;
  progress.setAttribute('role', 'progressbar');
  progress.setAttribute('aria-labelledby', name.id);
  progress.setAttribute('aria-valuemin', '0');
  progress.setAttribute('aria-valuemax', '100');

  const progressFill = document.createElement('div');
  progressFill.className = 'transfer-progress-fill';
  progress.appendChild(progressFill);

  row.appendChild(progress);

  const outcome = document.createElement('div');
  outcome.className = 'transfer-outcome';
  outcome.hidden = true;
  row.appendChild(outcome);

  transfersEl.appendChild(row);
  if (direction === 'out' && !hidden) followSent(row);

  // The file's fingerprint, and whether the other device's is the same.
  let fingerprint = null;
  const setFingerprint = (hex, state) => {
    if (!fingerprint) {
      fingerprint = document.createElement('div');
      fingerprint.className = 'transfer-fingerprint';
      const label = document.createElement('span');
      label.textContent = 'Fingerprint';
      const code = document.createElement('code');
      code.translate = false;
      const note = document.createElement('span');
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'btn btn-quiet';
      copy.textContent = 'Copy';
      copy.title = 'Copy the whole fingerprint (SHA-256)';
      copy.setAttribute('aria-label', copy.title);
      copy.onclick = () => copyFrom(copy, fingerprint.dataset.hex);
      fingerprint.append(label, code, note, copy);
      row.appendChild(fingerprint);
    }
    const [, code, note] = fingerprint.children;
    fingerprint.dataset.hex = hex;
    fingerprint.dataset.state = state;
    code.textContent = shortFingerprint(hex);
    code.title = hex;
    note.textContent = state === 'match'
      ? 'Same on both devices'
      : (state === 'mismatch' ? 'Not the same on the other device' : '');
    note.className = state === 'match' ? 'transfer-outcome-ok' : (state === 'mismatch' ? 'transfer-outcome-warn' : '');
  };

  // Byte counters tick once per 64 KiB chunk; painting each tick is wasted work.
  let pendingBytes = null;
  let bytesFrame = 0;
  const flushBytes = () => {
    bytesFrame = 0;
    if (pendingBytes === null) return;
    bytes.textContent = formatBytes(pendingBytes);
    pendingBytes = null;
  };

  return {
    setTitle: (t, { ours: own = false } = {}) => {
      name.translate = own;
      name.textContent = t;
      progress.setAttribute('aria-label', `Progress of ${t}`);
      progress.classList.toggle('notranslate', !own);
    },
    setStatus: (t) => {
      status.textContent = t;
      // The two words that mean it arrived, which the row marks with a tick.
      row.toggleAttribute('data-done', t === 'Delivered' || t === 'Received');
    },
    setBytes: (n) => {
      pendingBytes = n;
      if (bytesFrame) return;
      if (typeof requestAnimationFrame === 'function' && document.visibilityState === 'visible') {
        bytesFrame = requestAnimationFrame(flushBytes);
      } else {
        flushBytes();
      }
    },
    setSpeed: (bps) => { speed.textContent = bps ? String(bps) : ''; },
    setProgress: (pct) => {
      const p = Number(pct);
      if (!Number.isFinite(p) || p < 0) {
        progress.hidden = true;
        progressFill.style.width = '0%';
        return;
      }
      const v = Math.max(0, Math.min(100, Math.floor(p)));
      progress.hidden = false;
      progress.setAttribute('aria-valuenow', String(v));
      progressFill.style.width = `${v}%`;
    },
    setCancel: (fn, { label = 'Cancel' } = {}) => {
      onCancel = typeof fn === 'function' ? fn : null;
      cancelBtn.textContent = label;
      cancelBtn.hidden = !onCancel;
      cancelBtn.disabled = !onCancel;
    },
    setActions,
    // What an offered batch holds, under its title.
    setBody: (node) => {
      const previous = row.querySelector(':scope > .offer');
      if (previous) previous.remove();
      if (node) head.after(node);
    },
    reveal: () => {
      row.hidden = false;
      if (direction === 'out') followSent(row);
    },
    // The text of a message, in full, under its title.
    setMessage: (text) => {
      let body = row.querySelector('.transfer-message');
      if (!body) {
        body = document.createElement('p');
        body.className = 'transfer-message';
        body.translate = false;
        head.after(body);
      }
      body.textContent = text;
    },
    // `named`: it names a file or a folder (client/i18n.js).
    setOutcome: (text, { ok = false, warn = false, named = false } = {}) => {
      const t = typeof text === 'string' ? text.trim() : '';
      outcome.classList.remove('transfer-outcome-ok', 'transfer-outcome-warn');
      outcome.classList.toggle('notranslate', named);
      if (!t) {
        outcome.textContent = '';
        outcome.hidden = true;
        return;
      }
      outcome.textContent = t;
      outcome.hidden = false;
      if (warn) {
        outcome.classList.add('transfer-outcome-warn');
      } else if (ok) {
        outcome.classList.add('transfer-outcome-ok');
      }
    },
    setThumbnail,
    setFingerprint,
    setAwaited: (words, options) => setAwaited(head, words, options),
    destroy: () => {
      setThumbnail(null);
      setAwaited(head);
      try { row.remove(); } catch {}
    },
  };
}
