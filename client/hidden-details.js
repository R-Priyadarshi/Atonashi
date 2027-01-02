/**
 * What a file says besides its content, taken out before it is sent.
 *
 * Each file goes to the cleaner of its kind, found from its own bytes, never its name:
 * photos and videos (client/media-details.js), PDFs (client/pdf-details.js), and Word,
 * Excel and PowerPoint files (client/office-details.js). A file of no kind they know is
 * sent as it is.
 *
 * `want`: `{ location, details }`, where it was made, and the rest: device, people, times
 * and editing history. Each result is `{ file, kind, removed, failed, note }`, `file` being
 * the same object when nothing was taken out.
 */

import { fetchedOnce } from './fetched-later.js';

const CONCURRENCY = 4;
const CLEANERS = [
  fetchedOnce(async (attempt) => (await import(`./media-details.js${attempt}`)).cleanMedia),
  fetchedOnce(async (attempt) => (await import(`./pdf-details.js${attempt}`)).cleanPdf),
  fetchedOnce(async (attempt) => (await import(`./office-details.js${attempt}`)).cleanOffice),
];

/** The three cleaners, in the order a file is shown to them. The page starts without them. */
export function fetchCleaners() {
  return Promise.all(CLEANERS.map((fetchCleaner) => fetchCleaner()));
}

async function cleanFile([cleanMedia, cleanPdf, cleanOffice], file, want) {
  const media = await cleanMedia(file, want);
  if (media.kind) return { note: '', ...media };
  // Pictures inside a PDF or an Office file are cleaned as photos.
  const inside = { cleanEmbedded: (part) => cleanMedia(part, want) };
  const pdf = await cleanPdf(file, want, inside);
  if (pdf.kind) return pdf;
  return cleanOffice(file, want, inside);
}

const notChecked = (file) => ({ file, kind: '', removed: [], failed: true, note: '' });

/** cleanFile() for many files, a few at a time; the results in their order. */
export async function cleanFiles(files, want) {
  let cleaners;
  try {
    cleaners = await fetchCleaners();
  } catch {
    return files.map(notChecked);
  }
  const results = new Array(files.length);
  let next = 0;
  const worker = async () => {
    while (next < files.length) {
      const i = next;
      next += 1;
      try {
        results[i] = await cleanFile(cleaners, files[i], want);
      } catch {
        results[i] = notChecked(files[i]);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, worker));
  return results;
}
