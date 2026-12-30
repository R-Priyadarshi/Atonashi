/**
 * ATONASHI — What the scanner asks for, done in the worker or, where a browser has none for it,
 * in the page (Stage 53).
 */

import { findPaper, makePage } from './scan.js';
import { packInk } from './scan-pdf.js';

/** The whole photo as the page: where no paper's edge is seen. */
function whole({ width: x, height: y }) {
  return [{ x: 0, y: 0 }, { x, y: 0 }, { x, y }, { x: 0, y }];
}

/**
 * 'find' answers { corners, score }, or null where no paper is seen. 'page' makes the page, within
 * the corners given or else those it finds, and says which they were and whether it `found` them.
 */
export async function work({ kind, picture, quick, corners, turn, look }) {
  // An empty job only asks whether the worker runs (helper.js).
  if (!picture) return { answer: null, moved: [] };
  if (kind === 'find') return { answer: findPaper(picture, { quick }), moved: [] };
  const found = corners ? { corners } : findPaper(picture);
  const at = found ? found.corners : whole(picture);
  const page = makePage(picture, { corners: at, turn, look });
  // Black on white is packed here too; a page in colours is packed by the browser's own canvas.
  const ink = look === 'ink' ? await packInk(page) : null;
  return { answer: { ...page, ink, corners: at, found: !!found }, moved: [page.data.buffer, ...(ink ? [ink.buffer] : [])] };
}
