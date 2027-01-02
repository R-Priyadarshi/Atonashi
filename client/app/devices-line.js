/**
 * The thread between the devices
 *
 * The head of the page: this device, the others and what is between them (thread.js, app.css), with
 * the four steps on the way from one to the other. All of it is said in words as well, so none of it is
 * read out.
 */

import { deviceKind, drawDevice, drawMarks } from '../marks.js';
import { Thread, listen, swing } from '../thread.js';
import { LOCAL_DEVICE_NAME } from './abilities.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { nearbyListEl } from './elements.js';
import { renderExperience } from './dashboard.js';
import { goThere } from './into-view.js';
import { anyLinkOpen } from './devices.js';
import { liveLegs, callIsLive, callWaits } from './call.js';
import { nearby } from './nearby-devices.js';

// Motion is for those who have not asked their device for less of it, as in app.css.
const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');
export function motionAllowed() {
  return !lessMotion.matches;
}

// New words take the place of others.
export function settle(el) {
  if (motionAllowed()) el.animate([{ opacity: 0, transform: 'translateY(7px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
}

const threadEl = document.getElementById('thread');
const threadHereEl = document.getElementById('thread-here');
const threadThereEl = document.getElementById('thread-there');
const threadHalves = ['here', 'there'].map((side) => document.getElementById(`thread-half-${side}`));
const callLineEl = document.getElementById('call-line');

// The screen of whichever device something has reached lights up, not more often than one can see.
let litAt = 0;
function lightUp(way) {
  if (performance.now() - litAt < 380) return;
  litAt = performance.now();
  for (const screen of (way === 'out' ? threadThereEl : threadHereEl).querySelectorAll('.soft')) {
    screen.animate([{ opacity: 0.5 }, {}], { duration: 700, easing: 'ease-out' });
  }
}

export const thread = new Thread(document.getElementById('thread-live'), { onarrive: lightUp });
export const callLine = new Thread(document.getElementById('call-line-live'));

// How far each side's half has come. The steps stand at one, three, five and seven eighths of the way.
const THREAD_HALVES = {
  start: [0.125, 0], // it begins here
  asking: [0.9, 0], // a device nearby is asked
  asked: [0.125, 0.8], // a device nearby asks
  waiting: [0.375, 0], // the room is open
  joining: [0.47, 0.47], // the other device is coming
  lost: [0.4, 0.4], // the connection broke, and both look for each other
  open: [1, 1],
};

const MOST_DRAWN = 3;
// Where there is no room for the names of several, they are drawn together, and a press leads to their list.
const narrowPage = matchMedia('(max-width: 560px)');
const THIS_KIND = deviceKind(LOCAL_DEVICE_NAME);

// Without internet the two swap a code each: both are made, and at most the second is still to be read.
export function codesSwapped() {
  return page.offline.step === 'connecting' || (!page.offline.first && page.offline.step === 'code');
}

function threadState(inRoom) {
  if (anyLinkOpen()) return 'open';
  if (page.link.linkRecoveryActive) return 'lost';
  if (page.offline ? codesSwapped() : page.link.transport) return 'joining';
  if (page.offline || inRoom) return 'waiting';
  const { asking, asked } = nearby.state;
  if (asking) return 'asking';
  return asked ? 'asked' : 'start';
}

// Who is at the other end: the devices connected, before that those nearby, or the one that is to come.
function threadOthers() {
  let there = page.links.filter((l) => l.transportOpen);
  // The one that is looked for is who it was.
  if (!there.length && page.link.linkRecoveryActive) there = [page.link];
  const kinds = there.map((l) => deviceKind(l.deviceName || '')).slice(0, MOST_DRAWN);
  if (there.length > 1) return [{ kinds, name: `${there.length} devices` }];
  if (there.length && there[0].deviceName) return [{ kinds, name: there[0].deviceName.split(' · ')[0], own: true }];
  const { asking, asked, peers } = nearby.state;
  const near = page.activeRoomId || page.offline ? [] : peers.filter((peer) => !(asking || asked) || peer.id === (asking || asked).id);
  if (near.length > 1 && narrowPage.matches) {
    return [{ kinds: near.map((peer) => peer.device).slice(0, MOST_DRAWN), name: `${near.length} nearby`, id: '' }];
  }
  if (near.length) return near.slice(0, MOST_DRAWN).map(({ id, device, name }) => ({ kinds: [device], name, own: true, id }));
  return [{ kinds: [THIS_KIND === 'computer' ? 'phone' : 'computer'], name: 'Other device' }];
}

const endsShown = new Map();
function drawEnd(el, devices) {
  const shown = JSON.stringify(devices);
  if (endsShown.get(el) === shown) return;
  endsShown.set(el, shown);
  el.replaceChildren(...devices.map(({ kinds, name, own, id }) => {
    const device = document.createElement('span');
    device.className = 'thread-device';
    if (id !== undefined) device.dataset.id = id;
    const drawn = document.createElement('span');
    drawn.className = 'thread-drawn';
    drawn.append(...kinds.map(drawDevice));
    const label = document.createElement('span');
    label.className = 'thread-name';
    label.translate = !own;
    label.textContent = name;
    device.append(drawn, label);
    return device;
  }));
}

export function renderThread({ inRoom, checked }) {
  const state = threadState(inRoom);
  const open = page.links.filter((l) => l.transportOpen);
  const relayed = open.length > 0 && open.every((l) => l.connectionRoute === 'relay');
  drawEnd(threadHereEl, [{ kinds: [THIS_KIND], name: 'This device' }]);
  drawEnd(threadThereEl, threadOthers());
  if (checked && !('checked' in threadEl.dataset)) {
    // Each has proved itself to the other.
    thread.send('out');
    thread.send('in');
  }
  if (state !== 'open' && threadEl.dataset.state === 'open') thread.clear();
  threadEl.dataset.state = state;
  threadEl.toggleAttribute('data-checked', checked);
  threadEl.toggleAttribute('data-relayed', relayed);
  threadHalves.forEach((half, i) => { half.style.transform = `scaleX(${THREAD_HALVES[state][i]})`; });
  if (E2E_STATE) E2E_STATE.thread = { state, checked, relayed, there: threadThereEl.textContent, moves: () => [thread.moving, callLine.moving] };
}

// The voices of a call swing the thread, each from its own side. They are listened to for this on the
// device that plays or sends them, and nothing of it is kept.
const callEars = new Map();
let voicesOn = false;
let ringing = 0;

function dropEars(kept) {
  for (const [track, ear] of callEars) {
    if (kept.includes(track)) continue;
    ear.stop();
    callEars.delete(track);
  }
}

function loudnessOf(track, node = null) {
  if (!callEars.has(track)) {
    const { ctx } = page.call.sound;
    try {
      callEars.set(track, listen(ctx, node || ctx.createMediaStreamSource(new MediaStream([track]))));
    } catch {
      callEars.set(track, { now: () => 0, stop() {} });
    }
  }
  return callEars.get(track).now();
}

// Where the call needs no sound of the page, as on an iPhone, its connection says how loud the two are.
// That is the loudest of a moment, which is about three times as strong as the whole of it.
const TOLD_MS = 125;
let toldLoudness = [0, 0];
let toldAt = 0;

async function askLoudness({ transport: { pc } }) {
  toldAt = performance.now();
  try {
    const loud = { 'media-source': 0, 'inbound-rtp': 0 };
    (await pc.getStats()).forEach(({ type, kind, audioLevel }) => {
      if (kind === 'audio' && type in loud) loud[type] = swing((audioLevel || 0) / 3);
    });
    toldLoudness = Object.values(loud);
  } catch {
    // It is over.
    toldLoudness = [0, 0];
  }
}

function callLoudness() {
  if (!callIsLive()) return [0, 0];
  const silent = page.call.muted || !page.call.mic.track;
  const others = liveLegs().filter((leg) => !leg.peerMuted);
  if (!page.call.sound) {
    if (performance.now() - toldAt > TOLD_MS) askLoudness(liveLegs()[0]);
    return [silent ? 0 : toldLoudness[0], others.length ? toldLoudness[1] : 0];
  }
  return [
    silent ? 0 : loudnessOf(page.call.mic.track),
    Math.max(0, ...others.map(({ audio: { receiver } }) => loudnessOf(receiver.track, receiver.node))),
  ];
}

export function renderVoices() {
  const live = callIsLive();
  dropEars(live ? [page.call.mic.track, ...liveLegs().map((leg) => leg.audio.receiver.track)] : []);
  if (live !== voicesOn) {
    voicesOn = live;
    for (const line of [thread, callLine]) line.voices(live ? callLoudness : null);
    threadEl.toggleAttribute('data-voices', live);
  }
  // It rings: a light goes to the device that is called, again and again.
  const role = page.call && !live && !callWaits() && page.call.legs.length ? page.call.legs[0].role : '';
  callLineEl.hidden = !(live || role);
  const way = { calling: 'out', ringing: 'in' }[role];
  if (!way) {
    clearInterval(ringing);
    ringing = 0;
  } else if (!ringing) {
    const ring = () => { for (const line of [thread, callLine]) line.send(way, true); };
    ringing = setInterval(ring, 1100);
    ring();
  }
}

export function startDevicesLine() {
  drawMarks();

  // A device nearby can be asked right where it is drawn; for a keyboard and a screen reader it is in the list.
  threadThereEl.addEventListener('click', ({ target }) => {
    const device = target.closest('[data-id]');
    if (!device || nearby.state.asking || nearby.state.asked) return;
    if (device.dataset.id) nearby.ask(device.dataset.id);
    else goThere(nearbyListEl.closest('.card'));
  });
  narrowPage.addEventListener('change', () => renderExperience());
}
