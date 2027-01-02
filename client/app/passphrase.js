/**
 * The passphrase as this device has it: typed, made up or cleared.
 */

import { wordsFor } from '../button-answer.js';
import { translate } from '../i18n.js';
import { sanitizePassphrase } from '../crypto.js';
import { CAN_SHARE } from './abilities.js';
import { page } from './state.js';
import { passphraseInput, sharePassphraseBtn, togglePassphraseBtn } from './elements.js';
import { setStatus } from './activity.js';
import { updateJoinLink, copyAndSay, shareAndSay } from './invite.js';
import { updateSendButton, renderPeerState } from './dashboard.js';
import { sendReadySignal } from '../link/ready.js';
import {
  resetPassphraseVerification, schedulePassphraseHandshakeAfterTyping,
} from '../link/passphrase-proof.js';

const generatePassphraseBtn = document.getElementById('generate-passphrase');
const copyPassphraseBtn = document.getElementById('copy-passphrase');
const clearPassphraseBtn = document.getElementById('clear-passphrase');

export function getLocalPassphrase() {
  if (!passphraseInput) return null;
  return sanitizePassphrase(passphraseInput.value);
}

export function getLocalCryptoMode() {
  return getLocalPassphrase() ? 'passphrase' : 'none';
}

export function generateEphemeralPassphrase() {
  // 96-bit random => 24 hex chars, grouped for readability.
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex.match(/.{1,4}/g).join('-');
}

export function onPassphraseChanged() {
  for (const l of page.links) resetPassphraseVerification(l);

  // Update UI and send button gating.
  renderPeerState();
  updateSendButton();
  updateJoinLink();
  if (sharePassphraseBtn) sharePassphraseBtn.disabled = !getLocalPassphrase();

  for (const l of page.links) {
    // Keep the peer informed of our crypto mode, ready or not.
    if (page.localReady || l.transportOpen) {
      try { sendReadySignal(l); } catch {}
    }

    // Prove the new passphrase, or the keys without one, once the person stops typing,
    // then keep proving it until the peer answers with theirs.
    if (l.transportOpen) schedulePassphraseHandshakeAfterTyping(l);
  }
}

export function startPassphrase() {
  if (sharePassphraseBtn) sharePassphraseBtn.hidden = !CAN_SHARE;
  if (sharePassphraseBtn) sharePassphraseBtn.disabled = true;

  if (copyPassphraseBtn) {
    copyPassphraseBtn.onclick = () => {
      const p = getLocalPassphrase();
      if (!p) {
        setStatus('No passphrase to copy');
        return;
      }
      copyAndSay(copyPassphraseBtn, p, 'Passphrase copied');
    };
  }

  if (sharePassphraseBtn) {
    sharePassphraseBtn.onclick = () => {
      const p = getLocalPassphrase();
      if (!p) {
        setStatus('No passphrase to share');
        return;
      }
      shareAndSay(sharePassphraseBtn, { title: translate('Atonashi passphrase'), text: p, copied: 'Passphrase copied' });
    };
  }

  if (passphraseInput) {
    passphraseInput.oninput = onPassphraseChanged;
  }

  if (generatePassphraseBtn && passphraseInput) {
    generatePassphraseBtn.onclick = () => {
      passphraseInput.value = generateEphemeralPassphrase();
      onPassphraseChanged();
    };
  }

  if (clearPassphraseBtn && passphraseInput) {
    clearPassphraseBtn.onclick = () => {
      passphraseInput.value = '';
      onPassphraseChanged();
    };
  }

  if (togglePassphraseBtn && passphraseInput) {
    togglePassphraseBtn.onclick = () => {
      const reveal = !passphraseInput.classList.toggle('is-covered');
      wordsFor(togglePassphraseBtn, reveal, 'Hide', 'Show');
      togglePassphraseBtn.setAttribute('aria-pressed', String(reveal));
    };
  }
}
