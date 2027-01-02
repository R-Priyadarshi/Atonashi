/**
 * Whether the two devices can send to each other, and what the Send button is told.
 */

import {
  evaluateCapabilityCompatibility, peerSupportsFeature, FEATURE_LINK_KEY, FEATURE_VIEW,
  FEATURE_VIEW_MEDIA, FEATURE_PRINT, FEATURE_PRINT_PDF, NOT_COMPARED,
} from '../capabilities.js';
import { localCapabilities, LOCAL_DEVICE_NAME } from '../app/abilities.js';
import { page } from '../app/state.js';
import { E2E_STATE } from '../app/test-state.js';
import { getLocalCryptoMode } from '../app/passphrase.js';
import { detailsPending } from '../app/details-check.js';
import { sendSignal, sendApp } from '../app/server-line.js';
import { heldSecret, pqActive, linkKeying } from './keys.js';
import { peerSupportsText } from './receipts.js';
import { sendAppFrame } from './app-frames.js';
import { peerAcceptsFiles } from './offering.js';

export const VERSIONS_DIFFER = 'The two devices run different versions of Atonashi: reload the page on both';

// Whether this device makes the offers and decides when to stop looking for a direct route: the
// one that made the room towards its guests, and one of two guests.
export function leads(link) {
  return link.side ? link.side.first : page.isInitiator;
}

// Whether there is a way without a direct route: Atonashi's relay or, between two guests, the
// device that opened the room.
export function hasRelay(link) {
  return link.side ? link.side.here : !page.offline && page.relayAvailable;
}

// Descriptions and addresses, for the two devices to find each other with.
export function signal(link, payload) {
  if (link.side) link.side.signal(payload);
  else sendSignal(payload, link.peerId);
}

// Readiness, or a goodbye. Where the rooms carry nothing between the two, without the server
// and between two guests, it goes over the connection itself.
function tellReady(link, payload, { atOnce = false } = {}) {
  if (page.offline || link.side) sendAppFrame(link, { type: 'ready', payload }, { atOnce });
  else sendApp('ready', payload, link.peerId);
}

function getAdvertisedReadyValue(link) {
  return !!page.localReady && !!link.capabilitiesCompatible;
}

export function sendReadySignal(link) {
  tellReady(link, {
    value: getAdvertisedReadyValue(link),
    cryptoMode: getLocalCryptoMode(),
    sid: page.localSessionToken,
    name: LOCAL_DEVICE_NAME,
  });
}

// Tells this connection's device, and no other, that it is being left.
export function sendLeaving(link) {
  try {
    tellReady(link, { value: false, cryptoMode: getLocalCryptoMode(), leaving: true }, { atOnce: true });
  } catch {}
}

export function evaluateCapabilitiesCompatibilityState(link) {
  const result = evaluateCapabilityCompatibility(localCapabilities(), link.peerCapabilities);
  link.capabilitiesCompatible = !!result.ok;
  link.compatibilityReason = result.reason;

  if (E2E_STATE) {
    E2E_STATE.capabilitiesCompatible = link.capabilitiesCompatible;
    E2E_STATE.peerProtocolVersion = link.peerCapabilities ? link.peerCapabilities.protocolVersion : null;
  }

  return result;
}

// `ignoreFiles`: is the link ready for transfers at all, whether or not files are chosen
// (used to continue interrupted transfers).
// `view`: something to be seen once, which the other device has to know how to
// show. `photos`: the chosen photos are that something, so they are cleaned first, as files are.
export function getSendGateState(link, { ignoreFiles = false, text = false, view = false, photos = false, media = false, print = false, pdf = false } = {}) {
  const localMode = getLocalCryptoMode();
  const modeOk = link.peerCryptoMode === localMode;
  const passOk = !linkKeying(link) || link.passphraseVerified;
  const fileCount = Array.isArray(page.pendingOutboundEntries) ? page.pendingOutboundEntries.length : 0;

  if (!link.transportOpen) {
    return { enabled: false, reason: 'Waiting for the other device to connect', localMode, modeOk, passOk, fileCount };
  }
  if (!link.peerCapabilities) {
    const pendingReason = link.compatibilityReason !== NOT_COMPARED
      ? VERSIONS_DIFFER
      : 'Checking that both devices run compatible versions';
    return { enabled: false, reason: pendingReason, localMode, modeOk, passOk, fileCount };
  }
  if (!link.capabilitiesCompatible) {
    return { enabled: false, reason: VERSIONS_DIFFER, localMode, modeOk, passOk, fileCount };
  }
  const held = heldSecret(link);
  if (held && held.kind === 'code') {
    return { enabled: false, reason: 'Checking the join code', localMode, modeOk, passOk, fileCount };
  }
  if (held) {
    // A device holding a link's secret goes on only with a device that can check it.
    const checks = peerSupportsFeature(link.peerCapabilities, FEATURE_LINK_KEY) || link.codeExchange;
    const checking = link.side ? 'Checking the connection' : 'Checking the invite link';
    const reason = checks
      ? checking
      : 'The other device cannot check this invite link: make a new invite there and open it again';
    return { enabled: false, reason, localMode, modeOk, passOk, fileCount };
  }
  if (localMode === 'none' && peerUsesPassphrase(link)) {
    return { enabled: false, reason: 'Enter the passphrase used by the other device', localMode, modeOk, passOk, fileCount };
  }
  if (!peerAcceptsFiles(link) && !text) {
    return { enabled: false, reason: 'Waiting for the other device to choose what to do with incoming files', localMode, modeOk, passOk, fileCount };
  }
  if (!modeOk) {
    const reason = localMode === 'passphrase'
      ? 'The other device has not entered the passphrase yet'
      : 'Enter the passphrase used by the other device';
    return { enabled: false, reason, localMode, modeOk, passOk, fileCount };
  }
  if (!passOk) {
    const reason = localMode === 'passphrase' ? 'Checking that both devices have the same passphrase' : 'Setting up encryption';
    return { enabled: false, reason, localMode, modeOk, passOk, fileCount };
  }
  if (text) {
    if (!peerSupportsText(link)) {
      return { enabled: false, reason: 'The other device runs an older Atonashi: reload it there to send messages', localMode, modeOk, passOk, fileCount };
    }
    if (view && !peerSupportsFeature(link.peerCapabilities, FEATURE_VIEW)) {
      return { enabled: false, reason: 'The other device runs an older Atonashi: reload it there to send things to see once', localMode, modeOk, passOk, fileCount };
    }
    // A video, a recording or a text to see once.
    if (media && !peerSupportsFeature(link.peerCapabilities, FEATURE_VIEW_MEDIA)) {
      return { enabled: false, reason: 'The other device runs an older Atonashi: reload it there to show videos, recordings or texts once', localMode, modeOk, passOk, fileCount };
    }
    // Something to print, and a PDF that is not a scan made here.
    if (print && !peerSupportsFeature(link.peerCapabilities, FEATURE_PRINT)) {
      return { enabled: false, reason: 'The other device runs an older Atonashi: reload it there to print things without keeping them', localMode, modeOk, passOk, fileCount };
    }
    if (pdf && !peerSupportsFeature(link.peerCapabilities, FEATURE_PRINT_PDF)) {
      return { enabled: false, reason: 'That device can print photos, texts and scans made here, but not this PDF without saving it. A computer with Chrome, Edge or Firefox can', localMode, modeOk, passOk, fileCount };
    }
    if (photos && detailsPending()) {
      return { enabled: false, idle: true, reason: 'Checking the files for hidden details', localMode, modeOk, passOk, fileCount };
    }
    return { enabled: true, reason: 'Ready to send', localMode, modeOk, passOk, fileCount };
  }
  if (!ignoreFiles && fileCount < 1) {
    // Nothing is in the way: there is simply nothing chosen yet.
    return { enabled: false, idle: true, reason: 'Choose at least one file to send', localMode, modeOk, passOk, fileCount };
  }
  if (!ignoreFiles && detailsPending()) {
    return { enabled: false, idle: true, reason: 'Checking the files for hidden details', localMode, modeOk, passOk, fileCount };
  }

  return { enabled: true, reason: 'Ready to send', localMode, modeOk, passOk, fileCount };
}

// A file that has gone out is still on its way until the other device has confirmed it
// (or the wait for its confirmation is over).
export function hasUnconfirmedOutbound(link) {
  for (const entry of link.outboundTransfers.values()) {
    // An offer waiting for its answer is not a transfer.
    if (entry && !entry.delivered && !entry.offer) return true;
  }
  return false;
}

// With the quantum-safe secret every device sends proofs, so only what the other one
// says about itself counts.
function peerUsesPassphrase(link) {
  return link.peerCryptoMode === 'passphrase' || (link.peerHandshakeSeen && !pqActive(link));
}

/**
 * Where the session stands on the passphrase, from this device's point of view.
 */
export function getSecurityState(link) {
  // The code or the invite link a device came in with is checked before anything else.
  const held = link.transportOpen ? heldSecret(link) : null;
  if (held) {
    return { key: 'code', held: held.kind, label: held.kind === 'code' ? 'Checking the join code…' : 'Checking the invite link…', tone: 'wait' };
  }

  const localMode = getLocalCryptoMode();

  if (localMode === 'passphrase') {
    if (!link.transportOpen) return { key: 'set', label: 'On', tone: 'ok' };
    if (link.passphraseVerified) return { key: 'verified', label: 'Verified on both devices', tone: 'ok' };
    if (link.peerStateKnown && link.peerCryptoMode === 'none') return { key: 'peer-missing', label: 'Other device has none', tone: 'wait' };
    if (link.cryptoCheckSlow) return { key: 'mismatch', label: 'Not matching yet', tone: 'bad' };
    return { key: 'checking', label: 'Checking…', tone: 'wait' };
  }

  if (link.transportOpen && peerUsesPassphrase(link)) return { key: 'needed', label: 'Passphrase needed', tone: 'bad' };
  if (!link.transportOpen) return { key: 'off', label: 'Off', tone: '' };
  // No passphrase, but the quantum-safe secret encrypts every file all the same.
  if (pqActive(link)) {
    if (link.passphraseVerified) return { key: 'sealed', label: 'No passphrase, still encrypted', tone: 'ok' };
    if (link.cryptoCheckSlow) return { key: 'mismatch', label: 'Not matching yet', tone: 'bad' };
    return { key: 'checking', label: 'Checking…', tone: 'wait' };
  }
  return { key: 'plain', label: 'No passphrase', tone: 'wait' };
}

export function isSessionVerified(link, security) {
  const sec = security || getSecurityState(link);
  return !!(
    link.transportOpen
    && link.peerCapabilities
    && link.capabilitiesCompatible
    && (sec.key === 'verified' || sec.key === 'sealed' || sec.key === 'plain')
  );
}
