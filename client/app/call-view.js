/**
 * A call on the screen: who is in it, its buttons, and how it stays on top of whatever is open.
 */

import { wordsFor } from '../button-answer.js';
import { englishText } from '../i18n.js';
import { arrange } from '../group-call.js';
import { whileHeld } from '../hold-button.js';
import { canWriteDown, spokenLanguages } from '../subtitles.js';
import { keyboardHeight } from '../board-view.js';
import { canShowScreen, canTalk, canDisguise } from './abilities.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import {
  screenViewEl, talkBtn, holdBtn, watchBtn, callViewEl, callFacesEl, callSelfEl, callStateEl,
  callFlipBtn, callOverEl, callMoreBtn, callSubtitlesLangEl, callSubtitlesHintEl, callWordsEl,
  callSmallBtn, callLoudOnlyInput, openCaptureBtn,
} from './elements.js';
import { syncThemeColor } from './views.js';
import { renderVoices } from './devices-line.js';
import { overAll, openWindows, isCovered, lookAgain } from './into-view.js';
import { capture } from './tools.js';
import { arrivalAlerts } from './arrivals.js';
import { multiDevice, deviceLabel } from './devices.js';
import { RELAY_LIVE_WHY, relayMedia, carriesLive } from './live-line.js';
import {
  CALL_IS_LIVE, CALL_WAITS, CALL_WAITS_UNSEEN, CALL_WAYS, legOf, liveLegs, callIsLive, callWaits,
  takesGroups, renderTalkButton, startCall, canBringIn, bringIn, answerCall, devicesBy, hangUp,
  takeOut, setMuted, setCamera, renderCallClock, syncCallRoom,
} from './call.js';
import { hideCallOver } from './call-break.js';
import { roomViewFlipBtn, roomView, roomSheet, hushRoom, roomState } from './watch-room.js';
import { holdToTalk, setSubtitles, stopSubtitles, smallWindow } from './call-extras.js';
import { getSendGateState } from '../link/ready.js';

const disguiseInputs = ['disguise', 'call-disguise', 'capture-disguise'].map((id) => document.getElementById(id)).filter(Boolean);
const callMediaEl = document.getElementById('call-media');
const callPeopleEl = document.getElementById('call-people');
const callTitleEl = document.getElementById('call-title');
const callAnswerBtn = document.getElementById('call-answer');
const callDeclineBtn = document.getElementById('call-decline');
const callMuteBtn = document.getElementById('call-mute');
const callCameraBtn = document.getElementById('call-camera');
const callEndBtn = document.getElementById('call-end');
const callHoldBtn = document.getElementById('call-hold');
const callMoreBoxEl = document.getElementById('call-more-box');
const callDisguiseRowEl = document.getElementById('call-disguise-row');
const callSubtitlesRowEl = document.getElementById('call-subtitles-row');
const callSubtitlesInput = document.getElementById('call-subtitles');
const callFullBtn = document.getElementById('call-full');
const callLoudEl = document.getElementById('call-loud');

/* ---------- A call on the screen ---------- */

export function renderCall() {
  if (E2E_STATE) E2E_STATE.call = page.call ? (callIsLive() && 'live') || (page.call.legs.length && !callWaits() ? page.call.legs[0].role : 'lost') : 'ended';
  renderTalkButton();
  if (openCaptureBtn) {
    // The camera and the microphone are the call's while it lasts.
    openCaptureBtn.disabled = !!page.call;
    openCaptureBtn.title = page.call ? 'Not during a live call' : '';
  }
  if (capture && !page.call) capture.giveWay(false);
  if (!callViewEl) return;
  if (page.call) hideCallOver();
  renderVoices();
  // The device in the room is dark while it is watched.
  const inRoom = !!page.call && page.call.inRoom && !!page.call.startedAt;
  roomView.show(inRoom, inRoom ? roomState() : '');
  syncThemeColor();
  if (inRoom) roomViewFlipBtn.hidden = !page.call.camera || page.call.cameras < 2;
  callViewEl.hidden = !page.call || inRoom;
  renderCallClock();
  if (callViewEl.hidden) {
    callViewEl.classList.remove('is-ringing');
    syncCallRoom();
    return;
  }
  const live = liveLegs();
  const waits = callWaits();
  const awaited = waits ? [...page.call.lost.keys(), ...page.call.legs.filter((one) => one.again).map((one) => one.link)] : [];
  const [leg] = waits ? [{ link: awaited[0], role: 'lost', others: 0 }] : live.length ? live : page.call.legs;
  const { role } = leg;
  const way = CALL_WAYS[page.call.way];
  const several = (awaited.length || live.length || page.call.legs.length) > 1;
  const name = leg.link.deviceName ? deviceLabel(leg.link) : '';
  callViewEl.classList.toggle('is-ringing', role === 'ringing');
  if (role === 'calling') {
    if (several) callTitleEl.textContent = `Calling ${page.call.legs.length} devices…`;
    else callTitleEl.textContent = name ? `Calling ${name}…` : 'Calling the other device…';
  } else if (role === 'lost') {
    if (several) callTitleEl.textContent = `Reconnecting to ${awaited.length} devices…`;
    else callTitleEl.textContent = name ? `Reconnecting to ${name}…` : 'Reconnecting to the other device…';
  } else if (role === 'ringing') callTitleEl.textContent = way.asks(name || 'The other device');
  else if (several) callTitleEl.textContent = way.live(`${devicesBy(live)} devices`);
  else callTitleEl.textContent = way.live(name || 'the other device');
  let state;
  if (role === 'calling') state = 'Ringing. Nothing is sent until they answer.';
  else if (role === 'ringing' && page.callStarting) state = 'Asking for the microphone…';
  else if (role === 'ringing') state = othersText(leg) + way.asked;
  else if (role === 'answering') state = 'Connecting…';
  else if (waits) state = page.call.camera ? CALL_WAITS_UNSEEN : CALL_WAITS;
  else state = (several ? '' : othersText(leg)) + liveState(leg, several);
  if (englishText(callStateEl) !== state) callStateEl.textContent = state;

  const talks = (live.length > 0 || waits) && page.call.way === 'talk';
  callAnswerBtn.hidden = role !== 'ringing';
  callAnswerBtn.disabled = page.callStarting;
  callAnswerBtn.textContent = way.answer;
  callDeclineBtn.hidden = role !== 'ringing';
  callMuteBtn.hidden = !talks || !page.call.mic.track;
  wordsFor(callMuteBtn, page.call.muted, 'Unmute', 'Mute');
  callMuteBtn.setAttribute('aria-pressed', String(page.call.muted));
  callCameraBtn.hidden = !talks;
  callCameraBtn.disabled = page.call.cameraBusy;
  wordsFor(callCameraBtn, page.call.camera, 'Camera off', 'Camera on');
  callCameraBtn.setAttribute('aria-pressed', String(!!page.call.camera));
  callFlipBtn.hidden = !talks || !page.call.camera || page.call.cameras < 2;
  callFlipBtn.disabled = page.call.cameraBusy;
  callEndBtn.hidden = role === 'ringing';
  if (live.length > 1) callEndBtn.textContent = 'End for everyone';
  else callEndBtn.textContent = live.length && page.call.way === 'room' ? 'Stop watching' : 'Hang up';
  callHoldBtn.hidden = !live.length || page.call.way === 'talk';
  if (!page.call.muted) callHoldBtn.textContent = 'Talking. Let go to stop';
  else callHoldBtn.textContent = page.call.way === 'room' ? 'Hold to speak into the room' : 'Hold to talk';
  callHoldBtn.setAttribute('aria-pressed', String(!page.call.muted));
  callLoudEl.hidden = !live.length || page.call.way !== 'room';
  renderCallMore(role);

  // The cameras of the others share the space.
  const seen = live.filter((one) => one.peerCamera).length;
  for (const one of live) one.face.hidden = !one.peerCamera;
  callFacesEl.hidden = !seen;
  const self = live.length > 0 && !!page.call.camera;
  callMediaEl.hidden = !(seen || self);
  callMediaEl.classList.toggle('is-self-only', self && !seen);
  callMediaEl.classList.toggle('is-group', seen > 1 || live.some((one) => one.others));
  callSelfEl.hidden = !self;
  arrangeFaces();
  callSelfEl.classList.toggle('is-mirrored', page.call.facing === 'user');
  const shown = callSelfEl.srcObject && callSelfEl.srcObject.getVideoTracks()[0];
  if (self && shown !== page.call.camera) {
    callSelfEl.srcObject = new MediaStream([page.call.camera]);
    callSelfEl.play().catch(() => {});
  } else if (!self && shown) {
    callSelfEl.srcObject = null;
  }
  syncCallRoom();
}

// What a live call says of itself.
function liveState(leg, several) {
  if (page.call.way === 'push') {
    if (!page.call.muted) return 'They hear you.';
    const speaker = liveLegs().find((one) => !one.peerMuted);
    if (!speaker) return 'Hold the button while you talk.';
    return several && speaker.link.deviceName ? `${deviceLabel(speaker.link)} is talking` : 'They are talking';
  }
  const parts = [CALL_IS_LIVE];
  if (page.call.way === 'room' && page.call.loudAt) parts.push(`loud at ${page.call.loudAt}`);
  if (page.call.way === 'talk') {
    if (page.call.muted) parts.push('your microphone is off');
    if (leg.peerMuted && !several && !leg.others) parts.push('their microphone is off');
  }
  return parts.join(' · ');
}

export function callOnFullScreen() {
  return !!callViewEl && document.fullscreenElement === callViewEl;
}

// What else there is in a call, under More; the voice can be disguised before it is answered too.
function renderCallMore(role) {
  const live = role === 'live';
  const asked = role === 'ringing' && page.call.way !== 'room';
  const writer = liveLegs().some((leg) => leg.writes);
  callMoreBtn.hidden = !live;
  callMoreBtn.setAttribute('aria-expanded', String(page.call.more));
  callDisguiseRowEl.hidden = !canDisguise;
  callSubtitlesRowEl.hidden = !live;
  callSubtitlesInput.checked = page.call.writing || (writer && !page.call.wordless);
  callSubtitlesLangEl.hidden = !canWriteDown || writer;
  callSubtitlesHintEl.hidden = !live || !callSubtitlesHintEl.textContent;
  callSmallBtn.hidden = !live || !(smallWindow.isOpen || smallWindow.possible);
  callSmallBtn.textContent = smallWindow.isOpen ? 'Back to the page' : 'Small window';
  callFullBtn.hidden = !live || !callViewEl.requestFullscreen || smallWindow.isOpen
    || !(callOnFullScreen() || liveLegs().some((leg) => leg.peerCamera));
  callFullBtn.textContent = callOnFullScreen() ? 'Leave full screen' : 'Full screen';
  callMoreBoxEl.hidden = live ? !page.call.more : !(asked && canDisguise);
  callWordsEl.hidden = !callWordsEl.childElementCount;
}

// The cameras of the others, as large as there is room for. Several leave the corner of this device's own
// picture free; without one, a last row that is not full stands in the middle.
const OWN_GAP = 10;

export function arrangeFaces() {
  const faces = [...callFacesEl.children].filter((el) => el.className === 'call-remote' && !el.hidden);
  const { clientWidth, clientHeight } = callMediaEl;
  if (!faces.length || !clientWidth || !clientHeight) return;
  const { offsetWidth, offsetHeight } = callSelfEl;
  const own = offsetWidth ? [offsetWidth + OWN_GAP, offsetHeight + OWN_GAP] : undefined;
  const { columns, rows, width, height } = arrange(faces.map((el) => [el.videoWidth || el.width || 4, el.videoHeight || el.height || 3]), clientWidth, clientHeight, own);
  const { style } = callFacesEl;
  style.setProperty('--across', columns);
  style.setProperty('--down', rows);
  style.width = `${(100 * width) / clientWidth}%`;
  style.height = `${(100 * height) / clientHeight}%`;
  const spare = own ? 0 : columns * rows - faces.length;
  faces.forEach((face, i) => { face.style.translate = i < columns * (rows - 1) ? '' : `${50 * spare}%`; });
}

// A person asked into a call of several, or in one, is always told who else hears them.
function othersText({ role, others }) {
  if (!others) return '';
  if (page.call.way === 'room') {
    if (role === 'ringing') return others === 1 ? '1 more device is asked as well. ' : `${others} more devices are asked as well. `;
    return others === 1 ? '1 more device is watching too, and hears what you say into the room. ' : `${others} more devices are watching too, and hear what you say into the room. `;
  }
  if (role === 'ringing') return others === 1 ? 'With 1 more device, which will hear you too. ' : `With ${others} more devices, which will hear you too. `;
  return others === 1 ? '1 more device is in this call and hears you too. ' : `${others} more devices are in this call and hear you too. `;
}

/* ---------- Who is in the call ---------- */

// On a device connected to several: who is in the call, and who can be brought in. Each line is
// kept from one time to the next, so that a button keeps its focus.
const personRows = new WeakMap();

function personRow(l) {
  if (personRows.has(l)) return personRows.get(l);
  const item = document.createElement('li');
  item.className = 'call-person';
  const name = document.createElement('span');
  name.className = 'call-person-name';
  name.translate = false;
  const state = document.createElement('span');
  state.className = 'call-person-state';
  const act = document.createElement('button');
  act.type = 'button';
  act.className = 'btn';
  act.onclick = () => (legOf(l) ? takeOut(l) : bringIn(l));
  item.append(name, state, act);
  const row = { item, name, state, act };
  personRows.set(l, row);
  return row;
}

function personState(l, leg) {
  if (!leg) {
    const gate = getSendGateState(l, { ignoreFiles: true });
    if (!gate.enabled) return gate.reason;
    if (!takesGroups(l)) return 'Runs an older Atonashi: reload it there to talk';
    if (!carriesLive(l)) return RELAY_LIVE_WHY;
    if (!canBringIn(l)) return 'Cannot join: the device you are talking with runs an older Atonashi';
    return page.call.wanting.has(l) ? 'Wants to join' : 'Not in the call';
  }
  if (leg.role !== 'live') return leg.role === 'calling' && !leg.again ? 'Ringing…' : 'Connecting…';
  if (page.call.way === 'push') return leg.peerMuted ? 'Listening' : 'Talking';
  if (leg.others) return leg.others === 1 ? 'In the call, with 1 more device' : `In the call, with ${leg.others} more devices`;
  return leg.peerMuted ? 'In the call, microphone off' : 'In the call';
}

export function renderPeople() {
  if (!callPeopleEl) return;
  const open = page.call && page.call.mic && page.call.way !== 'room' && multiDevice() ? page.links.filter((l) => l.transportOpen) : [];
  // Whom another device has in the call already is not known here, only how many. So nobody is said
  // not to be in it: there are those this one talks with itself, and those that called it.
  const people = open.length && page.call.legs.some((leg) => leg.others) ? open.filter((l) => legOf(l) || page.call.wanting.has(l)) : open;
  callPeopleEl.hidden = people.length < 2;
  const items = callPeopleEl.hidden ? [] : people.map((l) => {
    const row = personRow(l);
    const leg = legOf(l);
    const label = deviceLabel(l, `Device ${page.links.indexOf(l) + 1}`);
    row.name.textContent = label;
    row.state.textContent = personState(l, leg);
    row.item.classList.toggle('is-wanting', !leg && page.call.wanting.has(l));
    row.act.textContent = leg ? 'Remove' : 'Bring in';
    row.act.setAttribute('aria-label', leg ? `Take ${label} out of the call` : `Bring ${label} into the call`);
    row.act.disabled = !leg && !canBringIn(l);
    return row.item;
  });
  if (callPeopleEl.children.length !== items.length || items.some((item, i) => callPeopleEl.children[i] !== item)) {
    callPeopleEl.replaceChildren(...items);
  }
}

/* ---------- Over whatever is open ----------
 *
 * A call, its last word and the warning that the page is about to forget stand over the page. An open
 * window (a modal <dialog>) lies over all of that and lets nobody press it, and so does a screen that is
 * watched on the whole display. So they stand in what is on top, and go back once that is closed.
 */

export function placeOverAll() {
  const full = document.fullscreenElement;
  const top = full && full === screenViewEl ? full : [...openWindows].pop();
  for (const [el, place] of overAll) {
    // The call may be in a window of its own.
    if (el.ownerDocument !== document || (top ? el.parentElement === top : el.previousSibling === place)) continue;
    if (top) top.append(el);
    else place.after(el);
    // A browser may stop what is moved.
    for (const video of el.querySelectorAll('video')) if (video.srcObject) video.play().catch(() => {});
  }
  if (page.toldOver && !isCovered()) hideCallOver();
  lookAgain();
  syncCallRoom();
}

const windowsOpen = new MutationObserver((changes) => {
  for (const { target } of changes) openWindows[target.open ? 'add' : 'delete'](target);
  placeOverAll();
});

function aboveKeyboard() {
  document.documentElement.style.setProperty('--keyboard', `${keyboardHeight()}px`);
}

// The buttons of a headset, of the system and of a small picture do what those of the call do. Chrome
// opens the small window by itself when the person goes to another page meanwhile.
export function syncCallKeys() {
  const { mediaSession } = navigator;
  if (!mediaSession) return;
  const waits = callWaits();
  const live = waits || (callIsLive() && !page.call.inRoom);
  const acts = {
    togglemicrophone: () => { if (page.call.mic.track) setMuted(!page.call.muted); },
    togglecamera: () => { if (page.call.way === 'talk') setCamera(page.call.camera ? null : page.call.facing); },
    hangup: hangUp,
    enterpictureinpicture: () => smallWindow.open().catch(() => {}),
  };
  for (const [name, act] of Object.entries(acts)) {
    try { mediaSession.setActionHandler(name, live ? act : null); } catch {}
  }
  // Some browsers answer with a promise, which fails while the page is out of sight.
  try {
    mediaSession.setMicrophoneActive(live && !waits && !page.call.muted)?.catch(() => {});
    mediaSession.setCameraActive(live && !waits && !!page.call.camera)?.catch(() => {});
  } catch {}
}

// The languages a call can be written down in, named in the page's own, which may have changed.
function nameLanguages() {
  const { value } = callSubtitlesLangEl;
  callSubtitlesLangEl.replaceChildren(...spokenLanguages().map(([tag, name]) => new Option(name, tag)));
  if (value) callSubtitlesLangEl.value = value;
}

export function startCallView() {
  for (const el of document.querySelectorAll('dialog')) windowsOpen.observe(el, { attributeFilter: ['open'] });
  document.addEventListener('fullscreenchange', placeOverAll);

  // The keyboard of a phone lies over the foot of the page. A call that rings meanwhile stands above it.
  window.visualViewport?.addEventListener('resize', aboveKeyboard);
  window.visualViewport?.addEventListener('scroll', aboveKeyboard);

  if (canTalk) {
    if (talkBtn) talkBtn.onclick = () => startCall('talk');
    if (holdBtn) holdBtn.onclick = () => startCall('push');
    if (watchBtn) watchBtn.onclick = () => roomSheet.show(watchBtn);
  }
  if (callHoldBtn) {
    whileHeld(callHoldBtn, (on) => {
      page.holding = on;
      holdToTalk();
    });
  }
  for (const input of disguiseInputs) {
    input.onchange = () => {
      page.disguised = input.checked;
      for (const one of disguiseInputs) one.checked = page.disguised;
      if (page.call && page.call.mic && !page.call.inRoom) page.call.mic.disguise(page.disguised);
      if (capture) capture.disguise(page.disguised);
    };
  }
  if (callMoreBtn) {
    callMoreBtn.onclick = () => {
      page.call.more = !page.call.more;
      if (canWriteDown) nameLanguages();
      renderCall();
      if (page.call.more) callMoreBoxEl.scrollIntoView({ block: 'nearest' });
    };
  }
  if (callSubtitlesInput) callSubtitlesInput.onchange = () => { setSubtitles(callSubtitlesInput.checked); };
  if (callSubtitlesLangEl) {
    callSubtitlesLangEl.onchange = () => {
      if (!page.call || !page.call.writing) return;
      stopSubtitles();
      setSubtitles(true);
    };
  }
  if (callSmallBtn) {
    callSmallBtn.onclick = () => {
      if (smallWindow.isOpen) smallWindow.close();
      else smallWindow.open().catch(() => {});
    };
  }
  if (callFullBtn) {
    callFullBtn.onclick = () => {
      if (callOnFullScreen()) document.exitFullscreen().catch(() => {});
      else callViewEl.requestFullscreen().catch(() => {});
    };
    callViewEl.addEventListener('fullscreenchange', () => { if (page.call) renderCall(); });
  }
  if (callLoudOnlyInput) callLoudOnlyInput.onchange = hushRoom;
  document.getElementById('room-view-stop').onclick = hangUp;
  roomViewFlipBtn.onclick = () => setCamera(page.call.facing === 'user' ? 'environment' : 'user');
  for (const press of ['pointerdown', 'keydown']) document.addEventListener(press, () => arrivalAlerts.hush(), true);
  // The greyed-out Live card shows what this browser will offer once a device is connected.
  for (const [id, offered] of [['live-soon-talk', canTalk], ['live-soon-hold', canTalk], ['live-soon-watch', canTalk], ['live-soon-screen', canShowScreen], ['live-soon-recording', !canShowScreen]]) {
    const button = document.getElementById(id);
    if (button) button.hidden = !offered;
  }
  if (callAnswerBtn) callAnswerBtn.onclick = answerCall;
  if (callDeclineBtn) callDeclineBtn.onclick = hangUp;
  if (callEndBtn) callEndBtn.onclick = hangUp;
  if (callMuteBtn) callMuteBtn.onclick = () => setMuted(!page.call.muted);
  if (callCameraBtn) callCameraBtn.onclick = () => { setCamera(page.call.camera ? null : page.call.facing); };
  if (callFlipBtn) callFlipBtn.onclick = () => { setCamera(page.call.facing === 'user' ? 'environment' : 'user'); };
  if (callMediaEl) callMediaEl.addEventListener('contextmenu', (event) => event.preventDefault());
  if (callViewEl && typeof ResizeObserver === 'function') {
    const cards = new ResizeObserver(syncCallRoom);
    cards.observe(callViewEl);
    cards.observe(callOverEl);
    new ResizeObserver(arrangeFaces).observe(callMediaEl);
  }
  // Tests read what has gone each way for the call, on its connections.
  if (E2E_STATE) {
    E2E_STATE.callStats = async () => {
      const out = { audioIn: 0, audioOut: 0, videoIn: 0, videoOut: 0, soundPackets: 0, loudness: false };
      for (const { transport } of page.call ? page.call.legs : []) {
        if (transport.relay) {
          const [sound, picture] = relayMedia(transport).counts;
          out.audioIn += sound.in;
          out.audioOut += sound.out;
          out.videoIn += picture.in;
          out.videoOut += picture.out;
          continue;
        }
        (await transport.pc.getStats()).forEach((stat) => {
          if (stat.type === 'inbound-rtp') out[stat.kind === 'audio' ? 'audioIn' : 'videoIn'] += stat.bytesReceived || 0;
          if (stat.type === 'outbound-rtp') out[stat.kind === 'audio' ? 'audioOut' : 'videoOut'] += stat.bytesSent || 0;
          if (stat.type === 'outbound-rtp' && stat.kind === 'audio') out.soundPackets += stat.packetsSent || 0;
        });
        out.loudness ||= transport.pc.remoteDescription.sdp.includes('audio-level');
      }
      return out;
    };
    // ...and how many transceivers each connection keeps, which later calls use again.
    E2E_STATE.transceivers = () => page.links.map((l) => (l.transport && l.transport.pc
      ? l.transport.pc.getTransceivers().filter((t) => !t.stopped).length
      : 0));
  }
}
