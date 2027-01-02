/**
 * Direct or through a relay: read from the connection's own statistics (route.js).
 */

import { readConnectionRoute } from '../route.js';
import { E2E_STATE } from '../app/test-state.js';
import { addActivity } from '../app/activity.js';
import { renderPeerState } from '../app/dashboard.js';
import { ROUTE_PROBE_DELAYS_MS, ROUTE_RECHECK_MS } from './frames.js';

async function probeConnectionRoute(link) {
  const probed = link.transport;
  const token = link.routeProbeToken;
  const pc = probed && probed.pc ? probed.pc : null;
  // Through Atonashi's relay there is no candidate pair to read.
  const atonashiRelay = !!(probed && probed.relay);
  let route = 'relay';
  if (!atonashiRelay) {
    if (!pc || typeof pc.getStats !== 'function') return;
    try {
      const report = await pc.getStats();
      const byId = new Map();
      report.forEach((v) => {
        if (v && typeof v.id === 'string') byId.set(v.id, v);
      });
      route = readConnectionRoute(byId);
      if (E2E_STATE) {
        E2E_STATE.remoteCandidateTypes = [...new Set([...byId.values()]
          .filter((v) => v.type === 'remote-candidate').map((v) => v.candidateType))].sort();
      }
    } catch {
      return;
    }
  }

  // The connection this was read from is gone.
  if (token !== link.routeProbeToken || probed !== link.transport || !link.transportOpen) return;
  if (route === link.connectionRoute) return;
  link.connectionRoute = route;
  if (E2E_STATE) E2E_STATE.route = route;
  if (route === 'relay' && link.side && atonashiRelay) addActivity('conn', 'Route: through the device that opened the room');
  else if (route === 'relay') addActivity('conn', atonashiRelay ? 'Route: through Atonashi’s relay' : 'Route: through a relay');
  else if (route) addActivity('conn', 'Route: direct');
  renderPeerState();
}

export function startRouteProbe(link) {
  stopRouteProbe(link);
  const token = link.routeProbeToken;
  let step = 0;
  const tick = () => {
    link.routeProbeTimer = null;
    if (token !== link.routeProbeToken || !link.transportOpen) return;
    probeConnectionRoute(link).catch(() => {});
    const delay = step < ROUTE_PROBE_DELAYS_MS.length ? ROUTE_PROBE_DELAYS_MS[step] : ROUTE_RECHECK_MS;
    step += 1;
    link.routeProbeTimer = setTimeout(tick, delay);
  };
  tick();
}

// The connection is gone, and what was known about its route with it.
export function stopRouteProbe(link) {
  link.routeProbeToken += 1;
  if (link.routeProbeTimer) {
    clearTimeout(link.routeProbeTimer);
    link.routeProbeTimer = null;
  }
  link.connectionRoute = '';
  if (E2E_STATE) E2E_STATE.route = '';
}
