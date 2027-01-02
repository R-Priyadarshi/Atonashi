/**
 * Several files of one batch, saved as one zip (zip.js).
 */

import { makeZip, zipName, MAX_ZIP_ENTRIES } from '../zip.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import { zipBatchesInput } from './elements.js';
import { formatBytes } from './format.js';
import { addActivity } from './activity.js';
import { triggerBrowserDownload, offerHeldDownload, DOWNLOAD_STARTED_TEXT } from './receiving.js';
import { addTransferRow } from './transfer-row.js';

// A file of a batch of several that finished in download mode: with the zip option on, it
// waits for the rest of its batch instead of being downloaded on its own. `file` is
// { path, name, held, row }. False when it is not for a zip.
export function holdForZip(run, file) {
  if (!run || run.files < 2 || !zipBatchesInput || !zipBatchesInput.checked) return false;
  if (page.zipBatch && (page.zipBatch.runId !== run.id || page.zipBatch.files.length >= MAX_ZIP_ENTRIES)) finishZipBatch();
  if (!page.zipBatch) page.zipBatch = { runId: run.id, files: [] };
  page.zipBatch.files.push(file);
  file.row.setStatus('Received');
  file.row.setOutcome('Goes into one zip with the rest of this batch.', { ok: true });
  return true;
}

// Zips being made: { files, ending, dropped }. Making one takes a read of every file in it.
const zipJobs = new Set();

// The batch is over, or another has begun: its files go to the browser as one zip, or a lone
// file as it is.
export function finishZipBatch() {
  const batch = page.zipBatch;
  page.zipBatch = null;
  if (!batch || batch.files.length === 0) return;
  if (batch.files.length > 1) {
    saveZip({ files: batch.files, ending: false, dropped: false }).catch(() => {});
    return;
  }
  const [f] = batch.files;
  offerHeldDownload(f.row, f.held, f.name);
  f.row.setOutcome(DOWNLOAD_STARTED_TEXT, { ok: true });
}

// The session is ending. What came in whole is still handed over, as one zip and without a
// row, as the files would have left one by one; after a quick exit (`drop`) nothing is.
// Either way their memory is given back now, with the rest of the session's.
export function endZipWork({ drop }) {
  const batch = page.zipBatch;
  page.zipBatch = null;
  const jobs = Array.from(zipJobs);
  if (batch && batch.files.length > 0) jobs.push({ files: batch.files, ending: false, dropped: false, waiting: true });
  for (const job of jobs) {
    if (job.ending) continue;
    job.ending = true;
    job.dropped = drop;
    for (const f of job.files) f.held.release();
    if (!job.waiting || drop) continue;
    if (job.files.length > 1) saveZip(job).catch(() => {});
    else handOverAfterSession(job.files[0].held.blob, job.files[0].name);
  }
}

function handOverAfterSession(blob, name) {
  const url = URL.createObjectURL(blob);
  triggerBrowserDownload(url, name);
  // Long enough for the browser to have started the download.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function saveZip(job) {
  const { files } = job;
  const name = zipName(files.map((f) => f.path));
  const row = job.ending ? null : addTransferRow({ direction: 'in', title: name });
  let lastPct = -1;
  let blob = null;
  zipJobs.add(job);
  try {
    blob = await makeZip(files.map((f) => ({ path: f.path, blob: f.held.blob })), {
      onProgress: (done, total) => {
        const pct = total > 0 ? Math.floor((done / total) * 100) : 100;
        if (!row || job.ending || pct === lastPct) return;
        lastPct = pct;
        row.setStatus(`Making the zip · ${pct}%`);
        row.setProgress(pct);
      },
    });
  } catch (err) {
    addActivity('warn', `Could not make ${name} (${err && err.message ? err.message : 'failed'})`);
  } finally {
    zipJobs.delete(job);
  }

  if (job.dropped) return;
  if (job.ending) {
    if (blob) handOverAfterSession(blob, name);
    else for (const f of files) handOverAfterSession(f.held.blob, f.name);
    return;
  }

  if (!blob) {
    // Each file on its own, as without the zip option.
    for (const f of files) {
      offerHeldDownload(f.row, f.held, f.name);
      f.row.setOutcome(DOWNLOAD_STARTED_TEXT, { ok: true });
    }
    row.setStatus('Could not make the zip');
    row.setProgress(-1);
    row.setOutcome('Each file was downloaded on its own instead.', { warn: true });
    return;
  }

  // The zip holds the files' own bytes: removing it gives back the memory of all of them.
  const offered = offerHeldDownload(row, {
    blob,
    release() {
      for (const f of files) {
        f.row.setThumbnail(null);
        f.held.release();
      }
    },
  }, name);
  if (!offered) return;
  for (const f of files) f.row.setOutcome(`Saved in ${name}.`, { ok: true, named: true });
  row.setBytes(blob.size);
  row.setProgress(100);
  row.setStatus(`${files.length} files in one zip`);
  row.setOutcome(DOWNLOAD_STARTED_TEXT, { ok: true });
  addActivity('transfer', `${files.length} files downloaded as ${name} (${formatBytes(blob.size)})`);
  if (E2E_STATE) E2E_STATE.lastZip = { name, files: files.length, bytes: blob.size };
}
