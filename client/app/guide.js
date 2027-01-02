/**
 * What the top of the page tells the person: what comes next, and a notice when something went
 * wrong.
 */

import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { noticeEl } from './elements.js';
import { hasLiveTransfers } from './progress.js';
import { setAwaited } from './into-view.js';
import { sendTargets } from './devices.js';
import { SERVER_UNREACHABLE } from './server-line.js';
import { serverUnreachable, getOfflineGuide } from './offline.js';
import {
  peerSupportsOffers, peerAcceptsFiles, countWaitingOutboundOffers, countPendingInboundOffers,
} from '../link/offering.js';

const noticeTitleEl = document.getElementById('notice-title');
const noticeTextEl = document.getElementById('notice-text');
const noticeDismissBtn = document.getElementById('notice-dismiss');

/* ---------- What the person is told ---------- */

export function showNotice({ tone = 'warn', title = '', text = '' } = {}) {
  if (!noticeEl) return;
  const body = typeof text === 'string' ? text.trim() : '';
  const head = typeof title === 'string' ? title.trim() : '';
  if (!body && !head) {
    clearNotice();
    return;
  }
  noticeEl.dataset.tone = tone === 'error' || tone === 'info' ? tone : 'warn';
  if (noticeTitleEl) noticeTitleEl.textContent = head;
  if (noticeTextEl) noticeTextEl.textContent = body;
  noticeEl.hidden = false;
  setAwaited(noticeEl, head || body, { says: head && body, stays: true });
  if (E2E_STATE) E2E_STATE.notice = head || body;
}

export function clearNotice() {
  if (!noticeEl) return;
  noticeEl.hidden = true;
  setAwaited(noticeEl);
  if (noticeTitleEl) noticeTitleEl.textContent = '';
  if (noticeTextEl) noticeTextEl.textContent = '';
  if (E2E_STATE) E2E_STATE.notice = '';
}

/**
 * Turn a signaling failure into something a person can act on.
 * The raw server message stays in the status line (and the activity log).
 */
export function describeRoomFailure(message, { creating = false, code = false } = {}) {
  const raw = typeof message === 'string' ? message : '';
  if (code && raw === 'Join unavailable') {
    return {
      title: 'No room has that code',
      text: 'Check the digits with the other device. A code works once, and only while its room is waiting, so ask for a new one if it was already used.',
    };
  }
  if (raw === 'Join unavailable') {
    return {
      title: 'Could not join that room',
      text: 'The invite may be mistyped or out of date, the room may have been closed, or two devices may already be in it. Ask for a fresh invite and try again.',
    };
  }
  if (raw === 'Room already exists') {
    return {
      title: 'That room ID is already in use',
      text: 'Create the room again to get a new random ID.',
    };
  }
  if (raw.startsWith('Too many')) {
    return {
      title: 'Too many attempts',
      text: 'The server is asking this network to slow down. Wait half a minute and try again.',
    };
  }
  if (raw === 'Server busy') {
    return {
      title: 'The server is full right now',
      text: 'Too many rooms are open at once. Try again in a minute.',
    };
  }
  if (raw === 'Invalid roomId' || raw === 'Invalid roomJoinKey' || raw === 'roomId required') {
    return {
      title: creating ? 'Could not create the room' : 'That invite is not valid',
      text: 'Room IDs and join keys may only contain letters, numbers, hyphens and underscores. Paste the invite again, exactly as it was sent.',
    };
  }
  if (raw === SERVER_UNREACHABLE) {
    return {
      title: 'Could not reach the Atonashi server',
      text: 'Check your internet connection and try again. Nothing was sent.',
    };
  }
  return {
    title: creating ? 'Could not create the room' : 'Could not join the room',
    text: raw || 'Something went wrong. Try again.',
  };
}

/* ---------- What comes next ---------- */

export function getGuide(g, security) {
  const inRoom = !!page.activeRoomId;
  const staged = Array.isArray(page.pendingOutboundEntries) ? page.pendingOutboundEntries.length : 0;

  if (page.offline && !page.link.transportOpen) return getOfflineGuide();
  if (!inRoom) {
    if (serverUnreachable()) {
      return {
        title: navigator.onLine === false ? 'No internet. You can still connect.' : 'Atonashi’s server cannot be reached. You can still connect.',
        detail: 'Put both devices on the same Wi\u2011Fi, or one on the other’s hotspot, and use Connect without internet below.',
      };
    }
    return {
      title: 'Connect another device',
      detail: 'Create a room on one device and open the invite on the other. What you send, say or show goes straight between the two browsers and is never stored on a server.',
    };
  }

  if (!page.link.transportOpen) {
    if (page.link.linkRecoveryActive) {
      const paused = page.link.outboundResumables.size + page.link.inboundPartials.size;
      return {
        title: 'Connection lost. Reconnecting…',
        detail: paused > 0
          ? 'Keep this page open on both devices. The transfer that was running continues from where it stopped once they are connected again.'
          : 'Keep this page open on both devices. They connect again by themselves, for up to two minutes.',
      };
    }
    if (page.link.transport) {
      return {
        title: 'Connecting the two devices…',
        detail: page.link.connectSlow
          ? 'This is taking longer than usual. Strict firewalls, VPNs and some mobile networks block direct connections. If it does not connect, try a different network on one of the devices.'
          : 'Finding a direct route between the two browsers. This normally takes a few seconds.',
      };
    }
    if (page.isInitiator) {
      return {
        title: 'Invite the other device',
        detail: 'Read the join code out, send the invite link, or let the other device scan the QR code. This page connects by itself as soon as they join. Keep this tab open.',
      };
    }
    return {
      title: 'Joined. Waiting for the other device…',
      detail: 'The connection starts as soon as the device that created the room is online. Keep this tab open.',
    };
  }

  if (!page.link.peerCapabilities) {
    return { title: 'Connected. Checking compatibility…', detail: 'Making sure both devices speak the same version of the transfer protocol.' };
  }
  if (!page.link.capabilitiesCompatible) {
    return {
      title: 'These two devices cannot talk to each other yet',
      detail: 'They run different versions of Atonashi. Reload the page on both.',
    };
  }

  if (security.key === 'code') {
    return {
      title: 'Connected. Checking the join code…',
      detail: 'Both devices show that they hold the same code, without sending it anywhere. This takes a moment.',
    };
  }
  if (security.key === 'needed') {
    return {
      title: 'Enter the passphrase',
      detail: 'This room is protected by a passphrase. Type it into the Passphrase box below. It was sent to you with the invite, or separately by the person who created the room.',
    };
  }
  if (security.key === 'peer-missing') {
    return {
      title: 'Waiting for the other device to enter the passphrase',
      detail: 'Give them the passphrase shown below. Sending stays locked until both devices have the same one.',
    };
  }
  if (security.key === 'mismatch') {
    return {
      title: 'The passphrases do not match',
      detail: 'Check that both devices have exactly the same passphrase, including every dash. Sending stays locked until they match.',
    };
  }
  if (security.key === 'checking') {
    return { title: 'Connected. Checking the passphrase…', detail: 'Proving that both devices hold the same passphrase before anything is sent.' };
  }

  // With several devices connected it is said of all of them.
  const open = page.links.filter((l) => l.transportOpen);
  const several = open.length > 1;

  // A batch waiting for an answer, on either device.
  const asked = page.links.reduce((sum, l) => sum + countPendingInboundOffers(l), 0);
  if (asked > 0) {
    return {
      title: asked === 1 ? 'Files are waiting for your answer' : `${asked} batches of files are waiting for your answer`,
      detail: several
        ? 'See under Transfers what they are and which device sends them, then accept or decline.'
        : 'The other device wants to send files. See what they are under Transfers, then accept or decline.',
    };
  }
  const waiting = page.links.filter((l) => countWaitingOutboundOffers(l) > 0).length;
  if (waiting > 0 && !hasLiveTransfers()) {
    if (several) {
      return {
        title: waiting === 1 ? 'Waiting for 1 device to accept' : `Waiting for ${waiting} devices to accept`,
        detail: 'Each device sees the names and sizes of the files, with small pictures of the images, and accepts or declines them for itself. It is sent nothing before it accepts.',
      };
    }
    return {
      title: 'Waiting for the other device to accept',
      detail: 'It sees the names and sizes of the files, with small pictures of the images, and accepts or declines them. Nothing is sent before it accepts.',
    };
  }

  if (hasLiveTransfers() || page.links.some((l) => l.outboundOffers.size > countWaitingOutboundOffers(l))) {
    return {
      title: 'Transferring…',
      detail: several
        ? 'Keep this tab open on every device until every file shows as delivered. If a connection drops, a file continues from where it stopped once the two devices are connected again.'
        : 'Keep this tab open on both devices until every file shows as delivered. If the connection drops, a file continues from where it stopped once the two devices are connected again.',
    };
  }

  const to = sendTargets();
  if (g && g.enabled) {
    const offered = to.every((l) => peerSupportsOffers(l));
    let detail = offered
      ? 'Press Send. The other device sees what is coming and accepts it, then the files go straight there.'
      : 'Press Send. The files go straight to the other device.';
    if (several) {
      detail = offered
        ? 'Press Send. Each device you ticked sees what is coming and accepts it, then the files go straight there.'
        : 'Press Send. The files go straight to the devices you ticked.';
    }
    return { title: staged === 1 ? 'Ready to send 1 file' : `Ready to send ${staged} files`, detail };
  }

  if (staged > 0 && several) {
    if (!to.length) {
      return { title: 'Tick a device to send to', detail: 'Files and messages go to the devices ticked in the list in the Send box.' };
    }
    const behind = to.filter((l) => !peerAcceptsFiles(l)).length;
    if (behind) {
      return {
        title: behind === 1 ? 'Waiting for 1 device' : `Waiting for ${behind} devices`,
        detail: 'They need to choose what to do with incoming files, in the Receive box on their screen. Send unlocks as soon as they do, or once you untick them.',
      };
    }
  } else if (staged > 0 && !peerAcceptsFiles(page.link)) {
    return {
      title: 'Waiting for the other device',
      detail: 'They need to choose what to do with incoming files, in the Receive box on their screen. Send unlocks as soon as they do.',
    };
  }

  const ready = open.filter((l) => l.peerReady).length;
  if (ready) {
    let title = 'The other device is ready';
    if (page.sessionFinishedTransfers > 0) title = 'Done. Send more, or leave the room';
    else if (several && ready === open.length) title = `${ready} devices are ready`;
    else if (several) title = ready === 1 ? `1 of ${open.length} devices is ready` : `${ready} of ${open.length} devices are ready`;
    return { title, detail: 'Choose the files you want to send, then press Send.' };
  }

  if (page.localReady) {
    return {
      title: page.sessionFinishedTransfers > 0 ? 'Done. Ready for more' : 'Ready to receive',
      detail: several
        ? 'Waiting for one of the devices to send. Files appear under Transfers as they arrive.'
        : 'Waiting for the other device to send. Files appear under Transfers as they arrive.',
    };
  }

  return {
    title: 'Connected. Who is sending?',
    detail: several
      ? 'To receive, choose what happens to incoming files in the Receive box. To send, choose files in the Send box; each device then picks where they go.'
      : 'To receive, choose what happens to incoming files in the Receive box. To send, choose files in the Send box; the other device then picks where they go.',
  };
}

export function setStepState(el, { done = false, active = false } = {}) {
  if (!el) return;
  el.classList.toggle('is-done', !!done);
  el.classList.toggle('is-active', !done && !!active);
  if (!done && active) el.setAttribute('aria-current', 'step');
  else el.removeAttribute('aria-current');
}

export function setChip(el, text, tone = '') {
  if (!el) return;
  el.textContent = text || '';
  if (tone) el.dataset.tone = tone;
  else delete el.dataset.tone;
}

export function startGuide() {
  if (noticeDismissBtn) {
    noticeDismissBtn.onclick = () => clearNotice();
  }
}
