/**
 * Everyone sends to everyone
 *
 * The device that made a room of several can have its guests connected with each other as well: each
 * that joins in with every other one that does (circle.js). It says so with a tick under the list of
 * devices. A guest is asked once, as the others will see its name and maybe its address, and has the
 * same tick from then on, to leave or to join in later.
 */

import { englishText } from '../i18n.js';
import { CircleHost, CircleGuest, inPieces } from '../circle.js';
import { peerSupportsFeature, FEATURE_CIRCLE } from '../capabilities.js';
import { HAS_WEBRTC } from './address.js';
import { localCapabilities } from './abilities.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { tickAllBtn } from './elements.js';
import { addActivity } from './activity.js';
import { showNotice } from './guide.js';
import { updateSendButton } from './dashboard.js';
import { tellArrival } from './arrivals.js';
import { deviceLabel, endLink } from './devices.js';
import { sendLiveMessage } from './live-line.js';
import { screenRow } from './screen.js';
import { sendLeaving, getSendGateState } from '../link/ready.js';
import { letGoodbyeLeave } from '../link/app-frames.js';
import { goThrough, sideIsHere, takeSignal } from '../link/connecting.js';
import { createPeerLink } from '../link/state.js';

const circleRowEl = document.getElementById('circle-row');
const circleOnEl = document.getElementById('circle-on');
const circleNoteEl = document.getElementById('circle-note');

// The part of the device that made the room, and that of a guest.
export const circleHost = new CircleHost({
  say: sendLiveMessage,
  push: passOn,
  name: (l) => l.deviceName,
  changed: updateSendButton,
});

export const circleGuest = new CircleGuest({
  say: (message) => sendLiveMessage(page.link, message),
  push: passAlong,
  buffered: () => page.link.transport?.channel?.bufferedAmount || 0,
  connect: meetGuest,
  signal: takeSignal,
  through: goThrough,
  reachable: sideIsHere,
  end: partFromGuest,
  changed: updateSendButton,
});

const circleEarly = new WeakMap(); // transport -> what came over it before it was checked here
const passing = new WeakMap(); // transport -> the bytes that wait to be passed on over it

export const CIRCLE_STATES = Object.freeze({ in: 'joined in', out: 'only with this device', asked: 'asked to join in' });
// How long two guests that find no way to each other wait before they try again, at most.
export const SIDE_TRY_MOST_MS = 30_000;
// What may wait here for a device that takes it slower than another one sends it.
const PASS_MOST_BYTES = 64 * 1024 * 1024;
const CIRCLE_EARLY_MOST = 64;

// Whether this device and the other end of a connection can speak of it: over one that is checked,
// between the device that made the room and a guest.
function speaksOfCircle(l) {
  return !l.side && !!l.peerSessionToken && getSendGateState(l, { text: true }).enabled && knowsCircle(l);
}

function knowsCircle(l) {
  return [l.peerCapabilities, localCapabilities()].every((caps) => peerSupportsFeature(caps, FEATURE_CIRCLE));
}

export function followCircle() {
  for (const l of page.links) {
    if (l.side) continue;
    const here = speaksOfCircle(l);
    if (page.isInitiator) circleHost.follow(l, here);
    else circleGuest.follow(here);
    const early = here && circleEarly.get(l.transport);
    if (!early) continue;
    circleEarly.delete(l.transport);
    for (const said of early) takeCircle(l, said);
  }
  renderCircle();
}

// A word about it, or a frame from one guest to another. The other device may have checked the
// connection first: what it says until this one has, too, waits.
export function takeCircle(l, said) {
  if (l.side) return;
  if (!speaksOfCircle(l)) {
    const early = circleEarly.get(l.transport) || [];
    if (early.length < CIRCLE_EARLY_MOST) circleEarly.set(l.transport, [...early, said]);
  } else if (said instanceof Uint8Array) {
    if (page.isInitiator) circleHost.carry(l, said);
    else circleGuest.carried(said);
  } else if (said.t === 'pass') {
    if (page.isInitiator) circleHost.pass(l, said);
    else circleGuest.passed(said);
  } else if (page.isInitiator) {
    circleHost.answer(l, said.on === true);
  } else {
    const met = page.links.length > 1;
    circleGuest.take(said);
    if (met && !circleGuest.on) {
      showNotice({
        tone: 'info',
        title: 'Sending to everyone was turned off',
        text: `This device sends only to ${deviceLabel(page.link, 'the device that opened the room')} again.`,
      });
    }
  }
}

// On the device that made the room: a frame from one guest goes on to another, in its turn.
function passOn(l, frame) {
  const { transport } = l;
  const waiting = passing.get(transport) || 0;
  if (!transport || !l.transportOpen || waiting + frame.byteLength > PASS_MOST_BYTES) return false;
  passing.set(transport, waiting + frame.byteLength);
  const sent = inPieces(frame, transport.mostBytes).map((piece) => transport.send(piece));
  Promise.allSettled(sent).then(() => passing.set(transport, passing.get(transport) - frame.byteLength));
  return true;
}

// On a guest: a frame for another one leaves. How much waits is seen to where it is made (relay.js).
function passAlong(frame) {
  const { transport } = page.link;
  return !!transport && page.link.transportOpen && inPieces(frame, transport.mostBytes).every((piece) => transport.sendAtOnce(piece));
}

function meetGuest(side) {
  const l = createPeerLink(side);
  page.links.push(l);
  return l;
}

// Each of the two says goodbye, so that neither takes the end for a broken connection.
async function partFromGuest(l) {
  l.ticked = false;
  sendLeaving(l);
  await letGoodbyeLeave(l);
  endLink(l, null);
}

function answerCircle(yes) {
  circleGuest.answer(yes);
  addActivity('conn', yes ? 'Joined in: every device of the room that did can be sent to' : 'Not joined in to send to everyone');
}

function askAboutCircle() {
  page.circleRow = screenRow(page.link, 'in', 'Everyone sends to everyone');
  page.circleRow.setStatus('Waiting for you');
  page.circleRow.setOutcome(`Join in, and this device can send to every other one here that does, and they to this one. ${circleSeen()}`);
  page.circleRow.setActions([
    { label: 'Join in', title: 'Send to everyone, and let everyone send here', primary: true, onClick: () => answerCircle(true) },
    { label: 'Not now', title: 'Send only to the device that opened the room', onClick: () => answerCircle(false) },
  ]);
  page.circleRow.setAwaited('A question for you', { answer: true });
  tellArrival('circle');
}

// What the other guests learn of this one.
function circleSeen() {
  return page.hideAddress || !HAS_WEBRTC
    ? 'The others see this device’s name. Its network address stays hidden.'
    : 'The others see this device’s name and, where two connect directly, its network address.';
}

function settleCircleRow() {
  const { on, joined } = circleGuest;
  if (on && joined === null) return;
  page.circleRow.setActions([]);
  if (!on) {
    page.circleRow.setStatus('Over');
    page.circleRow.setOutcome('It was turned off.');
  } else if (joined) {
    page.circleRow.setStatus('Joined in');
    page.circleRow.setOutcome('Tick who to send to in the list of devices.', { ok: true });
  } else {
    page.circleRow.setStatus('Not joined in');
    page.circleRow.setOutcome('This device sends only to the one that opened the room. The tick under the list of devices joins in later.');
  }
  page.circleRow = null;
}

function renderCircle() {
  if (!circleRowEl) return;
  const { on, joined } = page.isInitiator ? { on: circleHost.on, joined: circleHost.on } : circleGuest;
  if (!page.isInitiator && on && joined === null && !page.circleRow) askAboutCircle();
  else if (page.circleRow) settleCircleRow();
  const open = page.links.filter((l) => l.transportOpen);
  const able = open.filter(knowsCircle).length;
  const shown = page.isInitiator ? on || open.length > 1 : on && page.link.transportOpen;
  circleRowEl.hidden = !shown;
  circleNoteEl.hidden = !shown;
  circleOnEl.checked = joined === true;
  circleOnEl.disabled = page.isInitiator && !on && able < 2;
  let note = circleSeen();
  if (!page.isInitiator && !joined) note = `This device sends only to ${deviceLabel(page.link, 'the device that opened the room')}.`;
  if (page.isInitiator && !on) note = able < 2 ? 'The other devices run an older Atonashi: reload it there.' : 'Each device is asked first. They can then send to each other, talk and show their screens.';
  if (page.isInitiator && on) note = 'What two of them cannot send to each other directly goes through this device, sealed.';
  if (englishText(circleNoteEl) !== note) circleNoteEl.textContent = note;
  if (E2E_STATE) E2E_STATE.circle = { on, joined, asked: !!page.circleRow, states: page.links.map((l) => circleHost.stateOf(l)) };
}

export function startEveryone() {
  if (circleOnEl) {
    circleOnEl.onchange = () => {
      if (page.isInitiator) circleHost.turn(circleOnEl.checked);
      else answerCircle(circleOnEl.checked);
    };
  }
  if (tickAllBtn) {
    tickAllBtn.onclick = () => {
      for (const l of page.links) if (l.transportOpen) l.ticked = true;
      updateSendButton();
    };
  }
}
