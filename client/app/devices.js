/**
 * Several devices at once
 *
 * The device that made a room can add seats to it, one device at a time, and holds a
 * connection to each device that takes one. What it sends goes to the devices ticked in its
 * list, and each of them can send back. A guest's page has one connection, to the host, and one to
 * each other guest once everyone sends to everyone. A seat a device drops out of stays
 * its seat, so an invite that leaks gets nobody in that it would not have got in before.
 */

import { DEFAULT_ROOM_SEATS, MAX_ROOM_SEATS, page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { inviteCardEl, tickAllBtn, withdrawSeatBtn } from './elements.js';
import { sanitizePeerId } from './format.js';
import { addActivity } from './activity.js';
import { scheduleOverallRender } from './progress.js';
import { renderSecurityCode } from './check.js';
import { isLocalRoomOwner } from './room-owner.js';
import { showNotice } from './guide.js';
import { updateSendButton, renderPeerState } from './dashboard.js';
import { goThere } from './into-view.js';
import { circleHost, circleGuest, CIRCLE_STATES } from './everyone.js';
import { renderJoinCode } from './join-codes.js';
import { board } from './write-and-draw.js';
import { cleanup } from './leaving.js';
import { getSendGateState, isSessionVerified } from '../link/ready.js';
import { bindPeer, destroy } from '../link/link.js';
import { createPeerLink } from '../link/state.js';

const devicesEl = document.getElementById('devices');
const devicesLabelEl = document.getElementById('devices-label');
const deviceListEl = document.getElementById('device-list');
const addDeviceBtn = document.getElementById('add-device');
const sendEyebrowEl = document.getElementById('send-eyebrow');

// The host of a room it has opened to more than one guest, or a guest connected to others.
export function multiDevice() {
  return page.links.length > 1 || (!!page.isInitiator && page.roomSeats > DEFAULT_ROOM_SEATS);
}

// The connections that have a device, and whether the room has a seat for one more.
export function seatedLinks() {
  return page.links.filter((l) => l.peerId);
}

export function seatFree() {
  return !!page.isInitiator && seatedLinks().length + 1 < page.roomSeats;
}

export function anyLinkOpen() {
  return page.links.some((l) => l.transportOpen);
}

export function anyLinkRecovering() {
  return page.links.some((l) => l.linkRecoveryActive);
}

// Every connection is being restored: nothing can move until one is back.
export function allLinksDown() {
  return page.links.length > 0 && page.links.every((l) => l.linkRecoveryActive);
}

// What a device is called in the list, its rows and its notices: its own name, numbered
// when two have the same one.
export function deviceLabel(l, fallback = 'The other device') {
  const name = l && l.deviceName;
  if (!name) return fallback;
  const same = page.links.filter((x) => x.deviceName === name);
  return same.length > 1 && same.includes(l) ? `${name} (${same.indexOf(l) + 1})` : name;
}

// The connection a message from the signaling server is about: the guest's one, or the
// host's to the device it names.
export function linkOfPeer(peerId) {
  if (!page.isInitiator) return page.link;
  const id = sanitizePeerId(peerId);
  return (id && page.links.find((l) => l.peerId === id)) || null;
}

// A device entered the room: the connection it had, if it is coming back; else one waiting
// for a device; else a new one. A room that takes one guest has one connection, whoever
// comes.
export function linkForArrival(peerId, sid) {
  let l = (sid && page.links.find((x) => x.peerMarker === sid))
    || page.links.find((x) => !x.peerPresent && !x.transportOpen && !x.linkRecoveryActive)
    || (multiDevice() ? null : page.link);
  if (!l) {
    l = createPeerLink();
    page.links.push(l);
  }
  bindPeer(l, peerId, sid);
  return l;
}

// One device's connection is over for good. While others are connected only it goes and
// `gone` says so; its seat goes with it unless `keepSeat`. True when it was the last one:
// then the session ends as it always has, and the caller says why.
export function endLink(l, gone, { keepSeat = false } = {}) {
  if (!page.links.includes(l)) return false;
  // To a guest, its connection to the device that made the room is the room.
  if (page.links.length < 2 || (!page.isInitiator && !l.side)) {
    cleanup();
    return true;
  }
  destroy(l);
  page.links = page.links.filter((x) => x !== l);
  if (page.link === l) {
    page.link = page.links[0];
    renderSecurityCode(page.link.securityCode);
  }
  board.keep(page.links);
  if (l.side) circleGuest.ended(l);
  else circleHost.gone(l);
  if (!keepSeat && l.peerId) releaseSeat(l.peerId);
  addActivity('conn', 'One device left the session; the others stay connected');
  if (gone) showNotice(gone);
  renderPeerState();
  updateSendButton();
  scheduleOverallRender({ now: true });
  return false;
}

export function requestSeats(seats) {
  const wanted = Math.min(MAX_ROOM_SEATS, Math.max(DEFAULT_ROOM_SEATS, seats));
  if (!page.isInitiator || !page.ws || page.ws.readyState !== WebSocket.OPEN || !isLocalRoomOwner()) return false;
  try {
    page.ws.send(JSON.stringify({ type: 'room-seats', seats: wanted }));
  } catch {
    return false;
  }
  page.roomSeats = wanted;
  return true;
}

// A device gone for good gives its seat up, so that an invite or code somebody else holds
// does not get a device in where it was. The server takes the device out as well, if it is
// still in the room, and says how many seats are left.
function releaseSeat(peerId) {
  page.roomSeats = Math.max(DEFAULT_ROOM_SEATS, page.roomSeats - 1);
  if (!page.ws || page.ws.readyState !== WebSocket.OPEN || !isLocalRoomOwner()) return false;
  try {
    page.ws.send(JSON.stringify({ type: 'remove-peer', peerId }));
  } catch {
    return false;
  }
  return true;
}

function addDevice() {
  if (seatedLinks().length >= MAX_ROOM_SEATS - 1 || seatFree()) return;
  if (!requestSeats(seatedLinks().length + 2)) {
    showNotice({ title: 'Lost the connection to the server', text: 'Adding a device needs the connection to the server. Try again in a moment.' });
    return;
  }
  addActivity('conn', 'Added a seat for one more device');
  renderPeerState();
  updateSendButton();
  // Its code is above the button that asks for it.
  const { top } = inviteCardEl.getBoundingClientRect();
  if (top < 0 || top > window.innerHeight / 2) goThere(inviteCardEl);
}

// The seat offered to one more device is taken back: its invite and code stop working.
function withdrawSeat() {
  if (!seatFree() || !anyLinkOpen()) return;
  requestSeats(seatedLinks().length + 1);
  page.hostJoinCode = null;
  renderJoinCode();
  renderPeerState();
  updateSendButton();
}

// The host sends one device out of the room; the others stay.
function removeDevice(l) {
  if (!page.links.includes(l) || page.links.length < 2) return;
  if (!page.ws || page.ws.readyState !== WebSocket.OPEN) {
    showNotice({ title: 'Lost the connection to the server', text: 'Removing a device needs the connection to the server. Try again in a moment.' });
    return;
  }
  addActivity('conn', `Removed ${deviceLabel(l)} from the session`);
  endLink(l, null);
}

// Where files and messages go: the ticked devices that are connected, or the one there is.
export function sendTargets() {
  if (!multiDevice()) return [page.link];
  return page.links.filter((l) => l.ticked && l.transportOpen);
}

// The send gate for the page: every device a send goes to has to pass its own.
export function getPageSendGate(opts = {}) {
  if (!multiDevice()) return getSendGateState(page.link, opts);
  const targets = sendTargets();
  if (targets.length === 0) {
    const base = getSendGateState(page.link, opts);
    const waiting = page.links.find((l) => l.ticked && !l.transportOpen);
    return {
      ...base,
      enabled: false,
      idle: false,
      reason: waiting ? `Waiting for ${deviceLabel(waiting)} to connect` : 'Tick at least one device to send to',
    };
  }
  let gate = null;
  for (const l of targets) {
    const g = getSendGateState(l, opts);
    if (!g.enabled && !g.idle) return { ...g, reason: `${deviceLabel(l)}: ${g.reason}` };
    if (!gate || !g.enabled) gate = g;
  }
  return gate;
}

// A device's line in the list: what it is waiting for, if anything.
function deviceStatus(l) {
  if (!l.transportOpen) return { text: l.linkRecoveryActive ? 'Reconnecting…' : 'Connecting…', tone: 'wait' };
  const g = getSendGateState(l, { ignoreFiles: true });
  if (!g.enabled) return { text: g.reason, tone: 'wait' };
  // How it is connected, and what it has said to sending to everyone.
  const parts = ['Ready'];
  if (l.side && l.transport.relay) parts.push('through the device that opened the room');
  else if (l.connectionRoute === 'relay') parts.push('through a relay');
  const said = page.isInitiator ? CIRCLE_STATES[circleHost.stateOf(l)] : (!l.side && page.links.length > 1 && 'opened the room');
  if (said) parts.push(said);
  return { text: parts.join(' · '), tone: 'ok' };
}

// Each device's line, kept from one render to the next so that a tick box keeps its focus.
const deviceRows = new WeakMap();

function deviceRow(l) {
  let row = deviceRows.get(l);
  if (row) return row;
  const item = document.createElement('li');
  item.className = 'device';
  const pick = document.createElement('label');
  pick.className = 'device-pick';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.setAttribute('form', 'nothing-kept');
  box.onchange = () => {
    l.ticked = box.checked;
    updateSendButton();
  };
  const text = document.createElement('span');
  text.className = 'device-text';
  const name = document.createElement('span');
  name.className = 'device-name';
  name.translate = false;
  const meta = document.createElement('span');
  meta.className = 'device-meta';
  const state = document.createElement('span');
  state.className = 'device-status';
  // Each connection has its own code: the same code on the device it names shows that nobody
  // sits between the two.
  const code = document.createElement('span');
  code.className = 'device-code';
  const digits = document.createElement('b');
  digits.translate = false;
  code.append('Security code ', digits);
  meta.append(state, code);
  text.append(name, meta);
  pick.append(box, text);
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'btn device-remove';
  remove.textContent = 'Remove';
  remove.onclick = () => removeDevice(l);
  item.append(pick, remove);
  row = { item, box, name, state, code, remove };
  deviceRows.set(l, row);
  return row;
}

export function renderDevices() {
  if (!devicesEl || !deviceListEl) return;
  const shown = !!page.activeRoomId && anyLinkOpen();
  const many = multiDevice() && page.links.length > 1;
  devicesEl.hidden = !shown;
  document.body.classList.toggle('multi-device', many);
  if (devicesLabelEl) devicesLabelEl.textContent = many ? 'Send to' : 'Connected to';
  renderSecurityCode(page.link.securityCode);
  if (sendEyebrowEl) sendEyebrowEl.textContent = many ? 'Files going to the devices you tick' : 'Files going to the other device';
  if (tickAllBtn) tickAllBtn.hidden = !many || page.links.every((l) => l.ticked || !l.transportOpen);
  if (addDeviceBtn) {
    const full = seatedLinks().length >= MAX_ROOM_SEATS - 1;
    addDeviceBtn.hidden = !page.isInitiator;
    addDeviceBtn.disabled = seatFree() || full || !page.ws || page.ws.readyState !== WebSocket.OPEN || !isLocalRoomOwner();
    addDeviceBtn.textContent = full ? 'The room is full' : 'Add a device';
  }
  const items = [];
  for (const [i, l] of page.links.entries()) {
    const label = deviceLabel(l, `Device ${i + 1}`);
    for (const el of l.labels) el.textContent = label;
    if (!shown || (!many && !l.transportOpen)) continue;
    const row = deviceRow(l);
    const status = deviceStatus(l);
    row.item.dataset.tone = status.tone;
    row.name.textContent = label;
    row.box.hidden = !many;
    row.box.checked = l.ticked;
    row.box.setAttribute('aria-label', `Send to ${label}`);
    row.state.textContent = status.text;
    row.code.lastChild.textContent = many ? l.securityCode : '';
    row.code.hidden = !many || !l.securityCode;
    // Checked with a code, an invite link or by scanning.
    row.code.toggleAttribute('data-checked', !!(l.transportOpen && l.checkedBy));
    row.remove.hidden = !many || !page.isInitiator;
    row.remove.setAttribute('aria-label', `Remove ${label}`);
    items.push(row.item);
  }
  const current = Array.from(deviceListEl.children);
  if (current.length !== items.length || current.some((el, i) => el !== items[i])) {
    deviceListEl.replaceChildren(...items);
  }
  if (E2E_STATE) {
    E2E_STATE.roomSeats = page.roomSeats;
    E2E_STATE.devices = page.links.map((l) => ({
      peerId: l.peerId,
      name: l.deviceName,
      ticked: l.ticked,
      transportOpen: !!l.transportOpen,
      verified: isSessionVerified(l),
      peerReady: !!l.peerReady,
      recovering: !!l.linkRecoveryActive,
      securityCode: l.securityCode,
      ...(l.side && { side: l.side.id, first: l.side.first, through: !!l.transport?.relay }),
    }));
  }
}

export function startDevices() {
  if (addDeviceBtn) addDeviceBtn.onclick = addDevice;
  if (withdrawSeatBtn) withdrawSeatBtn.onclick = withdrawSeat;
}
