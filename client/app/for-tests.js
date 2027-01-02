/**
 * What only the browser tests can do with the page, and only when its address asks for it.
 */

import { E2E_ROLE } from './address.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { createRoomBtn, joinRoomBtn, disconnectBtn } from './elements.js';
import { applyScannedQrRaw } from './qr-reading.js';
import { applyCheckScan } from './check.js';
import { renderStateStrip } from './dashboard.js';
import { triggerIceRestart } from '../link/connecting.js';

export function startForTests() {
  E2E_STATE.restartIce = (at = null) => triggerIceRestart(at === null ? page.link : page.links[at]);
  E2E_STATE.refreshPreflight = () => {
    try { renderStateStrip(); } catch {}
  };
  E2E_STATE.getBufferedAmount = () => {
    try {
      const ch = page.link.transport && page.link.transport.channel ? page.link.transport.channel : null;
      const n = ch && typeof ch.bufferedAmount === 'number' ? ch.bufferedAmount : 0;
      return Number.isFinite(n) ? n : 0;
    } catch {
      return 0;
    }
  };
  E2E_STATE.closeSignaling = () => {
    try { if (page.ws) page.ws.close(); } catch {}
  };
  // Test-only: drop the peer-to-peer links, or the one at a place, the way a network failure
  // does (both devices see the data channel close), while the room and signaling stay up.
  E2E_STATE.dropLink = (at = null) => {
    for (const [i, l] of page.links.entries()) {
      if (at !== null && at !== i) continue;
      try { if (l.transport && l.transport.channel) l.transport.channel.close(); } catch {}
    }
  };
  E2E_STATE.disconnect = () => {
    try { disconnectBtn.click(); } catch {}
  };
  E2E_STATE.applyQrRaw = (raw) => {
    try {
      return applyScannedQrRaw(String(raw || ''), 'e2e');
    } catch {
      return false;
    }
  };
  // What the camera would read off the other device's check QR code.
  E2E_STATE.applyCheckRaw = (raw) => applyCheckScan(String(raw || ''));

  if (E2E_ROLE === 'create') {
    createRoomBtn.click();
  } else if (E2E_ROLE === 'join') {
    joinRoomBtn.click();
  }
}
