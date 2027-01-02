/**
 * Short messages of the page to the other one over the connection: a pause, a goodbye, what it can
 * do.
 */

import { page } from '../app/state.js';
import { _dec, _enc } from '../app/format.js';
import { addActivity } from '../app/activity.js';
import { scheduleOverallRender } from '../app/progress.js';
import { renderPeerState } from '../app/dashboard.js';
import { deviceLabel } from '../app/devices.js';
import { META_FLAG_APP, encodeMetaFrame, makeHandshakeTransferId } from './frames.js';
import { handleAppSignal } from './connecting.js';

// What the server would carry between the two devices (abilities, readiness, a goodbye)
// goes over the connection instead.
export function sendAppFrame(link, app, { atOnce = false } = {}) {
  if (!link.transport || !link.transportOpen) return false;
  const frame = encodeMetaFrame(makeHandshakeTransferId(), META_FLAG_APP, _enc.encode(JSON.stringify(app)));
  if (!frame) return false;
  if (atOnce) return link.transport.sendAtOnce(frame);
  link.transport.send(frame).catch(() => {});
  return true;
}

export function handleInboundAppFrame(link, payload) {
  let app = null;
  try { app = JSON.parse(_dec.decode(payload)); } catch {}
  if (!app) return;
  // Only ever over the connection, so the server never learns of a pause.
  if (app.type === 'pause') handlePeerPause(link, app.payload);
  // Only a connection made without the server, or between two guests, has nothing else to carry
  // these.
  else if ((page.offline || link.side) && (app.type === 'capabilities' || app.type === 'ready')) handleAppSignal(link, app);
}

// Why this connection's transfers are held: "Paused" on this device, "Paused by …" on the
// other one. Empty when they may move.
export function holdText(link) {
  if (page.transfersPaused) return 'Paused';
  return link.peerPaused ? `Paused by ${deviceLabel(link, 'the other device')}` : '';
}

function refreshHolds(link) {
  if (!holdText(link)) link.holdEndedAt = performance.now();
  for (const show of link.holdWatchers) show();
  for (const { showHold } of link.outboundTransfers.values()) if (showHold) showHold();
}

// This device paused or continued: tell the other one, and show it here.
export function applyPause(link) {
  sendAppFrame(link, { type: 'pause', payload: { on: page.transfersPaused } });
  refreshHolds(link);
}

function handlePeerPause(link, payload) {
  const paused = !!payload && payload.on === true;
  if (paused === link.peerPaused) return;
  link.peerPaused = paused;
  addActivity('transfer', `${deviceLabel(link)} ${paused ? 'paused' : 'continued'} its transfers`);
  refreshHolds(link);
  renderPeerState();
  scheduleOverallRender({ now: true });
}

// A goodbye given to the connection is on its way before the connection is closed under it.
export async function letGoodbyeLeave(link) {
  if (!link.transport) return;
  await link.transport.flushed(300);
  // Handed over is not yet sent: a moment more.
  await new Promise((resolve) => setTimeout(resolve, 100));
}
