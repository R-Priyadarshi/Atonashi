/**
 * ATONASHI — The drawings of the dashboard (Stage 53, client/marks.js)
 *
 * COVERS:
 * 1. Every drawing index.html asks for is there, and none is there that nobody asks for.
 * 2. A device is drawn as what its name says it is.
 */

import fs from 'node:fs';
import { MARK_NAMES, deviceKind } from '../marks.js';

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

export async function runMarksTest() {
  console.log('--- TEST: the drawings of the dashboard (Stage 53) ---');

  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const asked = new Set([...page.matchAll(/data-mark="([^"]*)"/g)].map(([, name]) => name));
  assert(asked.size > 0 && [...asked].sort().join() === [...MARK_NAMES].sort().join(),
    `asked for ${[...asked].sort()}, drawn ${[...MARK_NAMES].sort()}`);

  const kinds = {
    'Android phone': 'phone', iPhone: 'phone', iPad: 'tablet', 'Android tablet': 'tablet', 'Windows PC': 'computer', Mac: 'computer', 'Linux PC · Chrome': 'computer', '': 'computer',
  };
  for (const [name, kind] of Object.entries(kinds)) assert(deviceKind(name) === kind, `“${name}” is drawn as a ${deviceKind(name)}`);

  console.log(`PASS: ${asked.size} drawings, each asked for, and every device as what it is\n`);
}
