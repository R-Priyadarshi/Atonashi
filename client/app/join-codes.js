/**
 * Join codes
 *
 * A room waiting for its guest can be entered with a code read out loud (join-code.js).
 * The server knows only the code's first group of digits, which names the room. Both
 * devices put the whole code into CPace (cpace.js), bound to this connection's two
 * certificates and greetings: each sends one share, and the two arrive at the same key
 * only if they hold the same code. A device with a wrong code learns nothing it could test
 * other guesses against. The key carries the host's passphrase across, and from there on
 * it is an ordinary passphrase session.
 */

import { wordsFor } from '../button-answer.js';
import { makeJoinCode, formatJoinCode, readJoinCode, joinCodesSupported } from '../join-code.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { joinCodeInput, joinWithCodeBtn } from './elements.js';
import { RUNTIME_CONFIG_READY, hidingNeedsRelay } from './servers.js';
import { updateJoinLink } from './invite.js';
import { isLocalRoomOwner } from './room-owner.js';
import { clearNotice } from './guide.js';
import { renderPeerState } from './dashboard.js';
import { multiDevice, seatFree } from './devices.js';
import { connectSignaling } from './server-line.js';
import { handleRoomFailure, beginRoomEntry, enteredRoomAsGuest } from './rooms.js';

const joinCodeValueEl = document.getElementById('join-code-value');
const newJoinCodeBtn = document.getElementById('new-join-code');
const joinCodeEntryEl = document.getElementById('join-code-entry');
const joinCodeStateEl = document.getElementById('join-code-state');

export function renderJoinCode() {
  const code = page.hostJoinCode ? page.hostJoinCode.code : '';
  if (joinCodeEntryEl) joinCodeEntryEl.hidden = page.joinCodesUsable === false;
  if (joinCodeValueEl) {
    const shown = code ? formatJoinCode(code) : '';
    if (joinCodeValueEl.textContent !== shown) {
      joinCodeValueEl.replaceChildren(...[...shown].map((digit, i) => {
        const el = document.createElement('span');
        el.textContent = digit;
        el.style.setProperty('--n', i);
        return el;
      }));
    }
    joinCodeValueEl.hidden = !code;
  }
  if (newJoinCodeBtn) wordsFor(newJoinCodeBtn, code, 'New code', 'Get a code');
  if (E2E_STATE) E2E_STATE.joinCode = code;
}

// The server's answer replaces any code shown before, which then stops working.
export function requestJoinCode() {
  if (page.joinCodesUsable !== true || !page.activeRoomId || !isLocalRoomOwner()) return;
  if (multiDevice() ? !seatFree() : page.link.transportOpen) return;
  if (!page.ws || page.ws.readyState !== WebSocket.OPEN) return;
  try { page.ws.send(JSON.stringify({ type: 'room-code' })); } catch {}
}

export function handleRoomCode(msg) {
  const nameplate = typeof msg.nameplate === 'string' && /^[0-9]{3,8}$/.test(msg.nameplate) ? msg.nameplate : '';
  if (!nameplate || msg.roomId !== page.activeRoomId) return;
  page.hostJoinCode = { code: makeJoinCode(nameplate) };
  renderJoinCode();
}

// A device that came with the code is checked with it on its own connection. Whoever comes
// in uses the code up, unless the room still has a seat for it.
export function noteRoomEntered(byCode, l) {
  if (!page.hostJoinCode) return;
  if (byCode) l.joinCode = page.hostJoinCode.code;
  if (byCode || !seatFree()) page.hostJoinCode = null;
  // The next free seat gets a code of its own.
  if (byCode && seatFree()) requestJoinCode();
  renderJoinCode();
}

const JOIN_CODE_HINTS = {
  empty: 'Type the join code shown on the other device.',
  'not-a-code': 'A join code is a row of digits, like 427 913 802. Check that none is missing.',
  typo: 'One of the digits looks wrong. Check the code with the other device.',
};

function setJoinCodeState(text, ok) {
  if (!joinCodeStateEl) return;
  joinCodeStateEl.textContent = text || '';
  joinCodeStateEl.classList.toggle('is-ok', !!ok);
  joinCodeStateEl.classList.toggle('is-warn', !ok);
}

// Enter the room a join code names. Only its room number goes to the server;
// the whole code stays here until the two devices have checked it against each other.
export async function joinWithCode(text, hint = setJoinCodeState) {
  const read = readJoinCode(text);
  if (!read.ok) {
    hint(JOIN_CODE_HINTS[read.reason], false);
    return;
  }
  if (page.joinCodesUsable !== true) {
    hint('This browser cannot check join codes. Update it, or use the invite link or QR code.', false);
    return;
  }
  if (!beginRoomEntry()) return;
  try {
    clearNotice();
    hint('', true);
    try { await RUNTIME_CONFIG_READY; } catch {}
    if (hidingNeedsRelay()) return;
    // A code is all this connection is checked with.
    page.inviteLinkKey = null;
    page.typedJoinCode = read.code;
    await connectSignaling(null, false, null, read.nameplate);
    enteredRoomAsGuest();
  } catch (err) {
    page.typedJoinCode = null;
    if (!(err && err.superseded)) handleRoomFailure(err, { code: true });
  } finally {
    page.roomEntryInFlight = false;
  }
}

// Whether this browser can check codes at all is known a moment after the page has started.
export function askForJoinCodes() {
  joinCodesSupported().then((ok) => {
    page.joinCodesUsable = ok;
    renderJoinCode();
    // Links made before the answer came gain their secret.
    updateJoinLink();
    renderPeerState();
    // A room opened before the answer came still gets its code.
    if (ok && !page.hostJoinCode) requestJoinCode();
  });
}

export function startJoinCodes() {
  if (joinWithCodeBtn) {
    joinWithCodeBtn.onclick = () => { joinWithCode(joinCodeInput ? joinCodeInput.value : ''); };
  }

  if (joinCodeInput) {
    joinCodeInput.oninput = () => setJoinCodeState('', true);
    joinCodeInput.onkeydown = (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      joinWithCode(joinCodeInput.value);
    };
  }

  if (newJoinCodeBtn) {
    newJoinCodeBtn.onclick = () => requestJoinCode();
  }
}
