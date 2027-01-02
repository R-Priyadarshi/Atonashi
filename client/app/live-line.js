/**
 * Calls and screens, whichever way they go
 *
 * Over a direct connection sound and pictures are the browser's work, and this page gives it a
 * transceiver for each. Through Atonashi's relay they are this page's: sealed messages, whose lines
 * (live-relay.js) have a `sender` and a `receiver` as a transceiver has, so that both are used
 * alike. Three things differ there: the two devices have no description to agree on, a picture
 * comes on a canvas of its own, and a line is given back when it is no longer used.
 */

import { agreed, inStereo } from '../transport.js';
import { peerSupportsFeature, FEATURE_LIVE_RELAY, FEATURE_WAYS } from '../capabilities.js';
import { RelayMedia, canCarryLive } from '../live-relay.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { _dec, _enc } from './format.js';
import { takeCircle } from './everyone.js';
import {
  screenLinks, SCREEN_MESSAGES, screenTransceiver, endShowing, answerWatch, inviteToWatch,
  endWatching, stopWatching, screenLinkGone,
} from './screen.js';
import { CALL_MESSAGES, callTransceivers, legOf, sendPickup, handleCallMessage } from './call.js';
import {
  META_FLAG_LIVE, LIVE_FRAME_MAX_BYTES, LIVE_FRAME_ONCE_MAX_BYTES, encodeMetaFrame,
  makeHandshakeTransferId,
} from '../link/frames.js';
import { getSendGateState } from '../link/ready.js';

export const relayMedias = new WeakMap(); // RelayChannel → RelayMedia
export const RELAY_LIVE_WHY = 'Through Atonashi’s relay this needs an up-to-date browser and Atonashi on both devices';

export function relayMedia(transport) {
  const { channel } = transport;
  if (!relayMedias.has(channel)) relayMedias.set(channel, new RelayMedia(channel));
  return relayMedias.get(channel);
}

// What a file on this connection keeps to beside a call or a screen.
export const relayPace = (transport) => relayMedias.get(transport.channel)?.pace;

// Whether the connection to this device can carry a call or a screen.
export function carriesLive(l) {
  const { transport } = l;
  if (!transport) return false;
  return transport.relay ? canCarryLive && peerSupportsFeature(l.peerCapabilities, FEATURE_LIVE_RELAY) : !!transport.pc;
}

// Nothing more goes on this line, a transceiver or one of the relay's.
export function letGo(line) {
  if (!line) return;
  if (line.release) line.release();
  else line.sender.replaceTrack(null).catch(() => {});
}

export function sendLiveMessage(l, message) {
  // While this device answers a request of that device's, what else it says goes after the
  // answer (holdLiveMessages).
  const held = liveHeld.get(l);
  if (held) {
    held.push(message);
    return true;
  }
  return sendLiveFrame(l, message);
}

export function sendLiveFrame(l, message) {
  if (!l.transport || !l.transportOpen) return false;
  const said = _enc.encode(JSON.stringify(message));
  if (said.byteLength > LIVE_FRAME_ONCE_MAX_BYTES && !peerSupportsFeature(l.peerCapabilities, FEATURE_WAYS)) return false;
  const frame = encodeMetaFrame(makeHandshakeTransferId(), META_FLAG_LIVE, said);
  if (!frame) return false;
  // Small and urgent: ahead of any file waiting to go.
  if (l.transport.sendAtOnce(frame)) return true;
  l.transport.send(frame).catch(() => {});
  return true;
}

// The same, to watch or hear a screen with: made when the connection has none.
export function toReceive(pc, kind) {
  const line = screenTransceiver(pc, kind) || spareLine(pc, kind);
  if (!line) return pc.addTransceiver(kind, { direction: 'recvonly' });
  line.direction = 'recvonly';
  return line;
}

/* A picture that arrives and is not drawn. A decoder can begin to draw at a whole
 * frame only, as the one GStreamer has for NVIDIA's chips does in WebKit's Linux build. It misses
 * that frame when the video is not ready in time, or when a picture went over this connection
 * before: a second screen, or the camera in a second call. So when frames come and none is drawn,
 * this device asks for a whole one ('redraw'), waiting twice as long before each next time, and
 * the other starts its encoder anew, which begins with one. A browser that draws the picture as
 * it comes never asks.
 */
const REDRAW_MS = 500;

export async function askUntilDrawn(l, video, receiver, wanted) {
  const decoded = async () => {
    let frames = 0;
    (await receiver.getStats()).forEach((stat) => { frames += stat.framesDecoded || 0; });
    return frames;
  };
  try {
    let before = await decoded();
    for (let wait = REDRAW_MS; ;) {
      await new Promise((resolve) => { setTimeout(resolve, wait); });
      if (!wanted() || video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return;
      const now = await decoded();
      if (now > before && sendLiveMessage(l, { t: 'redraw' })) {
        wait *= 2;
        if (E2E_STATE) E2E_STATE.redraws = (E2E_STATE.redraws || 0) + 1;
      }
      before = now;
    }
  } catch {}
}

// The other device asked: what this one shows it begins again with a whole frame.
function redrawFor(l) {
  const st = screenLinks.get(l);
  if (st && st.role === 'showing') restartEncoder(st.picture.sender);
  const leg = legOf(l);
  if (leg && leg.picture) restartEncoder(leg.video.sender);
}

const encodersRestarting = new WeakSet();
async function restartEncoder(sender) {
  // One at a time, and not again at once, however often it is asked.
  if (encodersRestarting.has(sender)) return;
  encodersRestarting.add(sender);
  try {
    for (const active of [false, true]) {
      const parameters = sender.getParameters();
      for (const encoding of parameters.encodings) encoding.active = active;
      await sender.setParameters(parameters);
    }
  } catch {}
  setTimeout(() => encodersRestarting.delete(sender), REDRAW_MS / 2);
}

// The descriptions sent over the connection carry no addresses: the picture goes the way
// the connection already does, and nothing new is learned about either network. Nor do they let
// anybody on the way tell what is said (evenSound in transport.js).
export function overTheLink(sdp) {
  return agreed(sdp.replace(/^a=(?:candidate|end-of-candidates)\b.*\r?\n/gm, ''));
}

// This device's own description of the connection, set, and as it goes to the other device. A
// browser that refuses the changed one sets its own.
export async function describe(pc, type) {
  const own = type === 'offer' ? await pc.createOffer() : await pc.createAnswer();
  const sdp = inStereo(own.sdp);
  try {
    await pc.setLocalDescription({ type, sdp });
  } catch (err) {
    if (sdp === own.sdp) throw err;
    await pc.setLocalDescription(own);
  }
  return overTheLink(sdp);
}

/* A screen and a call share the connection, and each asks for a new description of
 * it over the connection itself: 'watch' for a screen, 'pickup' for a call.
 *
 * Each request is answered once: with a description ('answer', 'connect'), or with a word that
 * it was not taken ('end', 'hangup'). The device that asked takes its request back only on
 * that word, and never on its own when it stops the screen or the call meanwhile: the other
 * device may be answering it at that very moment, and the two would then describe the
 * connection differently, which a later restart of the connection would trip over. While a
 * device answers, whatever else it says to that device waits for the answer to go first, so
 * that the order alone says whether the request was taken. A request left unanswered for long
 * is taken back all the same.
 *
 * Two requests can cross. The device that made the room (without a server, the one that showed
 * its code first) keeps its own and leaves the other's unanswered; the other device takes its
 * own back, answers, and asks again once the connection is stable. A restart of the connection
 * waits for a request under way (triggerIceRestart), and one that arrives through the rooms is
 * treated as the other device's. */
const LIVE_ASK_MS = 15 * 1000;
// Per connection: this device's request not yet answered ({ transport, kind, timer }), and the
// messages held back while this device answers one of the other's.
export const liveAsks = new Map();
const liveHeld = new Map();

export function givesWay(l = page.link) {
  if (l.side) return !l.side.first;
  return page.offline ? !page.offline.first : !page.isInitiator;
}

// A request was just made: it waits for its answer (askSettled).
export function askSent(l, kind) {
  forgetAsk(l);
  const ask = { transport: l.transport, kind, timer: null };
  ask.timer = setTimeout(() => {
    if (liveAsks.get(l) !== ask) return;
    liveAsks.delete(l);
    takeBackOffer(ask.transport);
    const st = screenLinks.get(l);
    if (kind === 'watch' && st && st.transport === ask.transport && st.role === 'watching' && !st.answered) {
      stopWatching(l, 'The screen could not be shown here.');
    }
  }, LIVE_ASK_MS);
  liveAsks.set(l, ask);
}

// The other device answered this device's request of this kind, or said it was not taken:
// true when such a request was waiting for it on this connection.
export function askSettled(l, kind) {
  const ask = liveAsks.get(l);
  if (!ask) return false;
  forgetAsk(l);
  return ask.kind === kind && ask.transport === l.transport && !!l.transport.pc
    && l.transport.pc.signalingState === 'have-local-offer';
}

export function forgetAsk(l) {
  const ask = liveAsks.get(l);
  if (!ask) return;
  clearTimeout(ask.timer);
  liveAsks.delete(l);
}

// This device answers a request of the other's: until releaseLiveMessages, whatever else it
// says to that device is held back.
export function holdLiveMessages(l) {
  liveHeld.set(l, []);
}

export function releaseLiveMessages(l) {
  const held = liveHeld.get(l) || [];
  liveHeld.delete(l);
  for (const message of held) sendLiveFrame(l, message);
}

// An offer from the other device: true when it can be answered now. With one of this device's
// own under way, the device that gives way takes its own back first; the other keeps its own,
// and the other device's offer goes unanswered, to be taken back when it sees this one's.
export async function makeRoomForOffer(l, pc) {
  if (pc.signalingState === 'have-local-offer' && givesWay(l)) {
    await pc.setLocalDescription({ type: 'rollback' });
    liveOfferTakenBack(l);
  }
  return pc.signalingState === 'stable';
}

// This device's own request was taken back for the other device's: whatever made it asks again
// once the connection is stable (sendWaitingOffer).
export function liveOfferTakenBack(l) {
  const ask = liveAsks.get(l);
  forgetAsk(l);
  if (!ask) return;
  const st = screenLinks.get(l);
  if (ask.kind === 'watch' && st && st.role === 'watching' && !st.answered) st.needsOffer = true;
  const leg = legOf(l);
  if (ask.kind === 'pickup' && leg && leg.role === 'answering') leg.offered = false;
}

// The connection is stable again: a request that waited for that goes now, one at a time.
export async function sendWaitingOffer(l) {
  const pc = l.transport && l.transport.pc;
  if (!pc || pc.signalingState !== 'stable') return;
  const st = screenLinks.get(l);
  if (st && st.role === 'watching' && st.needsOffer && st.transport === l.transport) {
    st.needsOffer = false;
    try {
      restSpareLines(pc);
      const sdp = await describe(pc, 'offer');
      if (screenLinks.get(l) !== st) {
        takeBackOffer(st.transport);
        return;
      }
      askSent(l, 'watch');
      sendLiveMessage(l, { t: 'watch', sdp });
    } catch {
      takeBackOffer(st.transport);
      stopWatching(l, 'The screen could not be shown here.');
    }
    return;
  }
  const leg = legOf(l);
  if (leg) await sendPickup(leg);
}

// This device's own request that will not be answered is taken back, so the connection can
// be described again (a restart, a later Watch or call).
// `transport`: the connection the request was made on, which may since have been replaced.
export function takeBackOffer(transport) {
  const pc = transport && transport.pc;
  if (pc && pc.signalingState === 'have-local-offer') pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
}

// What a request of this device's that was taken back left behind: the two never agreed on it, and no
// screen or call under way wants it. The next request uses it again. Stopping it will not do:
// Chrome and Safari then take what is asked for next for it, and that never comes to anything.
function spareLines(pc) {
  const wanted = new Set([...(page.call ? page.call.legs : []), ...screenLinks.values()].flatMap((one) => [one.audio, one.video, one.picture, one.sound]));
  return pc.getTransceivers().filter((t) => !t.stopped && t.mid === null && !wanted.has(t));
}

export function spareLine(pc, kind) {
  const line = spareLines(pc).find((t) => t.receiver.track.kind === kind);
  callTransceivers(pc).delete(line);
  return line;
}

// Before this device asks: what is still left of it goes along, and is there for a screen later.
export function restSpareLines(pc) {
  for (const line of spareLines(pc)) {
    line.direction = 'inactive';
    callTransceivers(pc).delete(line);
  }
}

export async function giveBits(sender, bits) {
  try {
    const parameters = sender.getParameters();
    for (const encoding of parameters.encodings) encoding.maxBitrate = bits;
    await sender.setParameters(parameters);
  } catch {}
}

// A screen frame from the other device. Only over a connection that is checked, as files are.
export async function handleLiveFrame(l, payload) {
  let message = null;
  try { message = JSON.parse(_dec.decode(payload)); } catch {}
  if (message && (message.t === 'circle' || message.t === 'pass')) {
    takeCircle(l, message);
    return;
  }
  if (!message || !(SCREEN_MESSAGES.has(message.t) || CALL_MESSAGES.has(message.t))) return;
  if (message.sdp !== undefined && (typeof message.sdp !== 'string' || !message.sdp.startsWith('v=0') || message.sdp.length > LIVE_FRAME_MAX_BYTES)) return;
  if (!carriesLive(l) || !getSendGateState(l, { ignoreFiles: true }).enabled) return;
  if (CALL_MESSAGES.has(message.t)) {
    await handleCallMessage(l, message);
    return;
  }
  const st = screenLinks.get(l);
  // What belonged to a connection that has since been replaced is gone with it.
  if (st && st.transport !== l.transport) screenLinkGone(l);
  const now = screenLinks.get(l);
  const { relay } = l.transport;

  if (message.t === 'ask') {
    if (now && (now.role === 'asked' || now.role === 'showing')) sendLiveMessage(l, { t: 'busy' });
    else if (!now) inviteToWatch(l, message.sound === true);
  } else if (message.t === 'watch') {
    // Every request is answered: here, by a word that it was not taken.
    if (now && now.role === 'asked' && (message.sdp || relay)) await answerWatch(l, now, message.sdp);
    else sendLiveMessage(l, { t: 'end' });
  } else if (message.t === 'answer') {
    // Applied even when this device stopped watching meanwhile, so both describe the
    // connection alike.
    if (!message.sdp || !askSettled(l, 'watch')) return;
    try {
      await l.transport.pc.setRemoteDescription({ type: 'answer', sdp: overTheLink(message.sdp) });
      if (screenLinks.get(l) === now && now && now.role === 'watching') now.answered = true;
    } catch {
      takeBackOffer(l.transport);
      if (screenLinks.get(l) === now && now) stopWatching(l, 'The screen could not be shown here.');
    }
  } else if (message.t === 'no') {
    if (now && (now.role === 'asked' || now.role === 'showing')) {
      endShowing(l, now, now.role === 'showing' ? 'They stopped watching.' : 'They chose not to watch. Nothing was sent.');
    }
  } else if (message.t === 'end') {
    // A request of this device's that was waiting was not taken.
    if (askSettled(l, 'watch')) takeBackOffer(l.transport);
    if (now && (now.role === 'invited' || now.role === 'watching')) {
      endWatching(l, now, 'The other device stopped showing its screen. Nothing of it was kept.');
    }
  } else if (message.t === 'busy') {
    if (now && now.role === 'asked') endShowing(l, now, 'The other device was showing you its screen at the same moment. Ask again once it stops.');
  } else if (message.t === 'redraw') redrawFor(l);
}
