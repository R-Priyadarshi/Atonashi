/**
 * Looks for hidden details in the chosen files before they go (hidden-details.js), and says what
 * was found.
 */

import { cleanFiles, fetchCleaners } from '../hidden-details.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { addActivity } from './activity.js';
import { updateSendButton } from './dashboard.js';
import { syncOutboundSelectionSummary, withPlainNames } from './chosen-files.js';

const stripLocationInput = document.getElementById('strip-location');
const stripDetailsInput = document.getElementById('strip-details');
const plainNamesInput = document.getElementById('plain-names');

// Chosen files are checked at once, so the summary says what will go before anything does,
// and again when a tick box changes. Nothing is copied: a cleaned file is the original's
// bytes with the few that told something overwritten.
let detailsCheck = { want: {}, byFile: new Map(), results: [], found: [] };

function wantedDetails() {
  return {
    location: !stripLocationInput || stripLocationInput.checked,
    details: !stripDetailsInput || stripDetailsInput.checked,
  };
}

export function checkDetails(entries) {
  const check = startDetailsCheck(entries);
  detailsCheck = check;
  if (check.results) return;
  check.done.then(() => {
    if (detailsCheck !== check) return;
    syncOutboundSelectionSummary();
    updateSendButton();
  });
}

// The look at files about to go, as the boxes under Send ask: `done` settles once each file
// has its result.
export function startDetailsCheck(entries) {
  const want = wantedDetails();
  const files = entries.map((entry) => entry.file);
  const check = { want, byFile: new Map(), results: null, found: null, done: null };
  if (!files.length) {
    check.results = [];
    check.found = [];
    check.done = Promise.resolve();
    return check;
  }
  const asIs = () => files.map((file) => ({ file, kind: '', removed: [], failed: false, note: '' }));
  const cleaning = want.location || want.details ? cleanFiles(files, want) : Promise.resolve(asIs());
  // With a box unticked, a look for everything says what is being kept.
  const finding = want.location && want.details ? cleaning : cleanFiles(files, { location: true, details: true });
  check.done = Promise.all([cleaning, finding]).then(([results, found]) => {
    files.forEach((file, i) => check.byFile.set(file, results[i]));
    check.results = results;
    check.found = found;
  });
  return check;
}

// Sending waits for the check.
export function detailsPending() {
  return !detailsCheck.results;
}

export const countOf = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const listOf = (parts) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);
const DETAIL_KINDS = [['photo', 'photo'], ['video', 'video'], ['pdf', 'PDF'], ['document', 'document']];
const DETAIL_WORDS = [['device', 'device'], ['people', 'names'], ['time', 'times'], ['history', 'edit history']];
// Files a cleaner leaves as they are, by its note: what they are called, and why.
const SENT_AS_IS = [
  ['signed', 'signed PDF', '', (one) => `so ${one ? 'its signature still holds' : 'their signatures still hold'}`],
  ['encrypted', 'locked file', '', (one) => `as ${one ? 'it' : 'they'} cannot be cleaned without unlocking`],
  ['old-format', 'older Office file', ' (.doc, .xls, .ppt)', () => 'as only the newer formats can be cleaned'],
];

const hasLocation = (r) => r.removed.includes('location');
const hasDetails = (r) => r.removed.some((category) => category !== 'location');
const notFullyChecked = (r) => r.failed && !SENT_AS_IS.some(([note]) => note === r.note);

// "2 photos, 1 PDF and 1 document": the files `test` picks, by kind.
function countKinds(results, test) {
  const picked = results.filter(test);
  const parts = DETAIL_KINDS
    .map(([kind, word]) => countOf(picked.filter((r) => r.kind === kind).length, word))
    .filter((part) => !part.startsWith('0 '));
  return { n: picked.length, text: listOf(parts), picked };
}

// The end of the selection summary: what the chosen files say besides their content.
export function detailsNote() {
  const { want, results, found } = detailsCheck;
  if (!results) return '';
  let note = '';

  const located = countKinds(want.location ? results : found, hasLocation);
  if (located.n && want.location) note += ` Location will be removed from ${located.text}.`;
  else if (located.n) note += ` ${located.text} will be sent with where ${located.n === 1 ? 'it was' : 'they were'} taken.`;

  const detailed = countKinds(want.details ? results : found, hasDetails);
  if (detailed.n && want.details) {
    const what = listOf(DETAIL_WORDS.filter(([category]) => detailed.picked.some((r) => r.removed.includes(category))).map(([, word]) => word));
    note += ` ${what[0].toUpperCase()}${what.slice(1)} will be removed from ${detailed.text}.`;
  } else if (detailed.n) {
    note += ` ${detailed.text} will be sent with ${detailed.n === 1 ? 'its' : 'their'} other hidden details.`;
  }

  if (!want.location && !want.details) return note;
  for (const [kind, word, after, why] of SENT_AS_IS) {
    const n = results.filter((r) => r.note === kind).length;
    if (n) note += ` ${countOf(n, word)}${after} ${n === 1 ? 'is' : 'are'} sent as ${n === 1 ? 'it is' : 'they are'}, ${why(n === 1)}.`;
  }
  const unchecked = results.filter(notFullyChecked).length;
  if (unchecked) {
    note += ` ${countOf(unchecked, 'file')} could not be fully checked and may still carry what you chose to remove.`;
  }
  return note;
}

// The chosen files as they go: without the hidden details chosen to be removed.
// What goes, cleaned as the boxes under Send ask: the files chosen there, or a recording from
// the Live card with its own check.
export function entriesToSend(entries, check = detailsCheck, source = page.pendingOutboundSource) {
  const { results, byFile } = check;
  const located = countKinds(results, hasLocation);
  const detailed = countKinds(results, hasDetails);
  const unchecked = results.filter(notFullyChecked).length;
  if (located.n) addActivity('transfer', `Location removed from ${located.text}`);
  if (detailed.n) addActivity('transfer', `Hidden details removed from ${detailed.text}`);
  if (unchecked) addActivity('warn', `${countOf(unchecked, 'file')} could not be fully checked for hidden details`);
  if (E2E_STATE) {
    E2E_STATE.locationsRemoved = (E2E_STATE.locationsRemoved || 0) + located.n;
    E2E_STATE.detailsRemoved = (E2E_STATE.detailsRemoved || 0) + detailed.n;
  }
  const cleaned = entries.map((entry) => {
    const result = byFile.get(entry.file);
    return result && result.file !== entry.file ? { ...entry, file: result.file } : entry;
  });
  if (!plainNamesInput || !plainNamesInput.checked || source === 'folder') return cleaned;
  addActivity('transfer', `${countOf(cleaned.length, 'file')} sent under plain names`);
  return withPlainNames(cleaned);
}

export function startHiddenDetails() {
  fetchCleaners().catch(() => {});
  for (const [input, what] of [[stripLocationInput, 'location'], [stripDetailsInput, 'other hidden details']]) {
    if (!input) continue;
    input.onchange = () => {
      addActivity('transfer', `${input.checked ? 'Removing' : 'Keeping'} ${what}`);
      checkDetails(page.pendingOutboundEntries);
      syncOutboundSelectionSummary();
      updateSendButton();
    };
  }
}
