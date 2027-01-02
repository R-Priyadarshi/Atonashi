/**
 * Watch a room: one device stays there, the other sees and hears it (room-watch.js).
 */

import { timeText } from '../i18n.js';
import { holdSound } from '../live-relay.js';
import { RoomSheet, RoomView, LoudEar } from '../room-watch.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { noticeEl, callLoudOnlyInput, roomViewEl } from './elements.js';
import { showNotice } from './guide.js';
import { arrivalAlerts, tellArrival } from './arrivals.js';
import { sendLiveMessage } from './live-line.js';
import { liveLegs, getCamera, startCall } from './call.js';
import { renderCall } from './call-view.js';

const callLoudLevelEl = document.getElementById('call-loud-level');
const callLoudMarkInput = document.getElementById('call-loud-mark');
const roomSheetEl = document.getElementById('room-sheet');

// What is soft in the room goes on no more than so many times as loud: what is loud there is to be so
// here. How many pictures a second its camera takes, and how often the device there tells of itself.
export const ROOM_LOUDER = 4;
export const ROOM_PICTURES = 15;
const ROOM_TELLS_MS = 60 * 1000;
export const RING_AGAIN_MS = 1000;
const ROOM_LOW = 0.2;
export const roomViewClockEl = document.getElementById('room-view-clock');
export const roomViewFlipBtn = document.getElementById('room-view-flip');
export const roomView = new RoomView(roomViewEl);
export const roomSheet = new RoomSheet(roomSheetEl, {
  camera: (facing) => getCamera(facing, ROOM_PICTURES),
  start: (camera, facing) => startCall('room', camera, facing),
  onState: (state) => { if (E2E_STATE) E2E_STATE.roomSheet = state; },
});

export const timeNow = () => timeText(new Date());

// The page waits for the room of that device, or for none any more. Its sound stays on for that long:
// Safari starts none without a press, and the room would come back with nothing to be heard.
let roomSound = null;

export function waitForRoom(l) {
  page.roomWatched = l;
  if (l) roomSound ||= holdSound();
  else if (roomSound) {
    roomSound.release();
    roomSound = null;
  }
}

// One more device watches this room, or this one begins to watch that device's.
export function startRoom(leg) {
  if (page.call.inRoom) {
    clearInterval(leg.telling);
    leg.telling = setInterval(tellRoom, ROOM_TELLS_MS);
    tellRoom();
    return;
  }
  const c = page.call;
  const { ctx } = c.sound;
  const { receiver } = leg.audio;
  if (page.roomWatched) {
    waitForRoom(null);
    arrivalAlerts.hush();
    tellAboutRoom({ tone: 'info', title: 'The room is watched again', text: `Since ${timeNow()}.` });
  }
  if (c.ear) c.ear.close();
  c.ear = new LoudEar(ctx, receiver.node || ctx.createMediaStreamSource(new MediaStream([receiver.track])), {
    mark: () => Number(callLoudMarkInput.value),
    heard: (level, changed) => {
      callLoudLevelEl.style.transform = `scaleX(${level / 100})`;
      if (!changed) return;
      hushRoom();
      if (!c.ear.loud) return;
      c.loudAt = timeNow();
      tellArrival('loud');
      renderCall();
    },
  });
  hushRoom();
}

// Where the person wants it silent until it gets loud, the room is heard only then, and for as long as
// nothing listens for that.
export function hushRoom() {
  if (!page.call || !page.call.ear) return;
  const { listens, loud } = page.call.ear;
  for (const leg of liveLegs()) leg.speaker.muted = callLoudOnlyInput.checked && listens && !loud;
}

// What the device in the room tells of itself: a battery that runs low, where the browser knows, and
// a camera that sends nothing.
export async function tellRoom() {
  if (!page.call || !page.call.inRoom) return;
  const battery = await navigator.getBattery?.().catch(() => null);
  if (!page.call || !page.call.inRoom) return;
  const low = battery && !battery.charging && battery.level <= ROOM_LOW ? battery.level : null;
  for (const leg of liveLegs()) sendLiveMessage(leg.link, { t: 'room', low, dark: !!page.call.camera && page.call.camera.muted });
}

// Whether what comes from that device comes through Atonashi's relay. What another guest sends may
// come through the device that opened the room, and so over this one's connection to that.
const throughAtonashi = (l) => !!(l.side && l.transport?.relay ? page.link : l).transport?.relay;

export function roomTroubles(leg) {
  return [
    leg.peerMuted && 'The microphone in the room is off, so you do not hear it.',
    leg.dark && 'No picture comes from the camera in the room.',
    leg.low !== null && `The battery in the room is at ${Math.max(1, Math.round(leg.low * 100))}%. Plug it in there.`,
    // Some ten messages a second, of the 50,000 a day that the relay has for everybody.
    throughAtonashi(leg.link) && 'This goes through Atonashi’s relay, which carries only so much a day, so count on an hour at most. Connected directly, as on the same Wi-Fi, it goes on for as long as you like.',
  ].filter(Boolean);
}

export function roomState() {
  const { length } = liveLegs();
  if (!length) return 'The connection was lost. It goes on by itself once it is back.';
  return length > 1 ? `${length} devices see and hear this room. Nothing is recorded.` : 'The other device sees and hears this room. Nothing is recorded.';
}

export function soundAlarm() {
  const done = arrivalAlerts.alarm('room-lost');
  if (E2E_STATE) (E2E_STATE.alerts ||= []).push({ kind: 'room-lost', ...done });
}

// To be seen at once, however far down the page the person was, and whatever lies over it.
function tellAboutRoom(notice) {
  showNotice(notice);
  noticeEl.scrollIntoView({ block: 'center', behavior: 'instant' });
}

// The room is no longer watched, and it was not this person who ended that.
export function roomLost(outcome) {
  soundAlarm();
  tellAboutRoom({ tone: 'error', title: `Since ${timeNow()} the room is no longer watched`, text: outcome });
}

// Nor is there anybody left to watch it, on the device that stays there.
export function roomLeft() {
  tellAboutRoom({ tone: 'info', title: 'Nobody watches this room any more', text: 'The camera and the microphone of this device are off.' });
}
