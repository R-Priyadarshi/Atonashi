/**
 * A call whose connection breaks, and why a call ended.
 */

import { Sha256 } from '../sha256.js';
import { IS_E2E } from './address.js';
import { page } from './state.js';
import { callOverEl } from './elements.js';
import { _enc, base64Url } from './format.js';
import { syncTransferWakeLock } from './progress.js';
import { deviceLabel } from './devices.js';
import { sendLiveMessage, givesWay, forgetAsk } from './live-line.js';
import {
  CALL_HELD_MS, legOf, callIsLive, canCall, callClock, newLeg, armLegTimer, soundForCall, ringOut,
  answerNow, legFailed, devicesBy, shareOut, endLeg, closeLeg, endRow, finishCall, turnTracks,
  syncCallRoom,
} from './call.js';
import { renderCall, syncCallKeys } from './call-view.js';
import { RING_AGAIN_MS, timeNow, waitForRoom, roomLeft } from './watch-room.js';

const callOverTitleEl = document.getElementById('call-over-title');
const callOverSaysEl = document.getElementById('call-over-says');

/* ---------- A call goes on ----------
 *
 * When the connection of somebody in a call breaks, their place is held for a minute at most. With
 * nobody else in the call, this device's microphone and camera give nothing meanwhile. Once a new
 * connection has passed every check, each of the two says over it that it is back, until the one that
 * gives way answers by itself.
 *
 * Nobody is asked, so each of the two has to be sure who is there. It proves that it is the page that was in
 * the call: with a secret of that call, which went from one to the other over the connection that broke, and
 * the certificates of the new one. Another page in that place has no such secret, and whoever sits in between
 * cannot pass a proof on.
 */

const brokeAfter = (ms) => `The connection ended after ${callClock(ms)} of the call. Nothing of it was kept.`;

function callHeldMs() {
  const t = IS_E2E ? window.__e2eHeldMs : null;
  return Number.isFinite(t) && t > 0 ? t : CALL_HELD_MS;
}

// The proof this device gives, or the one that is right for the other.
export function proofOf({ secret, transport }, theirs = false) {
  const { local, remote } = transport.certificates() || {};
  const said = ['atonashi-call-goes-on-v1', secret, ...(theirs ? [remote, local] : [local, remote])];
  return base64Url(new Sha256().update(_enc.encode(said.join('\n'))).digest());
}

function holdPlace(leg) {
  const { link: l, transport, token, secret, row, startedAt } = leg;
  // One that broke again before the call went on has the rest of its time.
  const held = leg.again || { token, secret, row, startedAt, lasted: Date.now() - startedAt, until: Date.now() + callHeldMs() };
  closeLeg(leg, 'The connection broke. It goes on by itself once it is back.');
  row.setStatus('Reconnecting…');
  held.transport = transport;
  held.timer = setTimeout(() => { if (page.call && page.call.lost.get(l) === held) giveUpPlace(l); }, held.until - Date.now());
  page.call.lost.set(l, held);
  page.call.legs = page.call.legs.filter((other) => other !== leg);
  if (!callIsLive()) {
    page.call.openSince = 0;
    // A button that was held down is pressed anew.
    if (page.call.way === 'push') page.call.muted = true;
  }
  turnTracks();
  shareOut();
  syncTransferWakeLock();
  syncCallKeys();
  renderCall();
}

// It did not come back in time, or never will, or another page came in its place.
function giveUpPlace(l) {
  const held = page.call.lost.get(l);
  if (!held) return;
  const { inRoom, several } = page.call;
  page.call.lost.delete(l);
  clearTimeout(held.timer);
  const outcome = held.row && brokeAfter(held.lasted);
  if (outcome) endRow(held.row, outcome);
  if (page.call.legs.length || page.call.lost.size) {
    syncTransferWakeLock();
    renderCall();
    return;
  }
  finishCall();
  if (inRoom) roomLeft();
  else tellCallOver({ link: l, role: 'live' }, several, outcome);
}

// The connections that broke during the call and are back.
export function ringAgain() {
  if (!page.call) return;
  for (const [l, held] of [...page.call.lost]) {
    if (!page.call || page.call.lost.get(l) !== held || l.transport === held.transport || !canCall(l, page.call.way)) continue;
    if (held.secret && l.peerSessionToken !== held.token) {
      giveUpPlace(l);
      continue;
    }
    page.call.lost.delete(l);
    clearTimeout(held.timer);
    const leg = newLeg(l, 'calling', held);
    if (held.secret) sayBack(leg);
    else ringOut(leg, true);
  }
}

// Said again and again: the other device may not have checked the new connection yet.
function sayBack(leg) {
  const { link: l, again } = leg;
  try {
    page.call.sound ||= soundForCall(leg.transport.relay || page.call.legs.length > 1);
  } catch {
    legFailed(leg);
    return;
  }
  const proof = proofOf(leg);
  leg.told = devicesBy(page.call.legs.filter((other) => other !== leg));
  const say = () => sendLiveMessage(l, { t: 'again', proof, ...(leg.told && { others: leg.told }) });
  say();
  leg.telling = setInterval(say, RING_AGAIN_MS);
  armLegTimer(leg, again.until - Date.now(), () => {
    sendLiveMessage(l, { t: 'hangup' });
    endLeg(leg, brokeAfter(again.lasted));
  });
}

// The other device says that it is back. The one that gives way answers, without asking the person, who
// never left. One that hung up meanwhile says so now, and one that calls anew rings once more.
export async function goOnWith(l, leg, proof, others) {
  if (!leg) sendLiveMessage(l, { t: 'hangup' });
  else if (leg.role === 'calling' && !leg.secret) ringOut(leg);
  else if (leg.role === 'calling' && proof === proofOf(leg, true)) {
    leg.others = others;
    if (!givesWay(l)) return;
    // How many hear it, it is told once more: before it had checked the connection, it took in nothing.
    leg.told = 0;
    await answerNow(leg);
  }
}

// A connection ended or was replaced. A call goes on by itself once it is back, where both devices know
// how to, and a room that is watched does. Without a server nothing brings the two together but codes that
// they swap anew, for which each of them needs its camera: there the call is over.
// `forGood`: the device itself is gone, and nothing with it goes on again.
export function callLinkGone(l, forGood = false) {
  forgetAsk(l);
  if (forGood && page.roomWatched === l) waitForRoom(null);
  if (!page.call) return;
  page.call.wanting.delete(l);
  const leg = legOf(l);
  if (!leg) {
    if (forGood) giveUpPlace(l);
    return;
  }
  if (!forGood && (leg.role === 'live' || leg.again)) {
    if (page.call.inRoom) page.call.lost.set(l, { transport: leg.transport });
    else if (page.call.way === 'room') waitForRoom(l);
    else if (leg.secret && !page.offline) {
      holdPlace(leg);
      return;
    }
  }
  let outcome = 'The connection to this device ended. Nothing was sent.';
  if (page.roomWatched === l) outcome = 'The connection broke. It goes on by itself once it is back.';
  else if (leg.startedAt) outcome = brokeAfter(leg.again ? leg.again.lasted : Date.now() - leg.startedAt);
  endLeg(leg, outcome);
}

/* ---------- The last word of a call ----------
 *
 * A call that ends, and not by this person's doing, says why in its place: that is where they look, and its
 * line in the list may be far down the page. It goes once it has been in sight for a while. One that was
 * missed stays until it is put away, as there may have been nobody to see it.
 */

const CALL_OVER_MS = 8 * 1000;
let callOverTimer = null;
let callOverStays = false;

export function tellCallOver({ link: l, role }, several, outcome) {
  const name = l.deviceName ? deviceLabel(l) : '';
  if (role === 'ringing') sayCallOver(`Missed call from ${name || 'the other device'}`, `It rang until ${timeNow()}. Nothing was sent.`, true);
  else sayCallOver(several ? 'The call has ended' : name || 'The other device', outcome);
}

export function sayCallOver(title, says, stays = false) {
  callOverTitleEl.textContent = title;
  callOverSaysEl.textContent = says;
  callOverEl.hidden = false;
  callOverStays = stays;
  page.toldOver = null;
  waitCallOver();
  syncCallRoom();
}

function waitCallOver() {
  clearTimeout(callOverTimer);
  if (!callOverEl.hidden && !callOverStays && !document.hidden) callOverTimer = setTimeout(hideCallOver, CALL_OVER_MS);
}

export function hideCallOver() {
  if (callOverEl.hidden) return;
  clearTimeout(callOverTimer);
  page.toldOver = null;
  callOverEl.hidden = true;
  callOverTitleEl.textContent = '';
  callOverSaysEl.textContent = '';
  syncCallRoom();
}

export function startCallBreak() {
  document.getElementById('call-over-close').onclick = hideCallOver;
  document.addEventListener('visibilitychange', waitCallOver);
}
