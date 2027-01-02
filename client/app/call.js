/**
 * Talk live (several devices, and through the relay)
 *
 * A call between this device and those it is connected to: voice, and each person's camera once
 * they turn it on. A device is asked first, and nothing is sent until it presses Answer: it then
 * asks for the call with a description of its own, over the connection itself, as Watch does for
 * a screen, and this device answers with its microphone. No server takes part. The sound and the
 * pictures go in the connection whose certificates the security code is worked out from,
 * encrypted by it end to end, or, through Atonashi's relay, sealed as everything there is. Nothing
 * is recorded anywhere. One call at a time; a screen can be shown during one.
 *
 * The devices in a room are connected to the one that made it, so that one alone can talk with
 * several: it joins them (group-call.js). Each is told how many others will hear it before it
 * answers, and again whenever that changes, before anything of its own reaches somebody new.
 *
 * `call.legs` has one leg for each device in the call: { link, transport, role, ... }. `role`
 * goes 'calling' then 'live' on the device that called; 'ringing', 'answering', then 'live' on
 * the other. A direct connection keeps one sound and one picture transceiver for calls, made by
 * the device that answers the first call on it and used again for every later one. A camera
 * turned on or off, or switched, changes what one of them sends; the connection is not
 * described again.
 *
 * There are three ways to call (CALL_WAYS). With "Hold to talk" everybody's microphone
 * is off but while a button is held; with "Watch a room" the device that calls stays in the room, and
 * its camera and microphone go one way (room-watch.js). A device that knows only the first is offered
 * no other.
 *
 * A call goes on by itself when its connection breaks and comes back, as a room that is
 * watched does (holdPlace).
 */

import { wordsFor } from '../button-answer.js';
import { englishText } from '../i18n.js';
import {
  peerSupportsFeature, FEATURE_CALL, FEATURE_GROUP, FEATURE_HOWL, FEATURE_WAYS, FEATURE_GOES_ON,
} from '../capabilities.js';
import { createFileId, isFileId } from '../resume.js';
import { canvasReadsBack } from '../photo-edit.js';
import { holdSound } from '../live-relay.js';
import { Howl, canTurnDown } from '../howl.js';
import { Microphone, MICROPHONE, whyNot } from '../microphone.js';
import { VoiceMix, PictureWall } from '../group-call.js';
import { IS_E2E } from './address.js';
import { canTalk, canDisguise } from './abilities.js';
import { MAX_ROOM_SEATS, page } from './state.js';
import { E2E_STATE } from './test-state.js';
import {
  talkBtn, holdBtn, watchBtn, callViewEl, callFacesEl, callSelfEl, callStateEl, callFlipBtn,
  callOverEl, callMoreBtn, callSmallBtn,
} from './elements.js';
import { addActivity } from './activity.js';
import { syncTransferWakeLock } from './progress.js';
import { openWindows } from './into-view.js';
import { addTransferRow } from './transfer-row.js';
import { capture } from './tools.js';
import { arrivalAlerts, tellArrival } from './arrivals.js';
import { sendTargets } from './devices.js';
import {
  RELAY_LIVE_WHY, relayMedia, carriesLive, letGo, sendLiveMessage, sendLiveFrame, askUntilDrawn,
  overTheLink, describe, givesWay, askSent, askSettled, holdLiveMessages, releaseLiveMessages,
  makeRoomForOffer, takeBackOffer, spareLine, restSpareLines,
} from './live-line.js';
import { renderLiveCard, tellLiveTrouble } from './screen.js';
import {
  renderCall, callOnFullScreen, arrangeFaces, renderPeople, syncCallKeys,
} from './call-view.js';
import { proofOf, ringAgain, goOnWith, callLinkGone, tellCallOver } from './call-break.js';
import {
  ROOM_LOUDER, ROOM_PICTURES, RING_AGAIN_MS, roomViewClockEl, roomSheet, startRoom, tellRoom,
  roomTroubles, soundAlarm, roomLost, roomLeft,
} from './watch-room.js';
import {
  words, SPEAKERS, SAID_MOST, stopSubtitles, writeDown, showWords, smallWindow,
} from './call-extras.js';
import { getSendGateState } from '../link/ready.js';

const disguiseRowEl = document.getElementById('disguise-row');
const callClockEl = document.getElementById('call-clock');
const callNoticeEl = document.getElementById('call-notice');
const callSpeakersEl = document.getElementById('call-speakers');
// While it is asked for to call: each device to be called, and its own call to this one, should
// that come meanwhile; null until it does.
let callWanted = null;

export const CALL_IS_LIVE = 'Live, and never recorded';
export const CALL_WAITS = 'It goes on by itself once the connection is back. Until then nobody hears you.';
export const CALL_WAITS_UNSEEN = 'It goes on by itself once the connection is back. Until then nobody hears or sees you.';
const CALL_ENGAGED = 'The other device is on another call. Try again later.';
export const CALL_WAYS = Object.freeze({
  talk: {
    title: 'Live call',
    ready: 'Talk with the other device, live: nothing is sent until they answer',
    asks: (name) => `${name} wants to talk live`,
    asked: 'Nothing is sent until you answer, and nothing of it is kept.',
    answer: 'Answer',
    live: (name) => `Talking live with ${name}`,
    doing: 'Talking',
  },
  push: {
    title: 'Walkie-talkie',
    ready: 'Like a walkie-talkie: once they answered, they hear you at once while you hold a button, and only then',
    asks: (name) => `${name} wants to use the walkie-talkie`,
    asked: 'Answer once. From then on you hear them at once, and they hear you only while you hold the button.',
    answer: 'Answer',
    live: (name) => `Walkie-talkie with ${name}`,
    doing: 'Connected',
  },
  room: {
    title: 'A room, live',
    ready: 'Leave this device in a room, and the other one sees and hears it live',
    asks: (name) => `${name} wants to show you a room`,
    asked: 'You see and hear it live. Your microphone stays off, and nothing is recorded.',
    answer: 'Watch',
    live: (name) => `Watching a room through ${name}`,
    doing: 'Watching',
  },
});

// What keeps this device from being heard, as the call itself says it (renderCallNotice).
const MIC_MUTED = 'Your microphone is muted in this device’s settings, so nobody hears you.';
const MIC_SILENT = 'Nothing is heard from your microphone. If you are speaking, turn it up in this device’s sound settings.';
const MIC_SILENT_AFTER_MS = 6 * 1000;
const OUTPUT_LOST = 'The sound output of this device failed, so you may hear nobody. Check it in this device’s sound settings, then open this page again.';
const NEAR_EACH_OTHER = 'These devices hear each other, so the sound is kept low. Use headphones, or take one to another room.';
export const CALL_MESSAGES = new Set(['ring', 'pickup', 'connect', 'again', 'decline', 'engaged', 'hangup', 'mic', 'cam', 'group', 'room', 'subtitles', 'said']);
const CALL_RING_MS = 45 * 1000;
// The device called gives up a little later than the one calling, which says when it does.
// How long a call that has just come to the screen takes no press.
const TOO_SOON_MS = 600;
const CALL_RING_GRACE_MS = 5 * 1000;
const CALL_CONNECT_MS = 15 * 1000;
// How long the place of a device is held in a call whose connection broke.
export const CALL_HELD_MS = 60 * 1000;
const CALL_MID_RE = /^[\x21-\x7e]{1,64}$/;
// The transceivers that carry calls, never a screen's, for as long as their connection lasts.
// Held, not only marked: Safari forgets the object of one that nothing holds, makes another the
// next time, and a mark on the first would be lost with it.
const callTransceiversOf = new WeakMap(); // RTCPeerConnection → Set
export function callTransceivers(pc) {
  if (!callTransceiversOf.has(pc)) callTransceiversOf.set(pc, new Set());
  return callTransceiversOf.get(pc);
}

// Firefox's packets of sound are made of one size in a worker (even-sound.js), loaded
// with the other helpers (warmHelpers) or by the first call. Until it is there, or where it cannot
// be loaded, the sound goes as Firefox makes it.
let evenSoundWorker = null;
let evenSoundWanted = false;

export function loadEvenSound() {
  if (evenSoundWanted || !/Firefox\//.test(navigator.userAgent) || !('RTCRtpScriptTransform' in window)) return;
  evenSoundWanted = true;
  const worker = new Worker(new URL('../even-sound.js', import.meta.url), { type: 'module' });
  worker.onmessage = () => {
    evenSoundWorker = worker;
    if (page.call) page.call.legs.forEach(sendEvenly);
  };
  worker.onerror = () => {
    evenSoundWorker = null;
    evenSoundWanted = false;
    if (page.call) page.call.legs.forEach(sendEvenly);
  };
}

function sendEvenly({ audio, transport }) {
  if (!audio || transport.relay || !(evenSoundWorker || audio.sender.transform)) return;
  audio.sender.transform = evenSoundWorker && new RTCRtpScriptTransform(evenSoundWorker);
}

export function legOf(l) {
  return (page.call && page.call.legs.find((leg) => leg.link === l)) || null;
}

export function liveLegs() {
  return page.call ? page.call.legs.filter((leg) => leg.role === 'live') : [];
}

export function callIsLive() {
  return liveLegs().length > 0;
}

// Whether the call only waits for a connection that broke.
export function callWaits() {
  return !!page.call && !page.call.inRoom && !callIsLive() && (page.call.lost.size > 0 || page.call.legs.some((leg) => leg.again));
}

export function canCall(l, way = 'talk') {
  return carriesLive(l) && peerSupportsFeature(l.peerCapabilities, FEATURE_CALL)
    && (way === 'talk' || peerSupportsFeature(l.peerCapabilities, FEATURE_WAYS))
    && getSendGateState(l, { ignoreFiles: true }).enabled;
}

// Whether a device can be told that others are in the call: only such a one is called with others.
export function takesGroups(l) {
  return peerSupportsFeature(l.peerCapabilities, FEATURE_GROUP);
}

// The devices a call would go to now: the ones ticked, connected and checked.
function callTargets(way) {
  const able = sendTargets().filter((l) => canCall(l, way));
  return able.length > 1 ? able.filter(takesGroups) : able;
}

// Talk live, which ends a call as well, Hold to talk and Watch a room.
export function renderTalkButton() {
  if (!talkBtn) return;
  const open = canTalk && page.links.some((l) => l.transportOpen);
  for (const [btn, way] of [[talkBtn, 'talk'], [holdBtn, 'push'], [watchBtn, 'room']]) {
    const { length } = callTargets(way);
    btn.hidden = !open;
    btn.disabled = !length || page.callStarting || !!page.call;
    if (page.call) btn.title = '';
    else if (!length) btn.title = talkWhyNot(way);
    else btn.title = length > 1 && way === 'talk' ? 'Talk with all the devices you ticked, live: nothing is sent to one until it answers' : CALL_WAYS[way].ready;
  }
  wordsFor(talkBtn, page.call, 'Hang up', 'Talk live');
  if (page.call) talkBtn.disabled = false;
  disguiseRowEl.hidden = !open || !canDisguise;
  ringAgain();
  renderPeople();
  renderLiveCard();
}

function talkWhyNot(way) {
  const open = sendTargets().filter((l) => l.transportOpen);
  if (open.filter((l) => canCall(l, way)).length > 1) return 'Tick one device to talk live with: these run an older Atonashi';
  if (open.length && open.every((l) => l.transport && l.transport.relay && !carriesLive(l))) return RELAY_LIVE_WHY;
  const [needs, why] = way === 'talk'
    ? [FEATURE_CALL, 'The other device runs an older Atonashi: reload it there to talk live']
    : [FEATURE_WAYS, 'Hold to talk and Watch a room need the newest Atonashi there too: reload it on the other device'];
  if (open.length && open.every((l) => !peerSupportsFeature(l.peerCapabilities, needs))) return why;
  return 'Once the two devices are connected and checked';
}

/* ---------- Microphone and camera ---------- */

// Asked for at once, while the press still counts as the person's own. Where there is none to be
// had the call goes on all the same: the person hears and sees the others. In a room that is
// watched the voice is nobody's own, and what is soft there stays so.
export async function getMicrophone(way) {
  const ask = IS_E2E && typeof window.__e2eMic === 'function' ? window.__e2eMic
    : () => navigator.mediaDevices.getUserMedia({ audio: MICROPHONE, video: false });
  const inRoom = way === 'room' && (!page.call || page.call.inRoom);
  try {
    return await Microphone.open(ask, {
      onchange: micChanged,
      played: () => Math.max(0, ...liveLegs().map((leg) => leg.howl.peak)),
      disguised: page.disguised && !inRoom,
      ...(inRoom && { most: ROOM_LOUDER }),
    });
  } catch (error) {
    if (error && error.name === 'NotFoundError') return Microphone.none(whyNot(error, 'microphone'));
    throw error;
  }
}

// Fewer pictures a second leave a camera more light for each, as a room at night needs.
export function getCamera(facing, rate = 30) {
  if (IS_E2E && typeof window.__e2eCamera === 'function') return window.__e2eCamera(facing);
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: rate, max: rate } },
  });
}

// "4:07", or "1:02:09" past an hour.
export function callClock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

// `sound`: the page's sound (holdSound), held while the call goes through the relay, has several in
// it, or is listened to. `inRoom`: whether this is the device whose room is watched.
function newCall({ way = 'talk', mic = null, sound = null, camera = null, facing = 'user', inRoom = false } = {}) {
  loadEvenSound();
  page.liveTrouble = '';
  return {
    way,
    inRoom,
    legs: [],
    several: false, // whether it was ever one of more than two
    wanting: new Set(), // devices that called during it
    lost: new Map(), // devices whose connection broke during it, and what goes on once it is back (holdPlace)
    mic,
    camera,
    facing,
    cameras: 0,
    cameraBusy: false,
    muted: way !== 'talk' && !inRoom,
    // Since when this device's microphone has been on in the call.
    openSince: 0,
    // What the person last asked for and could not have, and why.
    trouble: '',
    startedAt: 0,
    clock: null,
    sound,
    // This device's voice as it was last shared out.
    voice: null,
    mix: null,
    wall: null,
    // Whether what else there is, under More, shows.
    more: false,
    // On the device that watches a room: what listens to it, and since when it was loud last.
    ear: null,
    loudAt: '',
    // What writes this call down on this device (subtitles.js), whether the person asked for that,
    // and whether they want none from another device either.
    subtitles: null,
    writing: false,
    wordless: false,
  };
}

// `again`: what was kept of this device's place in the call when its connection broke.
export function newLeg(l, role, again = null) {
  const row = again?.row || addTransferRow({ direction: role === 'calling' ? 'out' : 'in', title: CALL_WAYS[page.call.way].title, device: l, ours: true });
  row.setProgress(-1);
  const leg = {
    link: l,
    transport: l.transport,
    role,
    row,
    timer: null,
    offered: false,
    startedAt: again?.startedAt || 0,
    again,
    // The page it is with, and a secret of the two: none where one of them does not know how a call goes
    // on (proofOf).
    token: l.peerSessionToken,
    secret: again?.secret,
    // How many others are in the call, as that device says and as it has been told.
    others: 0,
    told: 0,
    // Whether nothing comes from this device's microphone, as it was last told.
    toldOff: false,
    peerMuted: page.call.way === 'push',
    // The device in the room: how low its battery is, or null, and whether its camera sends nothing.
    low: null,
    dark: false,
    telling: 0,
    // Whether that device writes the call down and sends the lines, and whether it wants none.
    writes: false,
    reads: true,
    peerCamera: false,
    // The browser holds the voice of this device back.
    held: false,
    // What carries it, what it is given to send, and what plays and shows it.
    audio: null,
    video: null,
    voice: null,
    picture: null,
    speaker: null,
    face: null,
  };
  page.call.legs.push(leg);
  page.call.several ||= page.call.legs.length > 1;
  return leg;
}

export function armLegTimer(leg, ms, onTimeout) {
  clearTimeout(leg.timer);
  leg.timer = setTimeout(() => { if (legOf(leg.link) === leg) onTimeout(); }, ms);
}

// How long a call rings before the device that called gives up; tests ring for less.
function callRingMs() {
  const t = IS_E2E ? window.__e2eRingMs : null;
  return Number.isFinite(t) && t > 0 ? t : CALL_RING_MS;
}

// The page's sound, which browsers start only from a press: a call through the relay or with several
// others goes through it. One with a single other only listens by it for what comes round (howl.js),
// and does without where it cannot be had. The call says when nothing that plays comes out of this device.
export function soundForCall(needed) {
  if (!needed && !canTurnDown()) return null;
  try {
    return holdSound(renderCallNotice);
  } catch (error) {
    if (needed) throw error;
    return null;
  }
}

/* ---------- Calling, being called, answering ---------- */

export async function startCall(way = 'talk', camera = null, facing = 'user') {
  if (page.call) {
    hangUp();
    // One that rang while this device was made ready for a room: the room is what was chosen.
    if (way !== 'room') return;
  }
  const targets = callTargets(way);
  if (page.callStarting || !targets.length) {
    if (camera) camera.stop();
    return;
  }
  page.callStarting = true;
  page.liveTrouble = '';
  callWanted = new Map(targets.map((l) => [l, null]));
  const sound = soundForCall(targets.length > 1 || targets[0].transport.relay);
  renderTalkButton();
  let mic = null;
  try {
    mic = await getMicrophone(way);
  } catch (error) {
    tellLiveTrouble(`No call was made. ${whyNot(error, 'microphone')}`);
  } finally {
    page.callStarting = false;
  }
  // A call that came from a device this one is about to call. One with others in it, or of another
  // way, is for the person to answer.
  const [rung, ring] = [...callWanted].find(([, theirs]) => theirs) || [];
  callWanted = null;
  const ready = targets.filter((l) => page.links.includes(l) && canCall(l, way));
  if (!mic || page.call || !ready.length || (ring && !isSameCall(ring, way))) {
    if (mic) mic.close();
    if (camera) camera.stop();
    if (sound) sound.release();
    renderTalkButton();
    if (rung && !page.call && rung.transportOpen) ringIn(rung, ring);
    return;
  }
  page.call = newCall({ way, mic, sound, camera, facing, inRoom: way === 'room' });
  mic.turn(!page.call.muted);
  if (camera) watchCamera(camera);
  for (const l of ready) newLeg(l, 'calling');
  for (const leg of page.call.legs) ringOut(leg);
  addActivity('transfer', ready.length > 1 ? `Calling ${ready.length} devices` : 'Calling the other device');
  renderCall();
  // Both pressed the same at once, and the other device's call came while this one asked for
  // the microphone: one call is made of the two, as in handleCallMessage.
  const leg = rung && legOf(rung);
  if (leg && givesWay(rung)) await answerNow(leg);
}

// Whether two calls that cross, theirs and one of this `way`, can be one.
function isSameCall(ring, way) {
  return !ring.others && ring.way === way && way !== 'room';
}

// `again`: a room this device showed to that one until their connection broke. It is taken up there
// by itself, but not before that device has checked the new connection too: so it rings until then.
export function ringOut(leg, again = false) {
  leg.row.setStatus('Ringing');
  leg.row.setOutcome('Nothing is sent until they answer.');
  const others = devicesBy(page.call.legs.filter((other) => other !== leg));
  leg.told = others;
  const ring = () => sendLiveMessage(leg.link, { t: 'ring', ...(others && { others }), ...(page.call.way !== 'talk' && { way: page.call.way }), ...(again && { again }) });
  ring();
  if (again) leg.telling = setInterval(ring, RING_AGAIN_MS);
  armLegTimer(leg, callRingMs(), () => {
    sendLiveMessage(leg.link, { t: 'hangup', why: 'unanswered' });
    endLeg(leg, 'No answer. Nothing was sent.');
  });
}

// The device that made the room asks one more into the call, one that called meanwhile or not.
export function canBringIn(l) {
  return !!page.call && !!page.call.mic && !legOf(l) && canCall(l, page.call.way) && takesGroups(l) && page.call.legs.every((leg) => takesGroups(leg.link));
}

export function bringIn(l) {
  if (!canBringIn(l)) return;
  page.call.sound ||= soundForCall(true);
  page.call.wanting.delete(l);
  ringOut(newLeg(l, 'calling'));
  tellCounts();
  renderCall();
}

// `ring`: how many `others` are in that device's call besides it and this one, its `way`, and
// whether it is a room this one watched, `again`.
function ringIn(l, ring) {
  // A call from the very device this one is about to call: taken up once the microphone is
  // there (startCall).
  if (callWanted && callWanted.has(l)) {
    callWanted.set(l, ring);
    return;
  }
  if (page.call || page.callStarting) {
    // Into a room that is watched nobody can be brought, nor beside an older Atonashi.
    const later = !page.call || page.call.way === 'room' || ![l, ...page.call.legs.map((leg) => leg.link)].every(takesGroups);
    sendLiveMessage(l, { t: 'engaged', ...(later && { later }) });
    if (page.call) {
      page.call.wanting.add(l);
      if (later) {
        const row = addTransferRow({ direction: 'in', title: 'Live call', device: l, ours: true });
        row.setStatus('Missed');
        row.setOutcome('It called meanwhile. Call it back once this has ended.');
      }
      tellArrival('call');
      renderCall();
    }
    return;
  }
  // A browser with no microphone for the page, such as some apps' own: the caller is told.
  if (!canTalk) {
    sendLiveMessage(l, { t: 'decline', why: 'unable' });
    const row = addTransferRow({ direction: 'in', title: 'Live call', device: l, ours: true });
    row.setStatus('Not possible here');
    row.setOutcome('The other device wanted to talk live, which this browser cannot do. Nothing was sent.');
    return;
  }
  page.call = newCall({ way: ring.way });
  askToAnswer(newLeg(l, 'ringing'), ring);
}

// The person is asked to answer; until then nothing is sent.
function askToAnswer(leg, { others, way, again }) {
  // It may take the place of a call of this device's own, which had other wishes.
  if (page.call.camera) page.call.camera.stop();
  if (page.call.mic && way === 'room') page.call.mic.close();
  else if (page.call.mic) page.call.mic.turn(way === 'talk');
  Object.assign(page.call, { way, inRoom: false, camera: null, mic: way === 'room' ? null : page.call.mic, muted: way !== 'talk' });
  leg.role = 'ringing';
  if (leg.again) {
    // Who watched this room calls in another way, now that the connection is back.
    leg.again = null;
    clearInterval(page.call.clock);
    Object.assign(page.call, { startedAt: 0, openSince: 0 });
  }
  clearInterval(leg.telling);
  leg.others = others;
  leg.row.setStatus('Waiting for you');
  leg.row.setOutcome(`${CALL_WAYS[way].asks('The other device')}. ${CALL_WAYS[way].asked}`);
  // They were watching this room together, and said so then.
  if (again && page.roomWatched === leg.link) {
    answerCall();
    return;
  }
  armLegTimer(leg, callRingMs() + CALL_RING_GRACE_MS, () => {
    sendLiveMessage(leg.link, { t: 'hangup' });
    endLeg(leg, 'Missed. Nothing was sent.');
  });
  tellArrival('call');
  if (E2E_STATE) E2E_STATE.callsRung = (E2E_STATE.callsRung || 0) + 1;
  // A press already on its way to what stood there is not for the call.
  callViewEl.classList.add('is-new');
  setTimeout(() => callViewEl.classList.remove('is-new'), TOO_SOON_MS);
  renderCall();
}

export async function answerCall() {
  const c = page.call;
  const leg = c && c.legs[0];
  if (!leg || leg.role !== 'ringing' || page.callStarting) return;
  // A window that has the camera or the microphone, or is there to begin another call, gives way.
  if (capture) capture.giveWay(true);
  roomSheet.close();
  c.sound ||= soundForCall(leg.transport.relay || c.way === 'room');
  if (c.way === 'room') {
    c.mic = Microphone.none('');
    arrivalAlerts.wakeAlarm();
  }
  if (!c.mic) {
    page.callStarting = true;
    c.trouble = '';
    renderCall();
    let mic = null;
    try {
      mic = await getMicrophone(c.way);
    } catch (error) {
      // It goes on ringing: once the microphone is allowed the person can answer.
      c.trouble = whyNot(error, 'microphone');
    } finally {
      page.callStarting = false;
    }
    if (!mic || legOf(leg.link) !== leg || leg.role !== 'ringing') {
      if (mic) mic.close();
      renderCall();
      return;
    }
    c.mic = mic;
    mic.turn(!c.muted);
  }
  await answerNow(leg);
}

// The device that answers asks for the call; it waits for the connection's answer.
export async function answerNow(leg) {
  leg.role = 'answering';
  leg.offered = false;
  clearInterval(leg.telling);
  armLegTimer(leg, CALL_CONNECT_MS, () => {
    sendLiveMessage(leg.link, { t: 'hangup' });
    endLeg(leg, 'The call could not be connected.');
  });
  renderCall();
  await sendPickup(leg);
}

// The two lines of a call through the relay.
function takeRelayLines(leg) {
  const media = relayMedia(leg.transport);
  leg.audio = media.line('call-sound');
  leg.video = media.line('call-picture');
}

// The two transceivers this connection keeps for calls: those of an earlier call on it, or
// new ones.
function callPair(pc, leg) {
  const kept = [...callTransceivers(pc)].filter((t) => !t.stopped && t.mid !== null);
  return ['audio', 'video'].map((kind) => (leg[kind] && !leg[kind].stopped && leg[kind])
    || kept.find((t) => t.receiver.track.kind === kind)
    || spareLine(pc, kind)
    || pc.addTransceiver(kind, { direction: 'sendrecv' }));
}

function useForCall(pc, leg, pair) {
  for (const t of pair) {
    callTransceivers(pc).add(t);
    t.direction = 'sendrecv';
  }
  if (legOf(leg.link) !== leg) return;
  [leg.audio, leg.video] = pair;
  sendEvenly(leg);
  shareOut();
}

export async function sendPickup(leg) {
  const { link: l, transport } = leg;
  if (legOf(l) !== leg || leg.role !== 'answering' || leg.offered) return;
  const { pc, relay } = transport;
  if (l.transport !== transport || !(pc || relay)) {
    endLeg(leg, 'The connection to this device ended.');
    return;
  }
  const proof = leg.secret && proofOf(leg);
  if (relay) {
    leg.offered = true;
    sendLiveMessage(l, { t: 'pickup', proof });
    takeRelayLines(leg);
    shareOut();
    return;
  }
  // Another description is under way: this one goes once it is answered (sendWaitingOffer).
  if (pc.signalingState !== 'stable') return;
  try {
    leg.offered = true;
    useForCall(pc, leg, callPair(pc, leg));
    restSpareLines(pc);
    const sdp = await describe(pc, 'offer');
    // Ended before the request went: nobody else has seen it.
    if (legOf(l) !== leg || leg.role !== 'answering') {
      takeBackOffer(transport);
      return;
    }
    askSent(l, 'pickup');
    sendLiveMessage(l, { t: 'pickup', sdp, mids: [leg.audio.mid, leg.video.mid], proof });
  } catch {
    takeBackOffer(transport);
    legFailed(leg);
  }
}

// On the device that called: the other one answered, and asks for the call. The request is
// answered once, whatever happens meanwhile (see liveAsks). A call goes on with the page it was with only.
async function takePickup(l, message) {
  const leg = legOf(l);
  const { pc, relay } = l.transport;
  const mids = Array.isArray(message.mids) && message.mids.length === 2 && message.mids.every((mid) => typeof mid === 'string' && CALL_MID_RE.test(mid)) ? message.mids : null;
  const ours = !!leg && leg.role === 'calling' && (!leg.secret || message.proof === proofOf(leg, true));
  if (!ours || (!relay && (!message.sdp || !mids || mids[0] === mids[1]))) {
    sendLiveMessage(l, { t: 'hangup' });
    if (ours) endLeg(leg, 'The call could not be connected.');
    return;
  }
  // Answered: the call no longer rings out.
  clearTimeout(leg.timer);
  leg.timer = null;
  if (peerSupportsFeature(l.peerCapabilities, FEATURE_GOES_ON)) leg.secret ||= createFileId();
  const { secret } = leg;
  if (relay) {
    sendLiveMessage(l, { t: 'connect', secret });
    takeRelayLines(leg);
    goLive(leg);
    return;
  }
  holdLiveMessages(l);
  let applied = false;
  let answered = false;
  try {
    if (!(await makeRoomForOffer(l, pc))) {
      if (pc.signalingState !== 'have-local-offer') throw new Error('Not now');
      return;
    }
    await pc.setRemoteDescription({ type: 'offer', sdp: overTheLink(message.sdp) });
    applied = true;
    const all = pc.getTransceivers();
    const audio = all.find((t) => !t.stopped && t.mid === mids[0] && t.receiver.track.kind === 'audio');
    const video = all.find((t) => !t.stopped && t.mid === mids[1] && t.receiver.track.kind === 'video');
    if (!audio || !video) throw new Error('No call was asked for');
    useForCall(pc, leg, [audio, video]);
    const sdp = await describe(pc, 'answer');
    // Answered even when the call ended meanwhile: the other device's request is settled.
    answered = true;
    sendLiveFrame(l, { t: 'connect', sdp, secret });
    if (legOf(l) === leg) goLive(leg);
    else for (const t of [audio, video]) letGo(t);
  } catch {
    if (!answered) {
      if (applied && pc.signalingState === 'have-remote-offer') await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      sendLiveMessage(l, { t: 'hangup' });
    }
    endLeg(leg, 'The call could not be connected.');
  } finally {
    releaseLiveMessages(l);
  }
}

// On the device that answered: the connection is described for the call. Applied even when
// the call ended here meanwhile, so both describe the connection alike.
async function takeConnect(l, message) {
  const leg = legOf(l);
  const waiting = () => !!leg && legOf(l) === leg && leg.role === 'answering' && leg.offered;
  if (waiting() && isFileId(message.secret)) leg.secret = message.secret;
  if (l.transport.relay) {
    if (waiting()) goLive(leg);
    return;
  }
  if (!message.sdp || !askSettled(l, 'pickup')) return;
  try {
    await l.transport.pc.setRemoteDescription({ type: 'answer', sdp: overTheLink(message.sdp) });
    if (waiting()) goLive(leg);
  } catch {
    takeBackOffer(l.transport);
    if (waiting()) legFailed(leg);
  }
}

export function legFailed(leg) {
  if (legOf(leg.link) !== leg) return;
  sendLiveMessage(leg.link, { t: 'hangup' });
  endLeg(leg, 'The call could not be connected.');
}

function goLive(leg) {
  clearTimeout(leg.timer);
  clearInterval(leg.telling);
  leg.timer = null;
  leg.role = 'live';
  leg.again = null;
  leg.startedAt ||= Date.now();
  page.call.openSince ||= Date.now();
  if (!page.call.startedAt) {
    page.call.startedAt = leg.startedAt;
    page.call.clock = setInterval(renderCallClock, 1000);
  }
  turnTracks();
  const speaker = new Audio();
  speaker.srcObject = new MediaStream([leg.audio.receiver.track]);
  const { track, canvas } = leg.video.receiver;
  const face = canvas || document.createElement('video');
  if (!canvas) {
    face.muted = true;
    face.playsInline = true;
    face.srcObject = new MediaStream([track]);
    face.onresize = arrangeFaces;
  } else leg.video.receiver.onpicture = arrangeFaces;
  face.className = 'call-remote';
  face.setAttribute('aria-label', 'The other device’s camera');
  face.hidden = true;
  callFacesEl.append(face);
  callSpeakersEl.append(speaker);
  Object.assign(leg, { speaker, face, howl: new Howl((times) => { speaker.volume = times; }) });
  listenTo(leg);
  hearThem(leg);
  if (!canvas) face.play().catch(() => {});
  leg.row.setStatus(CALL_WAYS[page.call.way].doing);
  leg.row.setOutcome('Live, and never recorded.', { ok: true });
  addActivity('transfer', 'Talking live with the other device');
  shareOut();
  tellMic();
  if (leg.peerCamera) expectFace(leg);
  if (page.call.way === 'room') startRoom(leg);
  if (page.call.subtitles) sendLiveMessage(leg.link, { t: 'subtitles', on: true });
  syncTransferWakeLock();
  syncCallKeys();
  renderCall();
}

// Plays the voice of one device. A browser may hold a page's sound back until the person presses
// something on it: the call says so, and every press tries again.
async function hearThem(leg) {
  let held = false;
  try {
    await leg.speaker.play();
  } catch (error) {
    held = error.name === 'NotAllowedError';
  }
  if (leg.held === held || legOf(leg.link) !== leg) return;
  leg.held = held;
  renderCall();
}

// Two devices in one room would howl (howl.js): each turns down what it plays when it comes round.
function listenTo({ howl, audio: { receiver } }) {
  if (!canTurnDown() || !page.call.sound) return;
  const { ctx } = page.call.sound;
  try {
    howl.listen(ctx, receiver.node || ctx.createMediaStreamSource(new MediaStream([receiver.track])));
  } catch {
    // It is heard all the same.
  }
}

// How many devices are in a call by way of these: each, and those it brought in itself (guests
// connected with each other can).
export function devicesBy(legs) {
  return legs.reduce((sum, leg) => sum + 1 + leg.others, 0);
}

// Tells each device how many others hear it: one in the call, those in it with it; one still
// asked, everyone asked, as any of them may be in the call by the time it answers.
function tellCounts() {
  const inIt = page.call.legs.filter((leg) => leg.audio);
  for (const leg of page.call.legs) {
    const others = devicesBy((leg.audio ? inIt : page.call.legs).filter((other) => other !== leg));
    if (leg.told === others) continue;
    leg.told = others;
    sendLiveMessage(leg.link, { t: 'group', others });
  }
}

/* Gives every device in the call what it is to be sent. With one, that is this device's own
 * microphone and camera; with more, the voices of all but itself, mixed into one, and their
 * cameras side by side. Each is told how many others there are before any of it changes. */
export function shareOut() {
  tellCounts();
  const legs = page.call.legs.filter((leg) => leg.audio);
  const others = legs.length - 1;
  page.call.voice = page.call.mic.track;
  page.call.mic.guard(legs.some((leg) => !peerSupportsFeature(leg.link.peerCapabilities, FEATURE_HOWL)));
  if (others > 0 && !page.call.mix) {
    page.call.mix = new VoiceMix(page.call.sound.ctx, page.call.voice);
    // A browser that scrambles what a page reads off a canvas passes no pictures on, and those who
    // watch a room have none: each device is sent this one's camera alone.
    page.call.wall = canvasReadsBack() && !page.call.inRoom ? new PictureWall() : null;
  }
  if (page.call.wall) {
    const pictures = new Map(legs.filter((leg) => leg.face && leg.peerCamera).map((leg) => [leg, leg.face]));
    if (page.call.camera) pictures.set(page.call, callSelfEl);
    page.call.wall.show(pictures);
  }
  for (const leg of legs) {
    give(leg, 'voice', leg.audio, others > 0 ? page.call.mix.without(leg, leg.audio.receiver.track) : page.call.voice);
    const picture = others > 0 && page.call.wall ? page.call.wall.without(leg) : page.call.camera;
    if (!!picture !== !!leg.picture) sendLiveMessage(leg.link, { t: 'cam', on: !!picture });
    give(leg, 'picture', leg.video, picture);
  }
  if (others < 1) endMix();
  writeDown();
}

function give(leg, what, line, track) {
  if (leg[what] === track) return;
  leg[what] = track;
  // Without the voice there is no call; without a picture there still is.
  line.sender.replaceTrack(track).catch(() => { if (what === 'voice' && leg.voice === track) legFailed(leg); });
}

function endMix() {
  if (page.call.mix) page.call.mix.close();
  if (page.call.wall) page.call.wall.close();
  page.call.mix = null;
  page.call.wall = null;
}

// The other device's camera is on: its picture is waited for. One through the relay comes whole.
function expectFace(leg) {
  if (leg.transport.relay) return;
  askUntilDrawn(leg.link, leg.face, leg.video.receiver, () => legOf(leg.link) === leg && leg.peerCamera);
}

// Ends the whole call, for every device in it, on the device that made the room.
export function hangUp() {
  if (!page.call) return;
  for (const leg of page.call.legs) {
    sendLiveMessage(leg.link, { t: leg.role === 'ringing' ? 'decline' : 'hangup' });
    if (leg.startedAt) closeLeg(leg, `You ended the call after ${callClock(Date.now() - leg.startedAt)}. Nothing of it was kept.`);
    else closeLeg(leg, leg.role === 'ringing' ? 'Declined. Nothing was sent.' : 'You ended the call. Nothing was sent.');
  }
  // One whose connection is gone hears of it once it is back (goOnWith).
  for (const { row, startedAt } of page.call.lost.values()) {
    if (row) endRow(row, `You ended the call after ${callClock(Date.now() - startedAt)}. Nothing of it was kept.`);
  }
  finishCall();
}

// Takes one device out of a call; the others go on talking.
export function takeOut(l) {
  const leg = legOf(l);
  if (!leg) return;
  sendLiveMessage(l, { t: 'hangup' });
  endLeg(leg, leg.startedAt
    ? `You took this device out of the call after ${callClock(Date.now() - leg.startedAt)}. Nothing of it was kept.`
    : 'You stopped calling. Nothing was sent.', { own: true });
}

// One device is no longer in the call, whoever ended that. With none left, neither is this one, and a
// person who did not end it is told why.
export function endLeg(leg, outcome, { own = false } = {}) {
  if (legOf(leg.link) !== leg) return;
  const { inRoom, startedAt, several } = page.call;
  const watched = page.call.way === 'room' && !inRoom && leg.role === 'live';
  closeLeg(leg, outcome);
  page.call.legs = page.call.legs.filter((other) => other !== leg);
  const over = !page.call.legs.length && !page.call.lost.size;
  if (over) finishCall();
  else {
    if (page.call.mic) shareOut();
    syncTransferWakeLock();
    renderCall();
  }
  if (watched) roomLost(outcome);
  else if (over && inRoom && startedAt) roomLeft();
  else if (over && !own) tellCallOver(leg, several, outcome);
}

export function closeLeg(leg, outcome) {
  clearTimeout(leg.timer);
  clearInterval(leg.telling);
  if (leg.howl) leg.howl.stop();
  if (page.call.mix) page.call.mix.remove(leg);
  if (page.call.wall) page.call.wall.remove(leg);
  // A request for the call still unanswered waits for its answer (askSettled).
  letGo(leg.audio);
  letGo(leg.video);
  for (const el of [leg.speaker, leg.face]) {
    if (!el) continue;
    if (el.srcObject) el.srcObject = null;
    el.remove();
  }
  endRow(leg.row, outcome);
}

export function endRow(row, outcome) {
  row.setStatus('Ended');
  row.setOutcome(outcome, { ok: true });
  row.setActions([]);
}

// The call is over: the microphone and the camera are let go at once.
export function finishCall() {
  endMix();
  stopSubtitles();
  if (page.call.ear) page.call.ear.close();
  smallWindow.close();
  if (callOnFullScreen()) document.exitFullscreen().catch(() => {});
  clearInterval(page.call.clock);
  for (const { timer } of page.call.lost.values()) clearTimeout(timer);
  if (page.call.mic) page.call.mic.close();
  if (page.call.camera) page.call.camera.stop();
  if (page.call.sound) page.call.sound.release();
  callSelfEl.srcObject = null;
  page.call = null;
  syncTransferWakeLock();
  syncCallKeys();
  renderCall();
}

// The microphone and the camera are on for a call that goes on, never for one that waits.
export function turnTracks() {
  const waits = callWaits();
  if (page.call.mic) page.call.mic.turn(!page.call.muted && !waits);
  if (page.call.camera) page.call.camera.enabled = !waits;
}

export function setMuted(muted) {
  if (!(callIsLive() || callWaits()) || page.call.muted === muted) return;
  page.call.muted = muted;
  turnTracks();
  page.call.openSince = callIsLive() ? Date.now() : 0;
  tellMic();
  syncCallKeys();
  renderCall();
}

// Each device is told when nothing comes from this one's microphone, turned off here or in the
// device's settings, and when it is on again.
function tellMic() {
  const { mic } = page.call;
  const silent = page.call.muted || mic.muted || !mic.track;
  const live = liveLegs();
  for (const leg of live) {
    // With a walkie-talkie of several, it hears the others through this device.
    const off = silent && !(page.call.way === 'push' && live.some((other) => other !== leg && !other.peerMuted));
    if (leg.toldOff === off) continue;
    leg.toldOff = off;
    sendLiveMessage(leg.link, { t: 'mic', on: !off });
  }
}

// The microphone was muted in the device's settings, or is on again; something came from it for
// the first time; it goes through the page from now on (howl.js); or it was unplugged, and the call
// takes the one there is now.
async function micChanged() {
  const c = page.call;
  if (!c || !c.mic) return;
  if (c.mic.gone) {
    c.mic.close();
    const mic = await getMicrophone(c.way).catch((error) => Microphone.none(whyNot(error, 'microphone')));
    if (page.call !== c) {
      mic.close();
      return;
    }
    c.mic = mic;
    turnTracks();
    c.openSince = callWaits() ? 0 : Date.now();
  }
  useMic();
}

// The voices are mixed anew, with the new one among them.
export function useMic() {
  if (page.call.voice !== page.call.mic.track) {
    endMix();
    shareOut();
  }
  tellMic();
  renderCall();
}

// The camera `track` is the call's from here on.
function watchCamera(track) {
  const c = page.call;
  track.enabled = !callWaits();
  try { track.contentHint = 'motion'; } catch {}
  track.onended = () => {
    if (page.call !== c || c.camera !== track) return;
    c.camera = null;
    c.trouble = 'Your camera was unplugged or turned off.';
    shareOut();
    renderCall();
  };
  track.onmute = tellRoom;
  track.onunmute = tellRoom;
  // A phone's front and back cameras: offered to switch between once there is more than one.
  navigator.mediaDevices.enumerateDevices().then((devices) => {
    c.cameras = devices.filter((d) => d.kind === 'videoinput').length;
    if (page.call === c) renderCall();
  }).catch(() => {});
}

// Turns the camera to `facing` on, or off when it is null; the one in use goes first, as a phone
// gives one camera at a time.
export async function setCamera(facing) {
  const c = page.call;
  if (!c || !(callIsLive() || callWaits() || c.inRoom) || c.cameraBusy) return;
  c.cameraBusy = true;
  c.trouble = '';
  const last = c.camera;
  if (last) last.stop();
  try {
    if (!facing) {
      c.camera = null;
      return;
    }
    renderCall();
    const stream = await getCamera(facing, c.inRoom ? ROOM_PICTURES : undefined);
    const [track] = stream.getVideoTracks();
    // The call ended while the camera was being turned on: it goes off at once.
    if (page.call !== c || !track) {
      for (const one of stream.getTracks()) one.stop();
      return;
    }
    c.camera = track;
    c.facing = facing;
    watchCamera(track);
  } catch (error) {
    c.trouble = whyNot(error, 'camera');
    c.camera = null;
  } finally {
    c.cameraBusy = false;
    if (page.call === c) {
      renderCall();
      if (c.camera !== last) shareOut();
    }
  }
}

export function renderCallClock() {
  if (!callClockEl) return;
  const live = callIsLive();
  callClockEl.hidden = !live;
  callClockEl.textContent = live ? callClock(Date.now() - page.call.startedAt) : '';
  if (page.call && page.call.inRoom) roomViewClockEl.textContent = callClock(Date.now() - page.call.startedAt);
  renderCallNotice();
}

// What keeps this device from being heard or seen, or the others from being heard, and what the
// person can do about it.
function renderCallNotice() {
  const says = [];
  if (page.call) {
    const { mic, muted, openSince } = page.call;
    if (mic && !mic.track && mic.why) says.push(`${mic.why} You hear them, and they cannot hear you.`);
    else if (mic && mic.muted) says.push(MIC_MUTED);
    else if (mic && !mic.heard && !muted && openSince && Date.now() - openSince > MIC_SILENT_AFTER_MS) says.push(MIC_SILENT);
    if ((mic && mic.near) || liveLegs().some((leg) => leg.howl.near)) says.push(NEAR_EACH_OTHER);
    if (page.call.sound && page.call.sound.outputFailed) says.push(OUTPUT_LOST);
    if (page.call.legs.some((leg) => leg.held)) says.push('The browser holds their voice back until you press something here.');
    if (page.call.trouble) says.push(page.call.trouble);
    if (page.call.way === 'room' && !page.call.inRoom) for (const leg of liveLegs()) says.push(...roomTroubles(leg));
  }
  if (says.join() === callNoticeEl.dataset.says) return;
  callNoticeEl.dataset.says = says.join();
  callNoticeEl.replaceChildren(...says.map((text) => Object.assign(document.createElement('p'), { textContent: text })));
  callNoticeEl.hidden = !says.length;
  syncCallRoom();
}

// The page keeps room at its foot for the call, so that nothing stays under it. Beside the shared
// page, a screen being watched or an open window the call makes itself small, and Switch camera is
// under More.
export function syncCallRoom() {
  if (!callViewEl) return;
  callViewEl.classList.toggle('is-telling', englishText(callStateEl) !== CALL_IS_LIVE || !callNoticeEl.hidden);
  const beside = (page.call?.legs.length > 0 || callWaits()) && !callViewEl.classList.contains('is-ringing') && callViewEl.ownerDocument === document
    && (!!page.boardView?.visible || !!page.screenViewLink || openWindows.size > 0);
  callViewEl.classList.toggle('is-beside', beside);
  const next = beside ? callSmallBtn : callMoreBtn;
  if (callFlipBtn.nextElementSibling !== next) next.before(callFlipBtn);
  const card = callViewEl.hidden ? callOverEl : callViewEl;
  const room = card.hidden || smallWindow.isOpen ? 0 : card.offsetHeight + 24;
  document.documentElement.style.setProperty('--call-room', `${room}px`);
}

const theyEnded = ({ startedAt }) => `The other device ended the call after ${callClock(Date.now() - startedAt)}. Nothing of it was kept.`;

// A call frame from the other device. Only over a checked connection (handleLiveFrame).
export async function handleCallMessage(l, message) {
  // What belonged to a connection that has since been replaced is gone with it.
  const calls = message.t === 'ring' || message.t === 'again';
  const before = legOf(l);
  if (before && before.transport !== l.transport) {
    callLinkGone(l);
    if (!calls) return;
  }
  if (calls) ringAgain();
  let leg = legOf(l);
  const others = Number.isInteger(message.others) && message.others > 0 && message.others < MAX_ROOM_SEATS ? message.others : 0;
  switch (message.t) {
    case 'ring': {
      const ring = { others, way: Object.hasOwn(CALL_WAYS, message.way) ? message.way : 'talk', again: message.again === true };
      if (leg?.again?.secret) {
        // It hung up while the connection was gone, and calls anew.
        endLeg(leg, theyEnded(leg));
        leg = null;
      }
      if (!leg) ringIn(l, ring);
      else if (leg.role === 'calling' && givesWay(l)) {
        // Both pressed Talk live at once: this device answers the other's call with the
        // microphone it already has. One with others in it, or of another way, is for the person
        // to answer, in place of what this device began. One that talks already stays where it is.
        if (isSameCall(ring, page.call.way)) await answerNow(leg);
        else if (callIsLive()) {
          endLeg(leg, CALL_ENGAGED);
          ringIn(l, ring);
        } else {
          for (const other of page.call.legs.filter((one) => one !== leg)) takeOut(other.link);
          askToAnswer(leg, ring);
        }
      }
      break;
    }
    case 'pickup':
      await takePickup(l, message);
      break;
    case 'connect':
      await takeConnect(l, message);
      break;
    case 'again':
      await goOnWith(l, leg, message.proof, others);
      break;
    case 'decline':
      if (!leg || leg.role !== 'calling') break;
      endLeg(leg, message.why === 'unable'
        ? 'The other device cannot talk live from the browser it uses. Nothing was sent.'
        : 'They chose not to answer. Nothing was sent.');
      break;
    case 'engaged':
      if (leg && leg.role === 'calling') {
        endLeg(leg, takesGroups(l) && message.later !== true
          ? 'The other device is on another call. It sees that you called, and can bring you in.'
          : CALL_ENGAGED);
      }
      break;
    case 'hangup':
      // A request for the call that was waiting was not taken.
      if (askSettled(l, 'pickup')) takeBackOffer(l.transport);
      if (!leg) break;
      if (leg.startedAt) endLeg(leg, theyEnded(leg));
      else if (leg.role === 'ringing') endLeg(leg, message.why === 'unanswered' ? 'Missed. Nothing was sent.' : 'The other device stopped calling. Nothing was sent.');
      else endLeg(leg, 'The call ended. Nothing was sent.');
      break;
    case 'mic':
    case 'cam':
      // Who answers a call that goes on may have a camera on already, and says so first.
      if (!leg || !(leg.role === 'live' || leg.role === 'answering' || leg.again) || typeof message.on !== 'boolean') break;
      if (message.t === 'mic') leg.peerMuted = !message.on;
      else leg.peerCamera = message.on;
      if (message.t === 'mic' && page.call.way === 'push') tellMic();
      if (message.t === 'mic' && page.call.way === 'room' && !page.call.inRoom) {
        if (leg.peerMuted) soundAlarm();
        else arrivalAlerts.hush();
      }
      renderCall();
      if (message.t === 'mic' || !leg.face) break;
      if (page.call.wall) shareOut();
      if (message.on) expectFace(leg);
      else smallWindow.check();
      break;
    case 'group':
      if (!leg) break;
      leg.others = others;
      tellCounts();
      renderCall();
      break;
    case 'room':
      if (!leg || leg.role !== 'live' || page.call.way !== 'room' || page.call.inRoom) break;
      leg.low = message.low > 0 && message.low < 1 ? message.low : null;
      leg.dark = message.dark === true;
      renderCallNotice();
      break;
    case 'subtitles':
      if (!leg || leg.role !== 'live') break;
      if (typeof message.on === 'boolean') {
        leg.writes = message.on;
        // This device writes them down itself, or its person wants none.
        if (leg.writes && (page.call.subtitles || page.call.wordless)) sendLiveMessage(l, { t: 'subtitles', read: false });
        if (!leg.writes && !page.call.subtitles) words.clear();
      } else if (typeof message.read === 'boolean') leg.reads = message.read;
      renderCall();
      break;
    case 'said':
      if (!leg || !leg.writes || page.call.subtitles || page.call.wordless || !Object.hasOwn(SPEAKERS, message.by)
        || typeof message.text !== 'string' || message.text.length > SAID_MOST) break;
      showWords(message.by, SPEAKERS[message.by](l), message.text, message.done === true);
      break;
    default:
      break;
  }
}

export function startCalls() {
  for (const press of ['click', 'keydown']) {
    document.addEventListener(press, () => {
      for (const leg of liveLegs()) if (leg.held) hearThem(leg);
    }, true);
  }
}
