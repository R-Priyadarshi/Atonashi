'use strict';

// Test-only (Stage 42). Every text a page puts on screen while a suite runs, with a hint of
// where it was, for `scripts/lang-check.cjs` to look up in each translation. On only when
// E2E_TEXT_PROBE names the file to write; the suites run as they always do otherwise.
// Since Stage 54 also which of them a browser's own translator would read, for the same check
// to find any with the name of a file in it.

const fs = require('node:fs');

const FILE = process.env.E2E_TEXT_PROBE || '';
const seen = new Map(); // text -> where it was first seen
const data = new Set(); // texts kept as they are (translate="no"): names, codes, messages
const bare = new Set(); // texts seen where a browser's translator reads (outside class notranslate)

// Runs in the page before its own scripts. Mirrors what client/i18n.js translates.
function collectTexts() {
  const ATTRIBUTES = ['title', 'aria-label', 'placeholder', 'alt', 'aria-description'];
  const SKIP = '[translate="no"], script, style, noscript';
  const found = new Map();
  const open = new Set();
  const where = (el) => {
    const parts = [];
    for (let at = el; at && at.nodeType === 1 && parts.length < 3; at = at.parentElement) {
      parts.unshift(at.id ? `#${at.id}` : `${at.localName}${at.classList[0] ? `.${at.classList[0]}` : ''}`);
      if (at.id) break;
    }
    return parts.join(' > ');
  };
  const kept = new Set();
  const take = (text, el, attribute = '') => {
    const value = String(text || '').trim();
    // A text already translated is left out: this observer runs before the page's own, so it
    // has seen the English first.
    if (!/[A-Za-z]/.test(value) || /[\u0900-\u097F]/.test(value)) return;
    if (!found.has(value)) found.set(value, `${where(el)}${attribute ? ` @${attribute}` : ''}`);
    if (!el.closest('.notranslate')) open.add(value);
  };
  const visit = (node) => {
    if (node.nodeType === 3) {
      const el = node.parentElement;
      if (el && el.localName === 'textarea') return;
      if (el && !el.closest(SKIP)) take(node.nodeValue, el);
      else if (el && el.closest('[translate="no"]') && /[A-Za-z]/.test(node.nodeValue)) kept.add(node.nodeValue.trim());
      return;
    }
    if (node.nodeType === 1 && node.closest('[translate="no"]')) {
      if (/[A-Za-z]/.test(node.textContent)) kept.add(node.textContent.trim());
      return;
    }
    if (node.nodeType !== 1 || node.closest(SKIP)) return;
    for (const name of ATTRIBUTES) if (node.hasAttribute(name)) take(node.getAttribute(name), node, name);
    for (const child of node.childNodes) visit(child);
  };
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'characterData') visit(record.target);
      else if (record.type === 'childList') record.addedNodes.forEach(visit);
      else if (!record.target.closest(SKIP)) take(record.target.getAttribute(record.attributeName), record.target, record.attributeName);
    }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
  document.addEventListener('DOMContentLoaded', () => visit(document.documentElement));
  const flush = () => {
    if ((!found.size && !kept.size) || typeof window.__atonashiTextSeen !== 'function') return;
    window.__atonashiTextSeen([...found], [...kept], [...open]);
    found.clear();
    kept.clear();
    open.clear();
  };
  setInterval(flush, 250);
  window.addEventListener('pagehide', flush);
}

async function attachTextProbe(context) {
  if (!FILE) return;
  await context.exposeBinding('__atonashiTextSeen', (_source, pairs, names, open) => {
    for (const [text, where] of pairs) if (!seen.has(text)) seen.set(text, where);
    for (const name of names) if (name) data.add(name);
    for (const text of open) bare.add(text);
  });
  await context.addInitScript(collectTexts);
}

function writeTextProbe() {
  if (!FILE) return;
  let earlier = { texts: {}, data: [], bare: [] };
  try { earlier = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  for (const [text, where] of seen) if (!(text in earlier.texts)) earlier.texts[text] = where;
  earlier.data = [...new Set([...earlier.data, ...data])];
  earlier.bare = [...new Set([...earlier.bare, ...bare])];
  fs.writeFileSync(FILE, `${JSON.stringify(earlier, null, 1)}\n`);
}

module.exports = { attachTextProbe, writeTextProbe };
