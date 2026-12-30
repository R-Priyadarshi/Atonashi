/**
 * ATONASHI — What the light sheet asks for, done in the worker or, where a browser has none for
 * it, in the page (Stage 53).
 */

import { CodeReader } from './light-reader.js';
import { SIZES } from './light.js';

let reader = null;

/** Reads the code in `picture` (CodeReader.read). An empty job lets go of where the last one lay. */
export async function work({ picture }) {
  if (!picture) reader = null;
  else reader ??= new CodeReader(Object.values(SIZES).map(({ version }) => version));
  return { answer: reader && reader.read(picture), moved: [] };
}
