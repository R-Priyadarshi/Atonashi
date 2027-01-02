/**
 * What somebody is told when something arrives, and whether a file is what its name says
 * (file-check.js).
 */

import { ArrivalAlerts } from '../alerts.js';
import { E2E_STATE } from './test-state.js';
import { addActivity, setStatus } from './activity.js';
import { finishZipBatch } from './zip-batch.js';

const alertSoundInput = document.getElementById('alert-sound');
const alertPopupsRow = document.getElementById('alert-popups-row');
const alertPopupsInput = document.getElementById('alert-popups');
const alertPopupsNote = document.getElementById('alert-popups-note');

/* ---------- Alerts when something arrives (client/alerts.js) ---------- */

export const arrivalAlerts = new ArrivalAlerts();
const POPUP_ANSWERS = Object.freeze({
  granted: 'Pop-ups on while Atonashi is in the background',
  denied: 'Pop-ups are blocked for this site in the browser’s settings',
  default: 'Pop-ups stay off: the browser’s question was closed',
  unsupported: 'This browser shows no pop-ups from a page',
});

export function tellArrival(kind) {
  const done = arrivalAlerts.alert(kind);
  if (!E2E_STATE || !done) return;
  if (!E2E_STATE.alerts) E2E_STATE.alerts = [];
  E2E_STATE.alerts.push({ kind, ...done });
}

// Each run of files is told of once, as it finishes.
const runSettled = { in: true, out: true };

export function tellSettled(direction, view) {
  const settled = view.tone === 'done' || view.tone === 'attention';
  const was = runSettled[direction];
  runSettled[direction] = settled || !view.visible;
  if (!settled || was) return;
  const missed = view.tone === 'attention';
  // The batch is in, as far as it will come: its zip can be made.
  if (direction === 'in') {
    finishZipBatch();
    setStatus(missed ? 'Not received' : 'Received');
    tellArrival(missed ? 'not-received' : 'received');
  } else {
    tellArrival(missed ? 'not-delivered' : 'delivered');
  }
}

/* ---------- What a received file really is (client/file-check.js) ---------- */

export function describeDisguise(d) {
  if (d.looks) return `it looks like ${d.looks} but is ${d.real}`;
  const real = d.real ? `, ${d.real}` : '';
  return `its name was made to read differently: it is really “${d.name}”${real}`;
}

// A line for a batch still to be accepted, '' when nothing in it is disguised.
export function describeDisguisedOffer(found) {
  if (found.length === 0) return '';
  if (found.length > 1) {
    return ` Careful: ${found.length} of these files are not what their names say. Accept only if you trust the person sending them.`;
  }
  return ` Careful: “${found[0].name}”: ${describeDisguise(found[0])}. Accept only if you trust the person sending it.`;
}

// `kept`: 'saved', 'held' (download mode, waiting for Save anyway) or 'discarded'.
export function warnDisguised(row, d, kept) {
  const after = {
    saved: ' Open it only if you trust the person who sent it.',
    held: ' It has not been downloaded: press Save anyway to keep it, only if you trust the person who sent it.',
    discarded: ' Nothing of it was kept.',
  }[kept] || '';
  const text = describeDisguise(d);
  row.setOutcome(`Careful: ${text[0].toUpperCase()}${text.slice(1)}.${after}`, { warn: true, named: !d.looks });
  addActivity('warn', `A received file is not what its name says${d.real ? `: it is ${d.real}` : ''}`);
  if (E2E_STATE) E2E_STATE.disguised = [...(E2E_STATE.disguised || []), { ...d, kept }];
}

export function startArrivals() {
  if (alertSoundInput) {
    alertSoundInput.onchange = () => {
      arrivalAlerts.setSound(alertSoundInput.checked);
      addActivity('conn', alertSoundInput.checked ? 'Sound and vibration on for arrivals' : 'Sound and vibration off for arrivals');
    };
  }

  if (alertPopupsRow && alertPopupsInput && arrivalAlerts.popupsPossible) {
    // Pop-ups allowed on an earlier visit are the browser's to remember, not Atonashi's.
    arrivalAlerts.popups = window.Notification.permission === 'granted';
    alertPopupsInput.checked = arrivalAlerts.popups;
    alertPopupsRow.hidden = false;
    alertPopupsInput.onchange = async () => {
      if (!alertPopupsInput.checked) {
        arrivalAlerts.stopPopups();
        addActivity('conn', 'Pop-ups off');
        return;
      }
      const answer = await arrivalAlerts.allowPopups();
      alertPopupsInput.checked = answer === 'granted';
      alertPopupsRow.hidden = answer === 'unsupported';
      setStatus(POPUP_ANSWERS[answer]);
      alertPopupsNote.textContent = alertPopupsInput.checked ? '' : POPUP_ANSWERS[answer];
    };
  }
}
