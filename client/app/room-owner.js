/**
 * Whose room it is, and what only its owner can do: change the join key, and close the room.
 */

import { NOT_COMPARED } from '../capabilities.js';
import { sanitizeRoomJoinKey } from '../invite-package.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { roomIdInput, roomJoinKeyInput } from './elements.js';
import { generateRoomId, sanitizePeerId, generateRoomJoinKey, shortPeerId } from './format.js';
import { setStatus } from './activity.js';
import { updateJoinLink } from './invite.js';
import { setStateChip } from './dashboard.js';
import { VERSIONS_DIFFER } from '../link/ready.js';
import { peerAcceptsFiles } from '../link/offering.js';

const generateRoomIdBtn = document.getElementById('generate-room-id');
const generateRoomJoinKeyBtn = document.getElementById('generate-room-join-key');
const rotateRoomKeyBtn = document.getElementById('rotate-room-key');
const closeRoomBtn = document.getElementById('close-room');
const roomAuthorityEl = document.getElementById('room-authority');
const stateOwnerEl = document.getElementById('state-owner');
const roomHintEl = document.getElementById('room-hint');

export function isLocalRoomOwner() {
  return !!(page.localPeerId && page.roomOwnerPeerId && page.localPeerId === page.roomOwnerPeerId);
}

// What to do next, under the room controls.
export function renderRoomHint(gate) {
  const owner = isLocalRoomOwner();
  let text;
  if (!page.activeRoomId) {
    text = 'Create a room to own it, or join one.';
  } else if (!page.link.transportOpen) {
    text = owner
      ? 'You own this room. Share the invite, then wait for the other device.'
      : 'You are in the room. Waiting for the device that owns it.';
  } else if (!peerAcceptsFiles(page.link)) {
    text = 'Ask the other device to choose how to receive files.';
  } else if (!page.link.capabilitiesCompatible) {
    text = page.link.compatibilityReason === NOT_COMPARED ? 'The two devices are still checking each other.' : VERSIONS_DIFFER;
  } else if (gate.enabled) {
    text = owner ? 'Ready to send. You can also change the join key or close the room.' : 'Ready to send.';
  } else {
    text = gate.fileCount === 0 ? 'Choose files to send.' : gate.reason;
  }
  roomHintEl.textContent = text;
}

// "room owner: …" or "this device: …", where a device's id is kept as it is in every language.
function authorityPart(label, peerId, inRoom) {
  const part = document.createElement('span');
  if (!peerId) {
    part.textContent = `${label}: ${inRoom ? 'pending' : 'none'}`;
    return part;
  }
  const id = document.createElement('span');
  id.translate = false;
  id.textContent = shortPeerId(peerId);
  part.append(`${label}: `, id);
  return part;
}

export function renderRoomAuthority() {
  const inRoom = !!page.activeRoomId;
  const owner = isLocalRoomOwner();
  const role = inRoom
    ? (owner ? 'owner' : (page.localRoomRole === 'owner' || page.localRoomRole === 'peer' ? page.localRoomRole : 'pending'))
    : 'none';
  if (roomAuthorityEl) {
    roomAuthorityEl.replaceChildren(`role: ${role}`, ' · ', authorityPart('room owner', page.roomOwnerPeerId, inRoom),
      ' · ', authorityPart('this device', page.localPeerId, inRoom));
  }

  const canControl = !!(inRoom && owner && page.ws && page.ws.readyState === WebSocket.OPEN);
  if (rotateRoomKeyBtn) rotateRoomKeyBtn.disabled = !canControl;
  if (closeRoomBtn) closeRoomBtn.disabled = !canControl;

  if (stateOwnerEl) {
    if (!inRoom) {
      setStateChip(stateOwnerEl, 'role: none', false);
    } else if (owner) {
      setStateChip(stateOwnerEl, 'role: owner', true);
    } else if (role === 'peer') {
      setStateChip(stateOwnerEl, 'role: peer', true);
    } else {
      setStateChip(stateOwnerEl, 'role: pending', false);
    }
  }
}

function updateAuthorityStateForE2E() {
  if (!E2E_STATE) return;
  E2E_STATE.peerId = page.localPeerId || null;
  E2E_STATE.roomOwnerPeerId = page.roomOwnerPeerId || null;
  if (page.activeRoomId) {
    E2E_STATE.localRole = isLocalRoomOwner() ? 'owner' : (page.localRoomRole === 'owner' || page.localRoomRole === 'peer' ? page.localRoomRole : 'peer');
  } else {
    E2E_STATE.localRole = 'none';
  }
}

export function applyRoomAuthorityFromMessage(msg) {
  if (!msg || typeof msg !== 'object') return false;

  let changed = false;
  const t = typeof msg.type === 'string' ? msg.type : '';
  const canSetLocalPeerId = t === 'room-created' || t === 'room-joined';

  if (canSetLocalPeerId) {
    const nextPeerId = sanitizePeerId(msg.peerId);
    if (nextPeerId && nextPeerId !== page.localPeerId) {
      page.localPeerId = nextPeerId;
      changed = true;
    }
  }

  if (Object.prototype.hasOwnProperty.call(msg, 'roomOwnerPeerId')) {
    const nextOwner = sanitizePeerId(msg.roomOwnerPeerId);
    const normalizedOwner = nextOwner || null;
    if (normalizedOwner !== page.roomOwnerPeerId) {
      page.roomOwnerPeerId = normalizedOwner;
      changed = true;
    }
  }

  if (canSetLocalPeerId && typeof msg.role === 'string') {
    const normalizedRole = msg.role === 'owner' ? 'owner' : (msg.role === 'peer' ? 'peer' : null);
    if (normalizedRole && normalizedRole !== page.localRoomRole) {
      page.localRoomRole = normalizedRole;
      changed = true;
    }
  }

  if (page.activeRoomId) {
    const inferredRole = isLocalRoomOwner() ? 'owner' : 'peer';
    if (inferredRole !== page.localRoomRole) {
      page.localRoomRole = inferredRole;
      changed = true;
    }
  }

  if (changed) {
    updateAuthorityStateForE2E();
    renderRoomAuthority();
  }
  return changed;
}

export function resetRoomAuthority() {
  page.localPeerId = null;
  page.roomOwnerPeerId = null;
  page.localRoomRole = 'none';
  updateAuthorityStateForE2E();
  renderRoomAuthority();
}

export function startRoomOwner() {
  if (rotateRoomKeyBtn) {
    rotateRoomKeyBtn.onclick = () => {
      if (!page.ws || page.ws.readyState !== WebSocket.OPEN) {
        setStatus('Not connected to the server');
        return;
      }
      if (!page.activeRoomId) {
        setStatus('Not in a room');
        return;
      }
      if (!isLocalRoomOwner()) {
        setStatus('Only the owner of the room can do that');
        return;
      }

      const nextCandidate = sanitizeRoomJoinKey(roomJoinKeyInput ? roomJoinKeyInput.value : '');
      const payload = { type: 'rotate-room-join-key' };
      if (nextCandidate && nextCandidate !== page.activeRoomJoinKey) {
        payload.roomJoinKey = nextCandidate;
      }

      try {
        page.ws.send(JSON.stringify(payload));
        setStatus('Changing the join key');
      } catch {
        setStatus('Could not change the join key');
      }
    };
  }

  if (closeRoomBtn) {
    closeRoomBtn.onclick = () => {
      if (!page.ws || page.ws.readyState !== WebSocket.OPEN) {
        setStatus('Not connected to the server');
        return;
      }
      if (!page.activeRoomId) {
        setStatus('Not in a room');
        return;
      }
      if (!isLocalRoomOwner()) {
        setStatus('Only the owner of the room can do that');
        return;
      }

      try {
        page.ws.send(JSON.stringify({ type: 'close-room' }));
        setStatus('Closing the room');
      } catch {
        setStatus('Could not close the room');
      }
    };
  }

  if (roomIdInput) {
    roomIdInput.oninput = () => {
      updateJoinLink();
    };
  }

  if (roomJoinKeyInput) {
    roomJoinKeyInput.oninput = () => {
      updateJoinLink();
    };
  }

  if (generateRoomIdBtn && roomIdInput) {
    generateRoomIdBtn.onclick = () => {
      roomIdInput.value = generateRoomId();
      updateJoinLink();
    };
  }

  if (generateRoomJoinKeyBtn && roomJoinKeyInput) {
    generateRoomJoinKeyBtn.onclick = () => {
      roomJoinKeyInput.value = generateRoomJoinKey();
      updateJoinLink();
    };
  }
}
