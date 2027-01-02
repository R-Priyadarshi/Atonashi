/**
 * Show my screen
 *
 * A computer shows its screen, live, to the devices it is connected to, and nothing of it is
 * recorded anywhere. Each device is asked first and nothing is sent until it presses Watch:
 * it then asks for the picture with a description of its own, over the connection itself,
 * and the showing device answers with its screen. No server takes part. The picture goes in
 * the connection whose certificates the security code is worked out from, encrypted by it
 * end to end, or, through Atonashi's relay, sealed as everything there is. Its sound goes along
 * when the browser can take it.
 */

import { wordsFor } from '../button-answer.js';
import { peerSupportsFeature, FEATURE_SCREEN } from '../capabilities.js';
import { IS_E2E } from './address.js';
import { canShowScreen } from './abilities.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { screenViewEl, screenVideoEl, talkBtn, holdBtn, watchBtn, boardBtn } from './elements.js';
import { formatBytes } from './format.js';
import { addActivity, setStatus } from './activity.js';
import { bringIntoView } from './into-view.js';
import { addTransferRow } from './transfer-row.js';
import { buildOutboundEntriesFromInput } from './chosen-files.js';
import { startDetailsCheck, entriesToSend } from './details-check.js';
import { tellArrival } from './arrivals.js';
import { sendTargets, getPageSendGate } from './devices.js';
import { sendWeight } from './sending.js';
import { VIEW_MEDIA_MAX_BYTES, viewKindOfFile, showKind, sendSeenOnce } from './seen-once.js';
import {
  relayMedias, RELAY_LIVE_WHY, relayMedia, carriesLive, letGo, sendLiveMessage, sendLiveFrame,
  toReceive, askUntilDrawn, overTheLink, describe, liveAsks, askSent, forgetAsk, holdLiveMessages,
  releaseLiveMessages, makeRoomForOffer, takeBackOffer, restSpareLines, giveBits,
} from './live-line.js';
import { callTransceivers, syncCallRoom } from './call.js';
import { renderScreenPoint } from './write-and-draw.js';
import { getSendGateState } from '../link/ready.js';

const screenBtn = document.getElementById('show-screen');
const screenAudioEl = document.getElementById('screen-audio');
const screenSoundBtn = document.getElementById('screen-sound');
const screenViewStateEl = document.getElementById('screen-view-state');
const screenFullBtn = document.getElementById('screen-full');
const screenStopWatchingBtn = document.getElementById('screen-stop-watching');

// This device's screen while it is shown, and each connection's part in a screen: on the
// showing side 'asked' and then 'showing', on the other 'invited' and then 'watching'.
let screenStream = null;
export const screenLinks = new Map(); // link -> { transport, role, row, picture, sound }
// The Live card: messages, Talk live, and Show my screen or, where this browser cannot show its
// screen live, a recording of it. Before a device is connected it waits, greyed out.
const liveWhyEl = document.getElementById('live-why');
const recordingBtn = document.getElementById('send-recording');
const recordingInput = document.getElementById('recording-input');
// A recording goes to be seen once: the other device must take videos to see once.
const RECORDING_GATE = Object.freeze({ text: true, view: true, media: true });
const RECORDING_HOW = 'This browser cannot show its screen live: record it with the device’s own screen recorder, then send the recording. They see it once and get no copy.';
let recordingSending = false;

export const SCREEN_MESSAGES = new Set(['ask', 'watch', 'answer', 'no', 'end', 'busy', 'redraw']);

// The devices this one can show its screen to now: not one that is showing this one its own,
// or offering to, as a connection carries one screen at a time.
function screenTargets() {
  return sendTargets().filter((l) => carriesLive(l)
    && peerSupportsFeature(l.peerCapabilities, FEATURE_SCREEN)
    && getSendGateState(l, { ignoreFiles: true }).enabled
    && !screenLinks.has(l));
}

export function screenBusy() {
  return !!screenStream || [...screenLinks.values()].some((st) => st.role === 'watching');
}

export function renderScreenButton() {
  if (!screenBtn) return;
  screenBtn.hidden = !canShowScreen || !page.links.some((l) => l.transportOpen);
  wordsFor(screenBtn, screenStream, 'Stop showing', 'Show my screen');
  if (screenStream) {
    screenBtn.disabled = false;
    screenBtn.title = '';
  } else {
    const ready = screenTargets().length > 0;
    screenBtn.disabled = !ready;
    screenBtn.title = ready ? 'Show your screen live, once the other device presses Watch' : screenWhyNot();
  }
  renderLiveCard();
}

// A phone shows no tooltip, so the line under the Live card's buttons says why one is greyed
// out (not while the browser asks for the microphone, which is no fault), and otherwise how
// to show a screen this browser cannot show live.
export function renderLiveCard() {
  if (!liveWhyEl) return;
  const shown = [talkBtn, screenBtn, recordingBtn, boardBtn, holdBtn, watchBtn].filter((b) => b && !b.hidden);
  const off = shown.find((b) => b.disabled && b.title && !(b === talkBtn && page.callStarting));
  if (talkBtn.disabled && !page.callStarting) page.liveTrouble = '';
  const text = page.liveTrouble || (off ? off.title : shown.includes(recordingBtn) ? RECORDING_HOW : '');
  liveWhyEl.textContent = text;
  liveWhyEl.hidden = !text;
  liveWhyEl.classList.toggle('hint-warn', !!page.liveTrouble);
}

export function tellLiveTrouble(text) {
  page.liveTrouble = text;
  setStatus(text);
  renderLiveCard();
  bringIntoView(liveWhyEl);
}

// Where this browser cannot show its screen live, as on a phone, a recording made
// with the device's own recorder goes in its place: to be seen once, cleaned as the boxes
// under Send ask, and without touching what is chosen there.
export function renderRecordingButton() {
  if (!recordingBtn) return;
  recordingBtn.hidden = canShowScreen || !page.links.some((l) => l.transportOpen);
  const gate = getPageSendGate(RECORDING_GATE);
  recordingBtn.disabled = recordingSending || !gate.enabled;
  recordingBtn.title = recordingSending ? '' : gate.enabled ? 'Choose a recording of your screen: they see it once and get no copy' : gate.reason;
  renderLiveCard();
}

async function sendRecording(file) {
  page.liveTrouble = '';
  const size = Number(file.size) || 0;
  if (viewKindOfFile(file) !== 'video' || size < 1) {
    tellLiveTrouble('Choose a video: the recording of your screen');
    return;
  }
  if (size > VIEW_MEDIA_MAX_BYTES) {
    tellLiveTrouble(`That recording is ${formatBytes(size)}: one to see once can be up to ${formatBytes(VIEW_MEDIA_MAX_BYTES)}, so send it as a file, under Send`);
    return;
  }
  const targets = sendTargets();
  const gate = getPageSendGate(RECORDING_GATE);
  if (recordingSending || !gate.enabled || !targets.length || targets.some((l) => !l.transport)) {
    if (!recordingSending) tellLiveTrouble(gate.reason || 'Not ready to send');
    return;
  }
  recordingSending = true;
  renderRecordingButton();
  try {
    const kind = await showKind(file).catch(() => '');
    if (kind !== 'video') {
      tellLiveTrouble('That recording cannot be shown once as it is: send it as a file, under Send');
      return;
    }
    const entries = buildOutboundEntriesFromInput([file], { preferRelativePath: false });
    const check = startDetailsCheck(entries);
    await check.done;
    // The look takes a moment: it goes only to devices still there and ready.
    const ready = getPageSendGate(RECORDING_GATE);
    const now = sendTargets().filter((l) => l.transport);
    if (!ready.enabled || !now.length) {
      tellLiveTrouble(ready.reason || 'Not ready to send');
      return;
    }
    page.sentAt = performance.now();
    sendSeenOnce(entriesToSend(entries, check, 'files').map((entry) => ({ ...entry, show: kind })), now, sendWeight());
  } finally {
    recordingSending = false;
    renderRecordingButton();
  }
}

function screenWhyNot() {
  const open = sendTargets().filter((l) => l.transportOpen);
  if (open.length && open.every((l) => l.transport && l.transport.relay && !carriesLive(l))) return RELAY_LIVE_WHY;
  if (open.length && open.every((l) => !peerSupportsFeature(l.peerCapabilities, FEATURE_SCREEN))) return 'The other device runs an older Atonashi: reload it there to watch a screen';
  if (open.length && open.every((l) => screenLinks.has(l))) return 'The other device is showing you its screen';
  return 'Once the two devices are connected and checked';
}

// The one transceiver a connection uses for a screen's picture, or its sound, whichever way it
// goes: never one that carries a call, nor one left by a request that was taken back,
// which the other device knows nothing of. Of several, both devices take the first in
// their description.
export function screenTransceiver(pc, kind) {
  const calls = callTransceivers(pc);
  const { sdp } = pc.remoteDescription;
  const place = (t) => sdp.indexOf(`\na=mid:${t.mid}\r`);
  return pc.getTransceivers().filter((t) => !t.stopped && t.mid !== null && !calls.has(t) && t.receiver.track.kind === kind)
    .sort((a, b) => place(a) - place(b))[0] || null;
}

export function screenRow(l, direction, title) {
  const row = addTransferRow({ direction, title, device: l, ours: true });
  row.setProgress(-1);
  return row;
}

// The browser's screen picker is open: a second press waits for it.
let screenPicking = false;

/* ---------- Showing it, and watching it ---------- */

// What the person picks, with its sound where the browser can take it (Chrome and Edge). This
// page's own sound, such as the voice of the other person, would go back to them: a browser that
// cannot leave it out is not asked for the sound of the whole computer.
async function takeScreen() {
  const { mediaDevices } = navigator;
  const picture = {
    video: { frameRate: { ideal: 30, max: 30 } },
    // Not this tab: it would show itself showing itself.
    selfBrowserSurface: 'exclude',
    surfaceSwitching: 'include',
  };
  try {
    return await mediaDevices.getDisplayMedia({
      ...picture,
      audio: { restrictOwnAudio: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: mediaDevices.getSupportedConstraints().restrictOwnAudio ? 'include' : 'exclude',
      windowAudio: 'window',
    });
  } catch (err) {
    // Refused by the person, or not known to the browser, which is then asked for the picture alone.
    if (!['TypeError', 'NotSupportedError', 'OverconstrainedError'].includes(err.name)) throw err;
    return mediaDevices.getDisplayMedia({ ...picture, audio: false });
  }
}

async function startScreen() {
  if (screenStream) {
    stopScreen();
    return;
  }
  if (screenPicking || !screenTargets().length) return;
  screenPicking = true;
  page.liveTrouble = '';
  let stream = null;
  try {
    // Asked at once, while the press still counts as the person's own.
    stream = await (IS_E2E && typeof window.__e2eScreen === 'function' ? window.__e2eScreen() : takeScreen());
  } catch {
    tellLiveTrouble('The screen was not shared');
    return;
  } finally {
    screenPicking = false;
  }
  const track = stream && stream.getVideoTracks()[0];
  // Nothing to show, or nobody left to show it to while the picker was open.
  const targets = screenTargets();
  if (!track || !targets.length) {
    for (const t of stream ? stream.getTracks() : []) t.stop();
    renderScreenButton();
    return;
  }
  // Text and lines stay sharp, at the cost of frames when the connection is slow.
  try { track.contentHint = 'detail'; } catch {}
  const [sound] = stream.getAudioTracks();
  try { if (sound) sound.contentHint = 'music'; } catch {}
  // The browser's own "Stop sharing" ends it as well.
  track.addEventListener('ended', () => { if (screenStream === stream) stopScreen(); });
  screenStream = stream;
  for (const l of targets) {
    const row = screenRow(l, 'out', 'Your screen');
    row.setStatus('Asked to watch');
    row.setOutcome('Nothing is sent until they press Watch.');
    screenLinks.set(l, { transport: l.transport, role: 'asked', row, picture: null, sound: null });
    sendLiveMessage(l, sound ? { t: 'ask', sound: true } : { t: 'ask' });
  }
  addActivity('transfer', 'Showing this screen');
  if (E2E_STATE) E2E_STATE.screenShowing = true;
  renderScreenButton();
}

// Stops showing the screen to every device, and the browser stops taking it.
export function stopScreen() {
  const stream = screenStream;
  screenStream = null;
  for (const [l, st] of screenLinks) {
    if (st.role !== 'asked' && st.role !== 'showing') continue;
    sendLiveMessage(l, { t: 'end' });
    endShowing(l, st, 'Stopped. Nothing of it was kept.');
  }
  if (stream) {
    for (const t of stream.getTracks()) t.stop();
    addActivity('transfer', 'Stopped showing this screen');
  }
  if (E2E_STATE) E2E_STATE.screenShowing = false;
  renderScreenButton();
}

export function endShowing(l, st, outcome) {
  letGo(st.picture);
  letGo(st.sound);
  st.row.setStatus('Ended');
  st.row.setOutcome(outcome, { ok: true });
  st.row.setActions([]);
  screenLinks.delete(l);
  // Nobody is left to show it to: the browser stops taking the screen.
  if (screenStream && ![...screenLinks.values()].some((o) => o.role === 'asked' || o.role === 'showing')) stopScreen();
}

// The other device pressed Watch: its description asks for the picture, and for the sound if this
// device said there is one.
const SCREEN_SOUND_BITS = 128e3;

export async function answerWatch(l, st, sdp) {
  const { pc, relay } = l.transport;
  const [track] = screenStream ? screenStream.getVideoTracks() : [];
  const [sound] = screenStream ? screenStream.getAudioTracks() : [];
  if (!track || !(pc || relay)) {
    sendLiveMessage(l, { t: 'end' });
    endShowing(l, st, 'Your screen could not be shown to this device.');
    return;
  }
  if (relay) {
    sendLiveMessage(l, { t: 'answer' });
    const media = relayMedia(l.transport);
    st.picture = media.line('screen-picture');
    st.picture.sender.replaceTrack(track);
    if (sound) {
      st.sound = media.line('screen-sound');
      st.sound.sender.replaceTrack(sound).catch(() => {});
    }
    screenWatched(st);
    return;
  }
  holdLiveMessages(l);
  let applied = false;
  let answered = false;
  try {
    // Both devices asked for a description at once: this one may have to wait for it.
    if (!(await makeRoomForOffer(l, pc))) {
      if (pc.signalingState !== 'have-local-offer') throw new Error('Not now');
      return;
    }
    await pc.setRemoteDescription({ type: 'offer', sdp: overTheLink(sdp) });
    applied = true;
    const picture = screenTransceiver(pc, 'video');
    if (!picture) throw new Error('No picture was asked for');
    const heard = sound ? screenTransceiver(pc, 'audio') : null;
    const showing = screenLinks.get(l) === st;
    for (const [line, given] of [[picture, track], [heard, sound]]) {
      if (!line) continue;
      line.direction = 'sendonly';
      // Of one stream: the other browser then keeps picture and sound in step.
      if (showing && line.sender.setStreams) line.sender.setStreams(screenStream);
      await line.sender.replaceTrack(showing ? given : null);
    }
    const answer = await describe(pc, 'answer');
    // Answered even when the screen stopped meanwhile: the other device's request is settled.
    answered = true;
    sendLiveFrame(l, { t: 'answer', sdp: answer });
    if (screenLinks.get(l) !== st) {
      letGo(picture);
      letGo(heard);
      return;
    }
    st.picture = picture;
    st.sound = heard;
    if (heard) giveBits(heard.sender, SCREEN_SOUND_BITS);
    screenWatched(st);
  } catch {
    if (!answered) {
      if (applied && pc.signalingState === 'have-remote-offer') await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      sendLiveMessage(l, { t: 'end' });
    }
    if (screenLinks.get(l) === st) endShowing(l, st, 'Your screen could not be shown to this device.');
  } finally {
    releaseLiveMessages(l);
  }
}

function screenWatched(st) {
  st.role = 'showing';
  st.row.setStatus('Watching');
  st.row.setOutcome(st.sound
    ? 'They see your screen now, live, and hear its sound. Nothing of it is recorded.'
    : 'They see your screen now, live. Nothing of it is recorded.', { ok: true });
  addActivity('transfer', 'The other device is watching this screen');
}

/* The other side: a device asked to watch. */

export function inviteToWatch(l, hasSound) {
  const st = { transport: l.transport, role: 'invited', row: screenRow(l, 'in', 'A screen to watch'), hasSound, picture: null, sound: null };
  screenLinks.set(l, st);
  st.row.setStatus('Waiting for you');
  st.row.setOutcome(hasSound
    ? 'The other device wants to show you its screen, live, with its sound. Nothing is sent until you press Watch, and nothing of it is kept.'
    : 'The other device wants to show you its screen, live. Nothing is sent until you press Watch, and nothing of it is kept.');
  st.row.setActions([
    { label: 'Watch', title: 'Watch the other device’s screen', primary: true, onClick: () => { watchScreen(l); } },
    { label: 'No thanks', title: 'Do not watch', onClick: () => { declineScreen(l); } },
  ]);
  st.row.setAwaited('A screen to watch', { answer: true });
  tellArrival('screen');
  if (E2E_STATE) E2E_STATE.screenInvited = (E2E_STATE.screenInvited || 0) + 1;
  renderScreenButton();
}

async function watchScreen(l) {
  const st = screenLinks.get(l);
  if (!st || st.role !== 'invited' || l.transport !== st.transport || !carriesLive(l)) return;
  const { pc, relay } = st.transport;
  if (!relay && pc.signalingState !== 'stable') {
    st.row.setOutcome('The connection is busy for a moment. Press Watch again.', { warn: true });
    return;
  }
  // One screen at a time.
  for (const [other, o] of screenLinks) if (other !== l && o.role === 'watching') stopWatching(other);
  st.row.setActions([]);
  try {
    if (relay) {
      const media = relayMedia(st.transport);
      st.picture = media.line('screen-picture');
      if (st.hasSound) st.sound = media.line('screen-sound');
      st.role = 'watching';
      openScreenView(l, st);
      sendLiveMessage(l, { t: 'watch' });
    } else {
      st.picture = toReceive(pc, 'video');
      if (st.hasSound) st.sound = toReceive(pc, 'audio');
      restSpareLines(pc);
      const sdp = await describe(pc, 'offer');
      if (screenLinks.get(l) !== st) {
        takeBackOffer(st.transport);
        return;
      }
      st.role = 'watching';
      st.answered = false;
      askSent(l, 'watch');
      sendLiveMessage(l, { t: 'watch', sdp });
      openScreenView(l, st);
      askUntilDrawn(l, screenVideoEl, st.picture.receiver, () => screenLinks.get(l) === st);
    }
    st.row.setStatus('Watching');
    st.row.setOutcome('Live, and never recorded.', { ok: true });
  } catch {
    takeBackOffer(st.transport);
    sendLiveMessage(l, { t: 'no' });
    endWatching(l, st, 'The screen could not be shown here.', { warn: true });
  }
}

// What was watched here, or offered, is over.
export function endWatching(l, st, outcome, options = { ok: true }) {
  closeScreenView(l);
  letGo(st.picture);
  letGo(st.sound);
  st.row.setActions([]);
  st.row.setStatus('Ended');
  st.row.setOutcome(outcome, options);
  screenLinks.delete(l);
  renderScreenButton();
}

function declineScreen(l) {
  const st = screenLinks.get(l);
  if (!st || st.role !== 'invited') return;
  sendLiveMessage(l, { t: 'no' });
  st.row.setActions([]);
  st.row.setStatus('Declined');
  st.row.setOutcome('Not watched. Nothing was sent.');
  screenLinks.delete(l);
  renderScreenButton();
}

export function stopWatching(l, outcome) {
  const st = screenLinks.get(l);
  if (!st) return;
  if (st.role === 'watching' || st.role === 'invited') sendLiveMessage(l, { t: 'no' });
  // A request still unanswered waits for its answer (askSettled).
  endWatching(l, st, outcome || 'You stopped watching. Nothing of it was kept.');
}

function openScreenView(l, { picture, sound }) {
  if (!screenViewEl || !screenVideoEl) return;
  page.screenViewLink = l;
  const { track, canvas } = picture.receiver;
  if (canvas) {
    canvas.className = screenVideoEl.className;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'The other device’s screen');
    picture.receiver.onpicture = screenPictureCame;
    screenVideoEl.after(canvas);
  } else {
    screenVideoEl.srcObject = new MediaStream([track]);
  }
  screenVideoEl.hidden = !!canvas;
  screenViewEl.classList.remove('has-picture');
  if (screenViewStateEl) screenViewStateEl.textContent = 'Waiting for the picture…';
  screenViewEl.hidden = false;
  if (!canvas) screenVideoEl.play().catch(() => {});
  if (sound) {
    screenAudioEl.srcObject = new MediaStream([sound.receiver.track]);
    playScreenSound();
  }
  renderScreenSound();
  renderScreenPoint();
  syncCallRoom();
  if (screenStopWatchingBtn) screenStopWatchingBtn.focus();
}

// The first picture of a screen is there, or one of another size.
function screenPictureCame(width, height) {
  screenViewEl.classList.add('has-picture');
  renderScreenPoint();
  if (screenViewStateEl) screenViewStateEl.textContent = '';
  if (E2E_STATE) E2E_STATE.screenPicture = { width, height };
}

// A browser that starts no sound without a press of its own leaves it off, for the button.
function playScreenSound() {
  screenAudioEl.muted = false;
  screenAudioEl.play().catch(() => {
    screenAudioEl.muted = true;
    renderScreenSound();
  });
}

function renderScreenSound() {
  if (!screenSoundBtn) return;
  screenSoundBtn.hidden = !screenAudioEl.srcObject;
  wordsFor(screenSoundBtn, screenAudioEl.muted, 'Sound on', 'Sound off');
}

function closeScreenView(l) {
  if (!screenViewEl || page.screenViewLink !== l) return;
  page.screenViewLink = null;
  if (document.fullscreenElement === screenViewEl) document.exitFullscreen().catch(() => {});
  screenVideoEl.srcObject = null;
  screenAudioEl.srcObject = null;
  renderScreenSound();
  screenViewEl.hidden = true;
  syncCallRoom();
  if (screenViewStateEl) screenViewStateEl.textContent = '';
}

// A connection ended or was replaced: whatever screen it carried goes with it.
export function screenLinkGone(l) {
  const st = screenLinks.get(l);
  if (!st) return;
  if (st.role === 'asked' || st.role === 'showing') {
    endShowing(l, st, 'The connection to this device ended.');
    return;
  }
  if (liveAsks.has(l) && liveAsks.get(l).transport === st.transport) forgetAsk(l);
  takeBackOffer(st.transport);
  endWatching(l, st, 'The connection ended. Nothing of it was kept.', {});
}

export function startScreens() {
  if (screenBtn && canShowScreen) screenBtn.onclick = startScreen;
  // Tests read how much of a screen has left this device, on every connection it has.
  if (E2E_STATE) {
    E2E_STATE.screenBytesSent = async () => {
      let bytes = 0;
      for (const { transport } of page.links) {
        const media = transport && relayMedias.get(transport.channel);
        if (media) for (const { name, out } of media.counts) if (name === 'screen-picture') bytes += out;
        if (!transport || !transport.pc) continue;
        (await transport.pc.getStats()).forEach((stat) => { if (stat.type === 'outbound-rtp' && stat.kind === 'video') bytes += stat.bytesSent || 0; });
      }
      return bytes;
    };
  }
  if (screenSoundBtn) {
    screenSoundBtn.onclick = () => {
      if (screenAudioEl.muted) playScreenSound();
      else screenAudioEl.muted = true;
      renderScreenSound();
    };
  }
  if (screenStopWatchingBtn) screenStopWatchingBtn.onclick = () => { if (page.screenViewLink) stopWatching(page.screenViewLink); };
  if (screenFullBtn) {
    screenFullBtn.hidden = typeof screenViewEl?.requestFullscreen !== 'function';
    screenFullBtn.onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else screenViewEl.requestFullscreen().catch(() => {});
    };
  }
  if (screenVideoEl) {
    // The picture is there once its first frame is.
    screenVideoEl.addEventListener('loadeddata', () => screenPictureCame(screenVideoEl.videoWidth, screenVideoEl.videoHeight));
    screenVideoEl.addEventListener('contextmenu', (event) => event.preventDefault());
  }
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !page.screenViewLink || document.fullscreenElement || page.boardView?.visible) return;
    // This Esc was for the screen, not for a quick exit.
    event.preventDefault();
    stopWatching(page.screenViewLink);
  });
  if (recordingBtn && recordingInput && !canShowScreen) {
    recordingBtn.onclick = () => {
      try { recordingInput.click(); } catch {}
    };
    recordingInput.onchange = () => {
      const file = recordingInput.files && recordingInput.files[0];
      recordingInput.value = '';
      if (file) sendRecording(file);
    };
  }
}
