/**
 * What the page starts with
 *
 * A browser learns what a file imports only when it has the file. Left to itself it would fetch the
 * app's many small files in turns, each waiting for the one before. So app.js names them all, to be
 * fetched side by side.
 *
 * 1. Every file that is imported on the way is named in app.js, once, and nothing else is.
 * 2. What the page fetches later is no part of what it starts with.
 * 3. index.html asks for app.js before its own body, and gives no file in advance: with
 *    rel="modulepreload" Safari keeps a file over a reload, one that was lost on the way too.
 */

import fs from 'node:fs';
import { posix as path } from 'node:path';

const CLIENT = new URL('..', import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, CLIENT), 'utf8');

const IMPORTS = /^(?:import|export)(?: [\w\s,{}*$]+ from)? '([^']+)';/gm;
const NAMED_ONLY = /^import '([^']+)';/gm;
const LATER = /\bimport\(['`]([^'`$]+)/g;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function found(pattern, file) {
  return [...read(file).matchAll(pattern)].map(([, name]) => path.join(path.dirname(file), name));
}

// Every file that the page starts with, and which files ask for it.
function importedFrom(start) {
  const askedBy = new Map([[start, []]]);
  for (const file of askedBy.keys()) {
    for (const name of found(IMPORTS, file)) {
      if (!askedBy.has(name)) askedBy.set(name, []);
      askedBy.get(name).push(file);
    }
  }
  return askedBy;
}

export async function runStartFilesTest() {
  const askedBy = importedFrom('app.js');
  const missing = [...askedBy].filter(([name, by]) => name !== 'app.js' && !by.includes('app.js'));
  assert(missing.length === 0, `app.js does not name ${missing.map(([name, [by]]) => `${name} (imported by ${by})`).join(', ')}`);
  const idle = found(NAMED_ONLY, 'app.js').filter((name) => askedBy.get(name).every((by) => by === 'app.js'));
  assert(idle.length === 0, `app.js names what no other file imports: ${idle.join(', ')}`);
  const twice = [...askedBy].filter(([, by]) => by.filter((file) => file === 'app.js').length > 1);
  assert(twice.length === 0, `app.js names twice: ${twice.map(([name]) => name).join(', ')}`);

  const later = [...askedBy.keys()].flatMap((file) => found(LATER, file));
  for (const name of ['light-sheet.js', 'scan-sheet.js', 'media-details.js', 'pdf-details.js', 'office-details.js', 'lang/hi.js']) {
    assert(later.includes(name), `${name} is not fetched later`);
  }
  const both = later.filter((name) => askedBy.has(name));
  assert(both.length === 0, `part of what the page starts with, though it is fetched later: ${both.join(', ')}`);

  const page = read('index.html');
  assert(page.indexOf('<script type="module" src="app.js"></script>') < page.indexOf('<body'), 'index.html does not ask for app.js before its body');
  assert(!/modulepreload/i.test(page), 'index.html gives files in advance');

  console.log(`PASS: app.js names all ${askedBy.size - 1} files the page starts with, and none that is fetched later`);
}
