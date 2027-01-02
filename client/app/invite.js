/**
 * The invite, as a link, as text and as a QR code.
 */

import { copyFrom } from '../button-answer.js';
import { translate } from '../i18n.js';
import { sanitizeRoomJoinKey, sanitizeLinkKey, parseInvitePackageText } from '../invite-package.js';
import { buildInviteQrPayload } from '../invite-qr.js';
import { readJoinCode } from '../join-code.js';
import {
  PARAMS, HASH_PARAMS, IS_E2E, E2E_ROLE, stripPassphraseFromUrl, stripRoomJoinKeyFromUrl,
  getSecretParam, stripIceFromUrl, ICE_SERVERS, LINK_HAS_ICE_SERVERS, LINK_HAS_ICE_POLICY,
  ICE_POLICY,
} from './address.js';
import { CAN_SHARE } from './abilities.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import {
  roomIdInput, roomJoinKeyInput, joinRoomBtn, launchpadJoinBtn, copyInvitePackageBtn,
  invitePackageInput, applyInvitePackageBtn, applyJoinInvitePackageBtn, showInviteQrBtn,
  scanQrImageBtn, scanQrImageInput, startQrCameraBtn, passphraseInput, includePassphraseLinkInput,
  includeIceLinkInput, iceServersJsonInput, iceRelayOnlyInput,
} from './elements.js';
import { setStatus } from './activity.js';
import { setIceState, onIceServersChanged } from './servers.js';
import { getLocalPassphrase, onPassphraseChanged } from './passphrase.js';
import { ensureQrGenerator, drawQr } from './qr-drawing.js';
import { stopQrCamera } from './qr-reading.js';
import { renderLaunchpad, renderPeerState } from './dashboard.js';
import { joinWithCode } from './join-codes.js';

// An invite link's own secret, read from the fragment only. A test page that makes
// the room (role=create) makes its links with the one it was given; any other page checks
// its connection with it.
function readInviteLinkKey() {
  const key = sanitizeLinkKey(HASH_PARAMS.get('linkKey') || '');
  if (!key) return;
  if (IS_E2E && E2E_ROLE === 'create') page.hostLinkKey = key;
  else page.inviteLinkKey = key;
}

const joinLinkInput = document.getElementById('join-link');
const copyJoinLinkBtn = document.getElementById('copy-join-link');
const shareJoinLinkBtn = document.getElementById('share-join-link');
const pasteInvitePackageBtn = document.getElementById('paste-invite-package');
const invitePackageStateEl = document.getElementById('invite-package-state');
const clearInviteQrBtn = document.getElementById('clear-invite-qr');
const inviteQrCanvas = document.getElementById('invite-qr-canvas');
const qrPairingStateEl = document.getElementById('qr-pairing-state');
const inviteQrStateEl = document.getElementById('invite-qr-state');

function buildJoinLink({ includePassphrase = false, includeIce = false } = {}) {
  const roomId = roomIdInput.value.trim();
  if (!roomId) return '';
  const roomJoinKey = sanitizeRoomJoinKey(roomJoinKeyInput ? roomJoinKeyInput.value : '');
  if (!roomJoinKey) return '';

  // All of it goes into the fragment, which is never sent to a server.
  const url = new URL(location.origin + location.pathname);
  const secret = new URLSearchParams();

  // Carry connection config forward if it was explicitly set.
  for (const k of ['signalUrl', 'signalPort', 'signal']) {
    const v = PARAMS.get(k);
    if (v) secret.set(k, v);
  }

  secret.set('roomId', roomId);
  // UX: opening a join link should immediately join the room (no extra clicks).
  secret.set('autojoin', '1');
  secret.set('roomJoinKey', roomJoinKey);
  // The secret the two devices check their connection with. Only where this
  // browser can do the check.
  if (page.hostLinkKey && page.joinCodesUsable === true) secret.set('linkKey', page.hostLinkKey);

  if (includeIce) {
    if (page.iceServersOverride) {
      try {
        secret.set('iceServers', JSON.stringify(page.iceServersOverride));
      } catch {}
    } else {
      const iceKeys = [
        'iceServers',
        'turnUser',
        'turnUsername',
        'turnPass',
        'turnCredential',
      ];
      for (const k of iceKeys) {
        const v = PARAMS.get(k);
        if (v) secret.set(k, v);
      }

      for (const stun of PARAMS.getAll('stun')) secret.append('stun', stun);
      for (const turn of PARAMS.getAll('turn')) secret.append('turn', turn);
    }

    if (page.iceRelayOnly) {
      secret.set('icePolicy', 'relay');
    }
  }

  if (includePassphrase) {
    const p = getLocalPassphrase();
    if (p) secret.set('passphrase', p);
  }

  const hashText = secret.toString();
  url.hash = hashText ? `#${hashText}` : '';

  return url.toString();
}

export function updateJoinLink() {
  if (!joinLinkInput) return;

  const includePassphrase = !!getLocalPassphrase() && !!(includePassphraseLinkInput && includePassphraseLinkInput.checked);
  const includeIce = !!(includeIceLinkInput && includeIceLinkInput.checked);
  const link = buildJoinLink({ includePassphrase, includeIce });
  joinLinkInput.value = link;
  if (copyJoinLinkBtn) copyJoinLinkBtn.disabled = !link;
  if (shareJoinLinkBtn) shareJoinLinkBtn.disabled = !link;
  renderLaunchpad();
}

export function buildInvitePackageText() {
  const roomId = roomIdInput ? roomIdInput.value.trim() : '';
  const roomJoinKey = sanitizeRoomJoinKey(roomJoinKeyInput ? roomJoinKeyInput.value : '');
  const joinLink = joinLinkInput ? String(joinLinkInput.value || '').trim() : '';
  if (!roomId || !roomJoinKey || !joinLink) return '';

  const passphrase = getLocalPassphrase();
  const lines = [
    'Atonashi Invite Package',
    `Room ID: ${roomId}`,
    `Room Auth Key: ${roomJoinKey}`,
    `Join Link: ${joinLink}`,
    `Passphrase: ${passphrase || 'none'}`,
    'Once connected, compare the security code on both screens.',
  ];
  return lines.join('\n');
}

function setInvitePackageState(text, ok) {
  if (!invitePackageStateEl) return;
  invitePackageStateEl.textContent = text || '';
  invitePackageStateEl.classList.toggle('is-ok', !!ok);
  invitePackageStateEl.classList.toggle('is-warn', !ok);
}

export function resetInvitePackageState() {
  if (!invitePackageStateEl) return;
  invitePackageStateEl.textContent = '';
  invitePackageStateEl.classList.remove('is-ok', 'is-warn');
}

export function applyInvitePackage(rawText, { join = false } = {}) {
  // A join code typed or pasted here is taken as one, a mistyped one too.
  const asCode = readJoinCode(rawText);
  if (join && (asCode.ok || asCode.reason === 'typo')) {
    joinWithCode(rawText, setInvitePackageState);
    return true;
  }

  const parsed = parseInvitePackageText(rawText);
  if (!parsed.ok) {
    // The parser's reason goes to the status line and the activity log; the
    // hint next to the box says what to do about it.
    let hint = 'That does not look like an Atonashi invite. Paste the whole invite or link.';
    if (parsed.source === 'empty') hint = 'Paste the invite or link first.';
    else if (parsed.roomId && !parsed.roomJoinKey) hint = 'That invite is missing its join key. Paste the whole invite or link, exactly as it was sent.';
    setInvitePackageState(hint, false);
    setStatus(parsed.reason);
    if (E2E_STATE) E2E_STATE.invitePackageParseState = 'invalid';
    return false;
  }

  if (roomIdInput) roomIdInput.value = parsed.roomId;
  if (roomJoinKeyInput) roomJoinKeyInput.value = parsed.roomJoinKey;
  page.activeRoomJoinKey = parsed.roomJoinKey || null;
  page.inviteLinkKey = parsed.linkKey || null;

  if (passphraseInput && parsed.passphraseSeen) {
    passphraseInput.value = parsed.passphrase;
    onPassphraseChanged();
  } else {
    updateJoinLink();
    renderPeerState();
  }

  let appliedHint = parsed.source === 'link' ? 'Link read.' : 'Invite read.';
  if (!parsed.passphraseSeen) {
    appliedHint += ' It has no passphrase in it, so you will be asked for one after joining.';
  }

  setInvitePackageState(appliedHint, true);
  if (E2E_STATE) {
    E2E_STATE.invitePackageAppliedCount = (E2E_STATE.invitePackageAppliedCount || 0) + 1;
    E2E_STATE.invitePackageParseState = 'ok';
  }

  if (join) {
    setStatus('Invite read. Joining the room…');
    if (launchpadJoinBtn) launchpadJoinBtn.click();
    else if (joinRoomBtn) joinRoomBtn.click();
  } else {
    setStatus('Invite read');
  }

  return true;
}

export function setQrPairingState(text, ok = null) {
  // One message, two places: the join card (scanning) and the invite card
  // (showing a code). Only one of them is ever on screen. Idle is silent.
  const value = typeof text === 'string' ? text : '';
  const shown = value === 'QR pairing idle.' ? '' : value;
  for (const el of [qrPairingStateEl, inviteQrStateEl]) {
    if (!el) continue;
    el.textContent = shown;
    el.classList.toggle('is-ok', ok === true);
    el.classList.toggle('is-warn', ok === false);
  }
}

export function updateQrE2EState({ source = '', status = '', engine = '' } = {}) {
  if (!E2E_STATE) return;
  E2E_STATE.qrPayload = page.lastInviteQrPayload || '';
  if (engine) E2E_STATE.qrScanEngine = engine;
  if (source) E2E_STATE.qrLastScanSource = source;
  if (status) E2E_STATE.qrLastScanStatus = status;
}

function clearInviteQr() {
  page.inviteQrRequest += 1;
  page.lastInviteQrPayload = '';
  if (inviteQrCanvas) {
    try {
      const ctx = inviteQrCanvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, inviteQrCanvas.width, inviteQrCanvas.height);
    } catch {}
    inviteQrCanvas.hidden = true;
  }
  if (clearInviteQrBtn) clearInviteQrBtn.disabled = true;
  if (showInviteQrBtn) showInviteQrBtn.hidden = false;
  updateQrE2EState();
}

export function resetQrPairingUi() {
  clearInviteQr();
  stopQrCamera({ silent: true });
  if (startQrCameraBtn) startQrCameraBtn.disabled = false;
  if (scanQrImageBtn) scanQrImageBtn.disabled = false;
  if (scanQrImageInput) scanQrImageInput.value = '';
  if (E2E_STATE) {
    E2E_STATE.qrLastScanSource = '';
    E2E_STATE.qrLastScanStatus = '';
    E2E_STATE.qrScanEngine = '';
  }
  setQrPairingState('QR pairing idle.', null);
}

function getInviteQrPayload() {
  const roomId = roomIdInput ? roomIdInput.value.trim() : '';
  const roomJoinKey = sanitizeRoomJoinKey(roomJoinKeyInput ? roomJoinKeyInput.value : '');
  const joinLink = joinLinkInput ? String(joinLinkInput.value || '').trim() : '';
  const passphrase = getLocalPassphrase() || '';
  return buildInviteQrPayload({
    roomId,
    roomJoinKey,
    joinLink,
    passphrase,
  });
}

// true: the code is on screen. false: it could not be drawn, and the page says why.
// null: overtaken by a newer request or by clearing; there is nothing to report.
async function renderInviteQr(payload) {
  if (!(inviteQrCanvas instanceof HTMLCanvasElement)) return false;
  const text = typeof payload === 'string' ? payload.trim() : '';
  if (!text) return false;

  page.inviteQrRequest += 1;
  const request = page.inviteQrRequest;
  if (typeof window.qrcode !== 'function') {
    setQrPairingState('Preparing the code…', null);
    const loaded = await ensureQrGenerator();
    if (request !== page.inviteQrRequest) return null;
    if (!loaded) {
      setQrPairingState('Could not load the QR code generator. Check the connection and try again.', false);
      return false;
    }
  }
  return paintInviteQr(text);
}

function paintInviteQr(text) {
  if (typeof window.qrcode !== 'function') {
    setQrPairingState('Could not load the QR code generator. Check the connection and try again.', false);
    return false;
  }

  try {
    if (!drawQr(inviteQrCanvas, text)) {
      setQrPairingState('The QR code could not be drawn.', false);
      return false;
    }
    page.lastInviteQrPayload = text;
    if (clearInviteQrBtn) clearInviteQrBtn.disabled = false;
    if (showInviteQrBtn) showInviteQrBtn.hidden = true;
    setQrPairingState('Point the other device’s camera or Google Lens at this code. It opens Atonashi and joins the room.', true);
    updateQrE2EState();
    return true;
  } catch {
    setQrPairingState('The QR code could not be drawn. Copy the invite link instead.', false);
    return false;
  }
}

// Copies, and says so on the button; the line at the top says what was copied.
export async function copyAndSay(button, text, copied) {
  const ok = await copyFrom(button, text);
  setStatus(ok ? copied : 'Copy failed');
}

// The device's own share sheet; where that fails, what was to be shared is copied instead.
export async function shareAndSay(button, { copied, ...what }) {
  try {
    await navigator.share(what);
    setStatus('Shared');
  } catch (err) {
    if (err && err.name === 'AbortError') setStatus('Share cancelled');
    else copyAndSay(button, what.url || what.text, copied);
  }
}

// What this page's own link brought goes where it belongs, and is gone from the address bar.
export function takeInviteFromAddress() {
  const roomId = PARAMS.get('roomId');
  if (roomId && roomIdInput) roomIdInput.value = roomId;

  readInviteLinkKey();
  const roomJoinKey = sanitizeRoomJoinKey(getSecretParam('roomJoinKey', 'joinKey'));
  if (roomJoinKey && roomJoinKeyInput) {
    roomJoinKeyInput.value = roomJoinKey;
    page.activeRoomJoinKey = roomJoinKey;
  }
  stripRoomJoinKeyFromUrl();

  const passphrase = getSecretParam('passphrase');
  if (passphrase && passphraseInput) {
    passphraseInput.value = passphrase;
    onPassphraseChanged();
    stripPassphraseFromUrl();
  }

  if (ICE_POLICY === 'relay' && iceRelayOnlyInput) {
    page.iceRelayOnly = true;
    iceRelayOnlyInput.checked = true;
  }
  if (LINK_HAS_ICE_SERVERS && iceServersJsonInput) {
    try {
      if (ICE_SERVERS) {
        iceServersJsonInput.value = JSON.stringify(ICE_SERVERS, null, 2);
        onIceServersChanged();
      } else {
        setIceState('The ICE servers in the link are not valid');
      }
    } catch {}
  }
  if (LINK_HAS_ICE_POLICY || LINK_HAS_ICE_SERVERS) {
    try { stripIceFromUrl(); } catch {}
  }
}

export function startInvite() {
  if (shareJoinLinkBtn) shareJoinLinkBtn.hidden = !CAN_SHARE;

  if (invitePackageInput) {
    invitePackageInput.oninput = () => {
      resetInvitePackageState();
      if (E2E_STATE) E2E_STATE.invitePackageParseState = 'pending';
    };
  }

  if (copyInvitePackageBtn) {
    copyInvitePackageBtn.onclick = () => {
      const text = buildInvitePackageText();
      if (!text) {
        setStatus('Create a room first');
        return;
      }
      copyAndSay(copyInvitePackageBtn, text, 'Invite copied');
    };
  }

  if (pasteInvitePackageBtn) {
    pasteInvitePackageBtn.onclick = async () => {
      const say = (text) => {
        setInvitePackageState(text, false);
        setStatus(text);
      };
      if (!(navigator.clipboard && typeof navigator.clipboard.readText === 'function')) {
        say('This browser does not let a page read what you copied. Paste the invite into the box yourself.');
        return;
      }
      try {
        const text = await navigator.clipboard.readText();
        if (!text || !text.trim()) {
          say('Clipboard is empty');
          return;
        }
        if (invitePackageInput) invitePackageInput.value = text;
        setInvitePackageState('Pasted. Press Join.', true);
        setStatus('Invite pasted');
      } catch {
        say('Reading what you copied was not allowed. Paste the invite into the box yourself.');
      }
    };
  }

  if (applyInvitePackageBtn) {
    applyInvitePackageBtn.onclick = () => {
      const raw = invitePackageInput ? String(invitePackageInput.value || '') : '';
      applyInvitePackage(raw, { join: false });
    };
  }

  if (applyJoinInvitePackageBtn) {
    applyJoinInvitePackageBtn.onclick = () => {
      const raw = invitePackageInput ? String(invitePackageInput.value || '') : '';
      applyInvitePackage(raw, { join: true });
    };
  }

  if (showInviteQrBtn) {
    showInviteQrBtn.onclick = async () => {
      const payload = getInviteQrPayload();
      if (!payload) {
        setStatus('Create a room first');
        setQrPairingState('Create a room first.', false);
        return;
      }
      const ok = await renderInviteQr(payload);
      if (ok === true) setStatus('QR code shown');
      else if (ok === false) setStatus('The QR code could not be drawn');
    };
  }

  if (clearInviteQrBtn) {
    clearInviteQrBtn.onclick = () => {
      clearInviteQr();
      setQrPairingState('QR code hidden.', null);
      setStatus('QR code hidden');
    };
  }

  if (copyJoinLinkBtn) {
    copyJoinLinkBtn.onclick = () => copyAndSay(copyJoinLinkBtn, joinLinkInput ? joinLinkInput.value : '', 'Join link copied');
  }

  if (shareJoinLinkBtn) {
    shareJoinLinkBtn.onclick = () => {
      const url = joinLinkInput ? joinLinkInput.value : '';
      if (!url) {
        setStatus('No join link to share');
        return;
      }
      shareAndSay(shareJoinLinkBtn, { title: 'Atonashi', text: translate('Atonashi join link'), url, copied: 'Join link copied' });
    };
  }

  if (includePassphraseLinkInput) {
    includePassphraseLinkInput.onchange = () => {
      updateJoinLink();
    };
  }

  if (includeIceLinkInput) {
    includeIceLinkInput.onchange = () => {
      updateJoinLink();
    };
  }
}
