#!/usr/bin/env node
/**
 * Atonashi — Zero-Memory Compliance Scan (Automation)
 *
 * Purpose:
 * - Catch accidental introduction of persistence APIs in the browser client.
 * - Catch accidental disk write operations in the signaling/app server.
 * - Catch anything other than readiness and capabilities being relayed through
 *   the signaling server (file metadata must stay on the peer-to-peer channel).
 * - Catch the dashboard deriving a passphrase key that is not bound to the connection.
 * - Catch a control on the page that the browser would keep, or read to a spelling service.
 * - Catch the page saying something in an address, which whoever delivers the site writes down.
 * - Catch the Cloudflare Worker or its Durable Object using any of Cloudflare's storage.
 *
 * This is a lightweight guardrail, not a formal audit.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

const TARGETS = [
  { name: 'client', dir: path.join(ROOT, 'client') },
  { name: 'server', dir: path.join(ROOT, 'server'), ignoreRelPrefixes: ['server/test/'] },
  { name: 'cloudflare', dir: path.join(ROOT, 'cloudflare'), ignoreRelPrefixes: ['cloudflare/test/'] },
];

const IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  '.atonashi-dev-tls',
  '.wrangler',
]);

const TEXT_EXTS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.html',
  '.css',
  '.jsonc',
]);

function isTextPath(p) {
  const ext = path.extname(p).toLowerCase();
  return TEXT_EXTS.has(ext);
}

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (IGNORE_DIRS.has(ent.name)) continue;
      walk(full, out);
      continue;
    }

    if (!ent.isFile()) continue;
    if (!isTextPath(full)) continue;
    out.push(full);
  }
}

const RULES = [
  {
    // sendApp(type, payload) is the only way the client puts an application
    // message on the signaling socket. The server can read whatever goes
    // through it, so the allowed types are a closed list.
    id: 'signaling-app-message',
    targets: new Set(['client']),
    re: /(?<!function )\bsendApp\((?!\s*['"](?:ready|capabilities)['"]\s*,)/g,
    message: 'Only "ready" and "capabilities" may be sent through signaling; file metadata must stay peer-to-peer.',
  },
  {
    // crypto.js keeps deriveAesGcmKey (salt = transfer id only) for the engine's own
    // tests. It binds a key to nothing, so the dashboard must never call it: its keys
    // come from deriveLinkSecret + deriveTransferKey (Stage 25).
    id: 'unbound-passphrase-key',
    targets: new Set(['client']),
    only: /^client\/app\.js$/,
    re: /\bderiveAesGcmKey\b/g,
    message: 'The dashboard must derive passphrase keys from the connection (deriveLinkSecret/deriveTransferKey), not from the transfer id alone.',
  },
  {
    id: 'browser-persistence',
    targets: new Set(['client']),
    re: /\b(localStorage|sessionStorage|indexedDB|openDatabase|CacheStorage|serviceWorker|navigator\.serviceWorker|caches)\b/g,
    message: 'Browser persistence API found (violates zero-memory posture).',
  },
  {
    // Browsers write what was typed, ticked or chosen to the disk, names of files included, for
    // their suggestions and for a tab opened again, and bring it back at Back, unless the form a
    // control belongs to says not to, and a field of one line says so itself as well. What is
    // typed into a password field they offer to save whatever it says.
    id: 'control-kept-by-browser',
    targets: new Set(['client']),
    re: /<(?:input|select|textarea)\b(?![^>]*\sform="(?:nothing-kept|alone-[\w-]+)")|<input\b(?=[^>]*\stype="(?:text|search)")(?![^>]*\sautocomplete="off")|<input\b(?=[^>]*\stype="password")|createElement\(['"](?:input|select|textarea)['"]\)(?![\s\S]{0,400}?'(?:nothing-kept|alone-[\w-]+)')/g,
    message: 'Every control needs form="nothing-kept" or a form of its own, a field of one line autocomplete="off" too, and none is a password field.',
  },
  {
    // Chrome asks Google what the fields of a page are for, form by form, and of the fields
    // without one as if they were one (Stage 54). It leaves a search alone: a form with the
    // address of one and, in its newest versions, no more than one field to type in. The
    // layout gate looks whether each field is really alone in its form.
    id: 'form-asked-about',
    targets: new Set(['client']),
    re: /<form\b(?! id="(?:nothing-kept|alone-[\w-]+)" action="\/search" method="dialog" autocomplete="off" hidden>)|<(?:textarea|input\b(?=[^>]*\stype="(?:text|search)"))\b(?![^>]*\sid="([\w-]+)"[^>]*\sform="alone-\1")|createElement\(['"]textarea['"]\)(?![\s\S]{0,400}?'alone-[\w-]+')/g,
    message: 'Chrome asks Google about it: each field to type in needs a form of its own, #alone-<its id>, and every form action="/search".',
  },
  {
    // Edge sends what is typed to Microsoft for its suggestions unless the page says not to.
    id: 'words-suggested-by-a-service',
    targets: new Set(['client']),
    only: /^client\/index\.html$/,
    re: /<html\b(?![^>]*\swritingsuggestions="false")/g,
    message: 'What is typed must not go to a service that suggests words: <html writingsuggestions="false">.',
  },
  {
    id: 'words-read-to-spelling-service',
    targets: new Set(['client']),
    re: /<(?:textarea|input\b(?=[^>]*\stype="(?:text|search)"))\b(?![^>]*\sspellcheck="false")/g,
    message: 'What is typed must not go to a spelling service of the browser: spellcheck="false".',
  },
  {
    // Whoever delivers the site keeps a list of the addresses it was asked for, Cloudflare for a
    // month, each with the visitor's IP address (Stage 56). So nothing that names a room, a
    // connection or what is sent goes into one: what a link says belongs behind the '#', and a
    // ticket for the relay among the protocols of its socket. A page may ask for its language,
    // and a script for another attempt; "invariant" is in the text of React's errors.
    id: 'said-in-an-address',
    targets: new Set(['client']),
    only: /^client\/(?!test\/)/,
    re: /\bsearchParams\.(?:set|append)\((?!'lang',)|\.search\s*=(?!=|\s*'')|[?&](?!(?:attempt|invariant)=)\w+=(?:\$\{|['"`]\s*\+)/g,
    message: 'Hosts write addresses down: put it behind the "#" of a link, or into what is sent over the socket.',
  },
  {
    id: 'server-disk-write',
    targets: new Set(['server']),
    re: /\b(writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream|mkdirSync|mkdir|mkdtempSync|mkdtemp|renameSync|rename|unlinkSync|unlink|rmSync|rm|rmdirSync|rmdir)\b/g,
    message: 'Potential disk write API found in server code (should remain RAM-only).',
  },
  {
    // Each room lives in the Durable Object's memory only. Its storage, the cache and every
    // storage binding (KV, D1, R2, queues and the like) stay unused.
    id: 'cloudflare-storage',
    targets: new Set(['cloudflare']),
    re: /\.storage\b|\bcaches\b|"(?:kv_namespaces|d1_databases|r2_buckets|queues|vectorize|hyperdrive|analytics_engine_datasets|workflows|send_email)"/g,
    message: 'Cloudflare storage found (the Worker and its Durable Object must keep nothing).',
  },
  {
    id: 'server-fs-promises-write',
    targets: new Set(['server']),
    re: /\bfs\.promises\.(writeFile|appendFile|mkdir|mkdtemp|rename|unlink|rm|rmdir)\b/g,
    message: 'Potential fs.promises disk write API found in server code (should remain RAM-only).',
  },
];

function scanFile(filePath, targetName, relPath) {
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch {
    return [];
  }

  const hits = [];
  for (const rule of RULES) {
    if (!rule.targets.has(targetName)) continue;
    if (rule.only && !rule.only.test(String(relPath || '').split(path.sep).join('/'))) continue;
    rule.re.lastIndex = 0;
    const m = rule.re.exec(text);
    if (!m) continue;
    hits.push({
      ruleId: rule.id,
      message: rule.message,
      match: m[0],
    });
  }
  return hits;
}

function main() {
  const findings = [];

  for (const t of TARGETS) {
    const files = [];
    walk(t.dir, files);

    for (const filePath of files) {
      const rel = path.relative(ROOT, filePath);
      if (Array.isArray(t.ignoreRelPrefixes) && t.ignoreRelPrefixes.some((prefix) => rel.startsWith(prefix))) {
        continue;
      }
      const hits = scanFile(filePath, t.name, rel);
      for (const h of hits) {
        findings.push({ file: rel, ...h });
      }
    }
  }

  if (findings.length === 0) {
    process.stdout.write('zero-memory scan: OK\n');
    process.exit(0);
  }

  process.stderr.write('zero-memory scan: FAIL\n');
  for (const f of findings) {
    process.stderr.write(`- ${f.file}: ${f.ruleId} (${f.match}) — ${f.message}\n`);
  }
  process.exit(1);
}

main();
