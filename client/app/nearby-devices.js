/**
 * Devices on the same network (nearby.js): who is there, asking one, and being asked.
 */

import { NearbyClient } from '../nearby.js';
import { drawDevice } from '../marks.js';
import { SIGNALING_URL } from './address.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import {
  roomIdInput, roomJoinKeyInput, passphraseInput, guideDetailEl, nearbyListEl,
} from './elements.js';
import { setStatus } from './activity.js';
import { onPassphraseChanged } from './passphrase.js';
import { dashboardRequested } from './views.js';
import { renderExperience } from './dashboard.js';
import { setAwaited } from './into-view.js';
import { tellArrival } from './arrivals.js';
import { createRoom, joinRoom } from './rooms.js';

const nearbyStatusEl = document.getElementById('nearby-status');
const nearbyRequestEl = document.getElementById('nearby-request');
const nearbyRequestTextEl = document.getElementById('nearby-request-text');
const nearbyAcceptBtn = document.getElementById('nearby-accept');
const nearbyDeclineBtn = document.getElementById('nearby-decline');
const nearbyWithdrawBtn = document.getElementById('nearby-withdraw');
const nearbyVisibleEl = document.getElementById('nearby-visible');
export const nearby = new NearbyClient({
  url: SIGNALING_URL,
  // Its connection is also how the page notices that the server is out of reach.
  onChange: (state) => {
    renderNearby(state);
    renderExperience();
  },
  onAccepted: startNearbyRoom,
  onRoom: joinNearbyRoom,
});

// Devices on the same network, while the first screen is open (client/nearby.js).
const DEVICE_WORDS = { phone: 'Phone', tablet: 'Tablet', computer: 'Computer' };

function nearbyWanted() {
  return !!(!page.nearbyHeldForStartUp && !page.noteFromLink && dashboardRequested && !page.activeRoomId && !page.ws && !page.roomEntryInFlight && !page.offline
    && (!nearbyVisibleEl || nearbyVisibleEl.checked));
}

export function syncNearby() {
  const asking = nearby.state.asking;
  // A room being handed over keeps the connection until it has gone.
  if (nearbyWanted() || (asking && asking.accepted)) nearby.start();
  else nearby.stop();
}

let nearbyNote = '';
let nearbyAsked = null;
function renderNearby(state) {
  if (!nearbyStatusEl || !nearbyListEl) return;
  let status;
  if (nearbyVisibleEl && !nearbyVisibleEl.checked) {
    status = 'Hidden: devices on this network cannot see this one, and it does not look for them.';
  } else if (state.unavailable) {
    // This device comes through Tor (client/nearby.js).
    status = state.unavailable === 'tor'
      ? 'Not shown through Tor: everyone on Tor shares a few addresses with strangers, so Atonashi cannot tell which devices are near you. Use an invite link or a code instead.'
      : 'Nearby devices are not available here. Use an invite link or a code instead.';
  } else if (!state.on) {
    status = 'Looking for devices on this network…';
  } else if (state.asking) {
    status = state.asking.accepted
      ? `${state.asking.name} accepted. Connecting…`
      : `Waiting for ${state.asking.name} to answer…`;
  } else {
    status = state.self ? `This device appears as ${state.self.name}.` : '';
    if (state.peers.length === 0) status += ' No other device here yet: open Atonashi on it, on the same Wi\u2011Fi.';
  }
  nearbyStatusEl.textContent = `${state.note} ${status}`.trim();
  // Told in the head of the page too, where it may have been asked.
  if (state.note && state.note !== nearbyNote) setStatus(state.note);
  nearbyNote = state.note;

  // The head of the page tells who asks this device, and whom it asks, in place of what to do first.
  const { asking, asked } = state;
  if (nearbyRequestEl) {
    nearbyRequestEl.hidden = !(asking || asked);
    guideDetailEl.parentElement.hidden = !nearbyRequestEl.hidden;
    nearbyRequestEl.setAttribute('role', asked ? 'alertdialog' : 'group');
    nearbyRequestTextEl.textContent = status;
    if (asked) {
      nearbyRequestTextEl.textContent = asked.accepted
        ? `Connecting to ${asked.name}…`
        : `${asked.name} (${DEVICE_WORDS[asked.device].toLowerCase()}) wants to connect.`;
    }
    nearbyAcceptBtn.hidden = !asked || asked.accepted;
    nearbyDeclineBtn.hidden = !asked || asked.accepted;
    nearbyWithdrawBtn.hidden = !!asked || !asking || asking.accepted;
  }
  setAwaited(nearbyRequestEl, asked && !asked.accepted ? 'A device wants to connect' : '', { answer: true });
  if (asked && asked !== nearbyAsked) tellArrival('nearby');
  nearbyAsked = asked;

  const busy = !!(asking || asked);
  nearbyListEl.replaceChildren(...state.peers.map((peer) => {
    const waiting = !!asking && asking.id === peer.id;
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn nearby-device';
    button.dataset.id = peer.id;
    button.disabled = busy;
    button.toggleAttribute('data-asked', waiting);
    const name = document.createElement('span');
    name.translate = false;
    name.textContent = peer.name;
    const kind = document.createElement('span');
    kind.className = 'nearby-device-kind';
    kind.textContent = waiting ? 'Waiting for an answer…' : DEVICE_WORDS[peer.device];
    button.append(drawDevice(peer.device), name, kind);
    item.append(button);
    if (waiting && !asking.accepted) {
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'btn btn-quiet';
      cancel.dataset.cancel = '';
      cancel.textContent = 'Cancel';
      item.append(cancel);
    }
    return item;
  }));

  if (E2E_STATE) {
    E2E_STATE.nearby = {
      on: state.on,
      self: state.self ? state.self.name : '',
      peers: state.peers.map((p) => p.name),
      asking: state.asking ? state.asking.name : '',
      asked: asked ? asked.name : '',
      note: state.note,
    };
  }
}

function clearPassphraseForNearby() {
  if (passphraseInput && passphraseInput.value) {
    passphraseInput.value = '';
    onPassphraseChanged();
  }
}

// The device asked has said yes: make a fresh room and hand it over.
async function startNearbyRoom() {
  if (roomIdInput) roomIdInput.value = '';
  if (roomJoinKeyInput) roomJoinKeyInput.value = '';
  clearPassphraseForNearby();
  const room = await createRoom({ generatePassphrase: false, joinCode: false, linkKey: false });
  if (room) nearby.handOver(room.roomId, room.roomJoinKey);
  else nearby.withdraw();
  syncNearby();
}

async function joinNearbyRoom({ roomId, roomJoinKey }) {
  if (roomIdInput) roomIdInput.value = roomId;
  if (roomJoinKeyInput) roomJoinKeyInput.value = roomJoinKey;
  page.inviteLinkKey = null;
  clearPassphraseForNearby();
  await joinRoom();
}

export function startNearbyDevices() {
  if (nearbyListEl) {
    nearbyListEl.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest('[data-cancel]')) {
        nearby.withdraw();
        return;
      }
      const device = target.closest('button[data-id]');
      if (device) nearby.ask(device.dataset.id);
    });
  }
  if (nearbyAcceptBtn) nearbyAcceptBtn.onclick = () => nearby.answer(true);
  if (nearbyDeclineBtn) nearbyDeclineBtn.onclick = () => nearby.answer(false);
  if (nearbyWithdrawBtn) nearbyWithdrawBtn.onclick = () => nearby.withdraw();
  if (nearbyVisibleEl) {
    nearbyVisibleEl.onchange = () => {
      syncNearby();
      renderNearby(nearby.state);
    };
  }
}
