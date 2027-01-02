/**
 * Messages: the box they are written in, and how they are shown.
 */

import { answerOn, copyText } from '../button-answer.js';
import { page } from './state.js';
import { messageInputEl } from './elements.js';
import { _enc, formatBytes } from './format.js';
import { setStatus } from './activity.js';
import { createTransferLedgerEntry, createTransferLedgerTransfer } from './transfer-log.js';
import { thread } from './devices-line.js';
import { updateSendButton } from './dashboard.js';
import {
  buildOutboundEntriesFromInput, clearOutboundPickerValues, setPendingOutboundEntries,
} from './chosen-files.js';
import { tellArrival } from './arrivals.js';
import { anyLinkOpen, sendTargets, getPageSendGate } from './devices.js';
import { isPicture } from './write-and-draw.js';
import { TEXT_MAX_BYTES } from '../link/frames.js';
import { linkKeying } from '../link/keys.js';
import { startOutboundTransfer } from '../link/outbound.js';

const sendMessageBtn = document.getElementById('send-message');
const messageHintEl = document.getElementById('message-hint');
const messageOnceInput = document.getElementById('message-once');

// A message travels like a small file marked as text and is shown on the other
// device, whatever it chose for files. It does not wait for a free file slot.
function getMessageGateState(text) {
  const bytes = _enc.encode(text).byteLength;
  const gate = getPageSendGate({ text: true, view: !!(messageOnceInput && messageOnceInput.checked) });
  if (!gate.enabled) return { enabled: false, reason: gate.reason, bytes };
  if (!text.trim()) return { enabled: false, idle: true, reason: 'Type a message or paste a link', bytes };
  if (bytes > TEXT_MAX_BYTES) {
    return { enabled: false, reason: `Too long for a message (${formatBytes(bytes)}): send it as a file`, bytes };
  }
  return { enabled: true, reason: '', bytes };
}

export function renderMessageComposer() {
  if (!messageInputEl || !sendMessageBtn) return;
  const gate = getMessageGateState(messageInputEl.value);
  sendMessageBtn.disabled = !gate.enabled;
  // What is in the way, once there is something to send.
  if (messageHintEl) messageHintEl.textContent = gate.enabled || gate.idle ? '' : gate.reason;
}

async function sendMessage() {
  if (!messageInputEl) return;
  const text = messageInputEl.value;
  const gate = getMessageGateState(text);
  if (!gate.enabled) {
    if (gate.reason) setStatus(gate.reason);
    return;
  }
  // To be read once, and then gone.
  const once = !!(messageOnceInput && messageOnceInput.checked);
  messageInputEl.value = '';
  renderMessageComposer();
  const targets = sendTargets();
  const ledgerEntry = createTransferLedgerEntry({
    direction: 'out',
    source: 'text',
    count: targets.length,
    totalBytes: gate.bytes * targets.length,
    title: once ? 'Message to read once' : 'Message',
    detail: 'Sending a message',
  });
  const file = new File([text], 'Message', { type: 'text/plain' });
  // A higher weight takes it past files already moving.
  const sent = await Promise.all(targets.map((l) => startOutboundTransfer(l, { file }, {
    weight: 8,
    keying: linkKeying(l),
    ledgerTransfer: createTransferLedgerTransfer(ledgerEntry, {
      title: once ? 'Message to read once' : 'Message',
      ours: true,
      totalBytes: gate.bytes,
      state: 'queued',
    }),
    text,
    once,
  })));
  if (sent.some(Boolean)) thread.send('out');
  if (sent.every(Boolean)) answerOn(sendMessageBtn, 'Sent');
}

// The message is one web address and nothing else: offer to open it.
function readSingleLink(text) {
  const value = text.trim();
  if (!/^https?:\/\/\S+$/i.test(value)) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

export function showReceivedMessage(row, text) {
  tellArrival('message');
  thread.send('in');
  row.setAwaited('A message arrived');
  row.setMessage(text);
  row.setStatus('Received');
  // Replaces the line about where an arriving file goes, set before this was known.
  row.setOutcome('Shown only here and never saved: it is gone when this tab is closed.', { ok: true });
  const actions = [{
    label: 'Copy',
    title: 'Copy the message',
    onClick: () => {
      copyText(text).catch(() => false).then((ok) => row.setStatus(ok ? 'Copied' : 'Copy failed'));
    },
  }];
  const link = readSingleLink(text);
  if (link) {
    actions.push({
      label: 'Open link',
      title: 'Open the link in a new tab',
      onClick: () => window.open(link, '_blank', 'noopener,noreferrer'),
    });
  }
  row.setActions(actions);
}

// Pasted files (a screenshot, files copied in a file manager) are chosen as if dropped;
// pasted text outside a text field goes into the message box.
function handlePaste(event) {
  if (!event.clipboardData) return;
  const target = event.target instanceof Element ? event.target : null;
  const inField = !!(target && target.closest('input, textarea, [contenteditable]'));
  const files = Array.from(event.clipboardData.files || []);
  // On the shared page, while it is on the screen, pictures and words go there.
  if (page.boardView?.visible) {
    const picture = files.find(isPicture);
    if (!picture && inField) return;
    event.preventDefault();
    if (picture) page.boardView.addPicture(picture);
    else page.boardView.paste(event.clipboardData.getData('text/plain'));
    return;
  }
  if (!anyLinkOpen()) return;
  if (files.length > 0) {
    if (inField && target !== messageInputEl) return;
    event.preventDefault();
    const entries = buildOutboundEntriesFromInput(files, { preferRelativePath: false });
    clearOutboundPickerValues();
    setPendingOutboundEntries(entries, 'files');
    updateSendButton();
    setStatus(entries.length === 1 ? 'Pasted 1 file: press Send' : `Pasted ${entries.length} files: press Send`);
    return;
  }
  if (inField || !messageInputEl) return;
  const text = event.clipboardData.getData('text/plain');
  if (!text) return;
  event.preventDefault();
  messageInputEl.value = text;
  messageInputEl.focus();
  renderMessageComposer();
}

export function startMessages() {
  if (messageInputEl) {
    messageInputEl.addEventListener('input', renderMessageComposer);
    messageInputEl.addEventListener('keydown', (event) => {
      // Ctrl+Enter or Cmd+Enter sends; Enter alone starts a new line.
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        sendMessage();
      }
    });
  }
  if (sendMessageBtn) sendMessageBtn.onclick = () => { sendMessage(); };
  if (messageOnceInput) messageOnceInput.onchange = renderMessageComposer;
  document.addEventListener('paste', handlePaste);
}
