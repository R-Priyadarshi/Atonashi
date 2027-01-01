/* eslint-disable no-console */

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright-core');
const { atAPersonsPace, letWorkletsRun, photoOfPaper, settled } = require('./browsers.cjs');

const ROOT = path.join(__dirname, '..');
const VIEWPORTS = [320, 360, 390, 430, 768];
// Tablet and laptop widths: the landing page only. Between 900 and 1279px it once squeezed
// its cards until text overlapped, and nothing here looked at those widths.
const LANDING_WIDE_VIEWPORTS = [900, 1024, 1180, 1280, 1440];
// Two columns of cards, from their narrowest on.
const DASHBOARD_WIDE_VIEWPORTS = [861, 1024, 1440];
// Stage 52: what the shared page has to fit, and a call beside it or beside another's screen:
// phones upright and held sideways, tablets both ways round, and computers.
const SHARED_VIEWPORTS = [
  [320, 568], [360, 740], [390, 664], [430, 932], [568, 320], [667, 331], [844, 390], [932, 430],
  [768, 1024], [820, 1180], [1024, 768], [1180, 820], [1024, 640], [1280, 800], [1440, 900], [1920, 1080],
];
const SCREENSHOTS = /^(1|true)$/i.test(process.env.E2E_MOBILE_SCREENSHOTS || '');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

function waitForReady(url, timeoutMs = 10_000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const request = http.get(url, (response) => {
        response.resume();
        if (response.statusCode === 200) {
          resolve();
          return;
        }
        retry();
      });
      request.on('error', retry);
    };
    const retry = () => {
      if (Date.now() - startedAt >= timeoutMs) {
        reject(new Error(`Timed out waiting for ${url}`));
        return;
      }
      setTimeout(attempt, 100);
    };
    attempt();
  });
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const chromePath = candidates.find((candidate) => fs.existsSync(candidate));
  if (!chromePath) throw new Error('Chrome/Chromium not found. Set CHROME_PATH.');
  return chromePath;
}

async function readLayout(page, mode) {
  return page.evaluate((pageMode) => {
    const tolerance = 1;
    const visible = (element) => {
      if (element.closest('details:not([open]) > :not(summary)')) return false;
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== 'none'
        && style.visibility !== 'hidden'
        && Number(style.opacity) !== 0
        && rect.width > 0
        && rect.height > 0;
    };
    const describe = (element) => {
      const label = element.getAttribute('aria-label')
        || element.id
        || String(element.className || '').trim()
        || element.tagName.toLowerCase();
      return label.replace(/\s+/g, ' ').slice(0, 100);
    };
    const viewportWidth = window.innerWidth;
    const outOfBounds = [...document.querySelectorAll('body *')]
      .filter(visible)
      .filter((element) => !element.closest('[aria-hidden="true"]'))
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.left < -tolerance || rect.right > viewportWidth + tolerance;
      })
      .map(describe);
    // A name in the comparison's running list is as tall as its words: in the overview it is a full tap.
    const shortTargets = [...document.querySelectorAll('button, a[href], details > summary')]
      .filter((element) => visible(element) && !element.closest('.compare-all dd'))
      .filter((element) => element.getBoundingClientRect().height < 43.5)
      .map((element) => `${describe(element)} (${element.getBoundingClientRect().height.toFixed(1)}px)`);

    const overlapPairs = [];
    const checkSiblingOverlaps = (selector) => {
      const parent = document.querySelector(selector);
      if (!parent || !visible(parent)) return;
      // A modal dialog (Stage 40), or a view that covers the page as one (Stage 45, Stage 52),
      // sits over the page by design, not beside its siblings; so does a call, docked at the
      // window's foot with room kept for it at the page's end (Stage 46), and its last word
      // (Stage 53). What is inside each is checked like the rest. The button to what has arrived
      // out of sight (Stage 50) is over the page until it has been used, and its place is checked
      // where an offer is. A question lies over the head of the shared page until it is answered
      // (Stage 52).
      const children = [...parent.children].filter((child) => visible(child) && !child.matches(':modal, [aria-modal="true"], #board-view, #board-question, #call-view, #call-over, #way-there'));
      for (let first = 0; first < children.length; first += 1) {
        for (let second = first + 1; second < children.length; second += 1) {
          const a = children[first].getBoundingClientRect();
          const b = children[second].getBoundingClientRect();
          const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (overlapX > tolerance && overlapY > tolerance) {
            overlapPairs.push(`${describe(children[first])} <> ${describe(children[second])}`);
          }
        }
      }
    };

    if (pageMode === 'landing') {
      checkSiblingOverlaps('#landing-react-root main');
    } else {
      for (const selector of [
        '.topbar',
        '.shell',
        '.stepper',
        '.stage-connect',
        '.invite-grid',
        '.transfer-grid',
        '#transfers',
        '.advanced-body',
        '.sheet[open] .sheet-head',
        '.sheet[open] .sheet-tools',
        '.sheet[open] .segmented',
        '.sheet[open] .sheet-foot',
        '#call-view',
        '#call-over',
        '.call-actions',
        '.board-frame',
        '.board-extra',
        '.board-ways',
        '.board-tools',
        '#board-question',
        '.screen-view-bar',
      ]) {
        checkSiblingOverlaps(selector);
      }
      for (const row of document.querySelectorAll('#transfers .transfer, .card .actions, .card .field-row')) {
        if (!visible(row)) continue;
        const children = [...row.children].filter(visible);
        for (let first = 0; first < children.length; first += 1) {
          for (let second = first + 1; second < children.length; second += 1) {
            const a = children[first].getBoundingClientRect();
            const b = children[second].getBoundingClientRect();
            const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (overlapX > tolerance && overlapY > tolerance) {
              overlapPairs.push(`${describe(children[first])} <> ${describe(children[second])}`);
            }
          }
        }
      }
    }

    const clipped = [];
    if (pageMode === 'dashboard') {
      for (const selector of [
        '.topbar',
        '.shell',
        '.stepper',
        '#host-card',
        '#join-card',
        '#invite-card',
        '#security-card',
        '#receive-card',
        '#send-card',
        '#live-card',
        '#sealed-card',
        '#light-card',
        '#live-soon',
        '#transfers-card',
        '.advanced',
      ]) {
        const element = document.querySelector(selector);
        if (element && visible(element) && element.scrollWidth > element.clientWidth + tolerance) {
          clipped.push(`${selector} (${element.clientWidth}/${element.scrollWidth})`);
        }
      }
      // The overall line clips what does not fit beside its label: nothing may be cut off.
      for (const element of document.querySelectorAll('.overall-text')) {
        if (visible(element) && element.scrollWidth > element.clientWidth + tolerance) {
          clipped.push(`overall line cut off (${element.clientWidth}/${element.scrollWidth}): ${(element.textContent || '').trim().slice(0, 40)}`);
        }
      }
      // Text squeezed into a sliver reads one letter per line: that is a
      // layout failure even though nothing technically overflows.
      for (const element of document.querySelectorAll(
        '.guide-title, .card-title, .card-copy, .transfer-title, .transfer-status, .choice strong, .conn-label, .overall-line'
      )) {
        if (!visible(element)) continue;
        const text = (element.textContent || '').trim();
        if (text.length < 8) continue;
        const rect = element.getBoundingClientRect();
        const lineHeight = parseFloat(getComputedStyle(element).lineHeight) || 20;
        const lines = rect.height / lineHeight;
        if (rect.width < 120 && lines > 3.2) {
          clipped.push(`squeezed text (${Math.round(rect.width)}px wide, ${Math.round(lines)} lines): ${text.slice(0, 40)}`);
        }
      }
    }

    // Stage 53: words that the box around them cuts off, without the three dots that say so, and
    // an example in an empty field that does not fit it. What is being typed or drawn just now
    // is not looked at.
    const pen = document.createElement('canvas').getContext('2d');
    for (const element of document.querySelectorAll('body *')) {
      if (!visible(element)) continue;
      if (element.matches('input[placeholder]') && !element.value) {
        const style = getComputedStyle(element);
        pen.font = style.font;
        const room = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const wide = pen.measureText(element.placeholder).width + (parseFloat(style.letterSpacing) || 0) * element.placeholder.length;
        if (wide > room + tolerance) clipped.push(`example cut off (${Math.round(room)}/${Math.round(wide)}): ${element.placeholder}`);
        continue;
      }
      // The dot between two parts of a line is meant to go where the line breaks there.
      const words = [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && /[\p{L}\p{N}]/u.test(node.data));
      if (words.length === 0) continue;
      let box = element;
      while (box && getComputedStyle(box).overflowX === 'visible') box = box.parentElement;
      if (!box || box.getBoundingClientRect().width <= 1) continue;
      const { overflowX, textOverflow } = getComputedStyle(box);
      if (/auto|scroll/.test(overflowX) || textOverflow === 'ellipsis') continue;
      if ([element, box].some((one) => one.getAnimations().length > 0)) continue;
      const edge = box.getBoundingClientRect();
      const range = document.createRange();
      for (const node of words) {
        range.selectNodeContents(node);
        if ([...range.getClientRects()].some((part) => part.width > 0 && (part.right > edge.right + tolerance || part.left < edge.left - tolerance))) {
          clipped.push(`words cut off by ${describe(box)}: ${node.data.trim().slice(0, 40)}`);
        }
      }
    }

    // An iPhone zooms into the page at the first tap on a field with letters under 16px, and any
    // phone at two quick taps on what does not say that it takes them.
    const zooms = [...document.querySelectorAll('a, button, label, summary, input, select, textarea')]
      .filter(visible)
      .filter((element) => {
        const { fontSize, touchAction } = getComputedStyle(element);
        return touchAction === 'auto'
          || (element.matches('select, textarea, [type="text"], [type="search"]') && parseFloat(fontSize) < 16);
      })
      .map(describe);

    // Stage 54: Chrome asks Google about every form but a search, which has the address of one and,
    // in its newest versions, no more than one field to type in.
    const typedInto = 'textarea, [type="text"], [type="search"]';
    const asked = [...document.querySelectorAll('input, select, textarea')]
      .filter((element) => !element.form
        || new URL(element.form.action).pathname !== '/search'
        || (element.matches(typedInto) && [...element.form.elements].filter((other) => other.matches(typedInto)).length > 1))
      .map(describe);

    return {
      viewportWidth,
      documentWidth: document.documentElement.scrollWidth,
      outOfBounds: [...new Set(outOfBounds)],
      shortTargets: [...new Set(shortTargets)],
      zooms: [...new Set(zooms)],
      asked,
      overlapPairs: [...new Set(overlapPairs)],
      clipped,
    };
  }, mode);
}

// The landing page's HTML is in index.html from the start. It works once its script has taken
// it over and marked the root (premium-dashboard/src/embed.jsx).
const LANDING_READY = '#landing-react-root[data-ready]';

// Runs in the page before anything else does: a record of when the landing page was ready and
// when the intro was gone. The browser stays an automated one, as a search engine's is: it is
// shown what a person is shown.
function watchVisit() {
  const visit = { readyAt: 0, doneAt: 0 };
  window.__visit = visit;
  let pending = false;
  const observer = new MutationObserver(() => markReady());
  function markReady() {
    if (pending || document.readyState !== 'complete' || !document.querySelector('#landing-react-root[data-ready]')) return;
    pending = true;
    observer.disconnect();
    document.fonts.ready.then(() => { visit.readyAt = performance.now(); });
  }
  window.addEventListener('load', markReady);
  observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-ready'] });
  window.addEventListener('atonashi:preloader-complete', () => { visit.doneAt = performance.now(); });
}

// The landing page is in front and works: its script has taken over the HTML.
async function waitForLanding(page) {
  await page.locator(LANDING_READY).waitFor({ state: 'attached' });
  await page.locator('#hero h1').waitFor({ state: 'visible' });
}

async function landingWorks(page) {
  if ((await page.locator(LANDING_READY).count()) !== 1) return false;
  return page.locator('#hero h1').isVisible();
}

const LANDING_SCRIPT = '**/landing-react/landing-react.js*';

// Holds the landing page's script back until the returned function is called. The intro is
// the loading screen, so it stays up for exactly that long, and what it looks like can be
// checked without racing the moment it opens by itself.
async function holdLanding(page) {
  let release;
  const released = new Promise((resolve) => { release = resolve; });
  await page.route(LANDING_SCRIPT, async (route) => {
    await released;
    await route.continue().catch(() => {});
  });
  return release;
}

// Every address a page asked for. A page loads nothing from another site: no font, no
// script, no beacon.
function watchRequests(page, baseUrl) {
  const seen = [];
  page.on('request', (request) => seen.push(request.url()));
  return {
    paths: () => seen.filter((url) => url.startsWith(baseUrl)).map((url) => url.slice(baseUrl.length - 1)),
    outside: () => seen.filter((url) => !url.startsWith(baseUrl) && !/^(data|blob):/.test(url)),
  };
}

// The site serves two font families itself. A weight that has no file is faked by the
// browser from another weight, which smears small text. Looks at all text, shown or not.
async function readFontProblems(page) {
  return page.evaluate(() => {
    const served = new Map();
    for (const face of document.fonts) {
      const family = face.family.replace(/["']/g, '');
      const [low, high = low] = String(face.weight).split(' ').map(Number);
      if (!served.has(family)) served.set(family, []);
      served.get(family).push([low, high]);
    }
    const problems = new Set();
    for (const family of ['Sora', 'IBM Plex Mono']) {
      if (!served.has(family)) problems.add(`${family} is not served`);
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || !node.textContent.trim() || parent.closest('noscript, script, style')) continue;
      const style = getComputedStyle(parent);
      const family = style.fontFamily.split(',')[0].replace(/["']/g, '').trim();
      const ranges = served.get(family);
      if (!ranges) continue;
      const weight = Number(style.fontWeight);
      if (!ranges.some(([low, high]) => weight >= low && weight <= high)) {
        problems.add(`${family} at weight ${weight} has no file: "${node.textContent.trim().slice(0, 30)}"`);
      }
    }
    return [...problems];
  });
}

// The two devices of the landing page's example: a computer and a phone.
const COMPUTER = '#hero .scene-device[data-kind="computer"]';
const PHONE = '#hero .scene-device[data-kind="phone"]';

// An entry of the guide: open, in sight under the bar, marked, and where the page goes on from.
async function assertShownInGuide(page, id, label) {
  const look = (entry) => {
    const el = document.getElementById(entry);
    const { top, bottom } = el.getBoundingClientRect();
    const under = document.querySelector('.landing-nav-surface').getBoundingClientRect().bottom;
    return document.activeElement === el && el.hasAttribute('data-found') && el.checkVisibility() && top >= under - 1 && bottom <= window.innerHeight + 1;
  };
  await page.waitForFunction(look, id, { timeout: 8_000 }).catch(() => { throw new Error(`${label}: ${id} is not shown`); });
}

// Stage 53: everything it does, by name and in whole rows, and the same names again in the
// comparison. Each leads to its entry in the guide, which opens there and says which one it is; the
// address and the way back stay as they were.
async function assertOverview(page, label) {
  const overview = await page.evaluate(() => {
    const names = (links, name) => [...document.querySelectorAll(links)].map((link) => [name(link).textContent, link.hash]);
    const all = names('.index-list a', (link) => link.querySelector('strong'));
    return {
      groups: [...document.querySelectorAll('.index-list')].map((list) => list.children.length),
      twice: all.filter(([name], i) => all.findIndex(([other]) => other === name) !== i),
      nowhere: all.filter(([, to]) => !document.querySelector(`#how-full-guide .how-manual-card ${to}`)),
      same: JSON.stringify(all) === JSON.stringify(names('.compare-all dd a', (link) => link)),
    };
  });
  assert.deepStrictEqual(overview, { groups: [12, 12, 12, 12, 12, 6], twice: [], nowhere: [], same: true }, `${label}: the overview`);

  const state = () => page.evaluate(() => ({ address: window.location.href, back: window.history.length }));
  const before = await state();
  for (const [links, nth] of [['.index-list a', 7], ['.compare-all dd a', 60]]) {
    const link = page.locator(links).nth(nth);
    // On a phone the comparison's last names are folded away.
    if (!(await link.isVisible())) continue;
    await link.click();
    const id = (await link.getAttribute('href')).slice(1);
    await assertShownInGuide(page, id, `${label}: its name pressed`);
    assert.deepStrictEqual(await state(), before, `${label}: the address after a name was pressed`);
    assert.strictEqual(await page.locator('.how-manual-card[open]').count(), 1, `${label}: the chapters opened with ${id}`);
    await page.evaluate(() => { for (const part of document.querySelectorAll('#how-full-guide, .how-manual-card')) part.open = false; });
  }
}

// What the landing page is made of: three steps on the first screens, the long guide folded
// away until it is asked for, and an example that moves only while it can be seen.
async function assertLandingContent(page, label, { example = false } = {}) {
  await assertVisible(page, ['#hero .scene', COMPUTER, PHONE, ...['message', 'call', 'hold', 'room', 'screen', 'board', 'scan', 'print', 'light', 'everyone'].map((of) => `.live-picture[data-of="${of}"]`), '.how-intro', '.how-know-grid', '.privacy-groups', '.privacy-limits'], label);
  assert.strictEqual(await page.locator('.privacy-group').count(), 3, `${label}: three groups of promises`);
  assert.deepStrictEqual(
    await page.locator('.privacy-group .fact-lines').evaluateAll((lists) => lists.map((list) => list.children.length % 2)),
    [0, 0, 0],
    `${label}: a promise without one beside it`,
  );
  assert.deepStrictEqual(
    await page.evaluate(() => [['.compare-all .fact-lines-three', 3], ['.how-fixes', 4]].map(([list, across]) => document.querySelector(list).children.length % across)),
    [0, 0],
    `${label}: a row that is not full`,
  );
  // What wraps on the button of the walkie-talkie is under the thumb.
  assert.deepStrictEqual(
    await page.locator('.hold-key > span').evaluateAll((texts) => texts.map((text) => {
      const range = document.createRange();
      range.selectNodeContents(text);
      return new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size;
    })),
    [1, 1],
    `${label}: the words on the walkie-talkie's button do not fit one line`,
  );
  assert.strictEqual(await page.locator('.how-steps-three .how-step-card').count(), 3, `${label}: three steps`);
  assert.strictEqual(await page.locator('#how-full-guide').evaluate((el) => el.open), false, `${label}: the full guide starts folded`);
  await assertHidden(page, ['.how-guide-body', '.how-manual-card', '.how-fixes', '.how-glossary'], label);
  await assertOverview(page, label);
  assert.strictEqual(
    await page.locator('#hero .scene').getAttribute('role'),
    'img',
    `${label}: the example is one picture to a screen reader`,
  );

  // The two stand level, one line reaches from the first to the second at the middle of both,
  // and both show the same security code: that is what the headline says.
  const joined = await page.evaluate((devices) => {
    const [first, second] = devices.map((device) => document.querySelector(device));
    const [a, b, line] = [first, second, document.querySelector('#hero .scene-way')].map((el) => el.getBoundingClientRect());
    const middle = (box) => (box.top + box.bottom) / 2;
    return {
      off: [a.top - b.top, a.bottom - b.bottom, a.width - b.width, middle(line) - middle(a), line.left - a.right, line.right - b.left].map((px) => Math.abs(Math.round(px))),
      codes: [first, second].map((device) => device.querySelector('.scene-code b').textContent),
    };
  }, [COMPUTER, PHONE]);
  assert.deepStrictEqual(joined.off, [0, 0, 0, 0, 0, 0], `${label}: the two devices or the line between them are out of place`);
  assert(joined.codes[0].length > 7 && joined.codes[0] === joined.codes[1], `${label}: the security codes of the example: ${joined.codes}`);

  // Its scenes lie on one another: choosing one shows it on both screens and moves nothing.
  const scenes = () => page.evaluate((devices) => ({
    on: devices.map((device) => [...document.querySelectorAll(`${device} .scene-act`)].map((act) => act.hasAttribute('data-on'))),
    pressed: [...document.querySelectorAll('#hero .scene-picks button')].map((button) => button.getAttribute('aria-pressed') === 'true'),
    size: devices.map((device) => document.querySelector(device).offsetHeight),
    cut: [...document.querySelectorAll('#hero .scene-act[data-on] :is(.page[data-shared], .scene-tools)')].filter((el) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1).map((el) => el.className),
    name: document.querySelector('#hero .scene').getAttribute('aria-label'),
  }), [COMPUTER, PHONE]);
  const names = new Set();
  let size = null;
  for (const pick of [1, 2, 3, 4, 0]) {
    // eslint-disable-next-line no-await-in-loop
    await page.locator('#hero .scene-picks button').nth(pick).click();
    // eslint-disable-next-line no-await-in-loop
    const now = await scenes();
    const only = [0, 1, 2, 3, 4].map((i) => i === pick);
    assert.deepStrictEqual([now.on, now.pressed], [[only, only], only], `${label}: the example's scene ${pick}`);
    size = size || now.size;
    assert.deepStrictEqual(now.size, size, `${label}: the example's screens change size with scene ${pick}`);
    assert.deepStrictEqual(now.cut, [], `${label}: what two people put on one page is cut off`);
    names.add(now.name);
  }
  assert.strictEqual(names.size, 5, `${label}: the example's scenes are not told apart to a screen reader`);

  if (example) {
    const line = () => page.locator(`${COMPUTER} .scene-progress p span`).textContent();
    // The example runs for 10 s and then rests 3.5 s on its last frame, so a shorter look
    // than that rest can miss a change, or see none for the wrong reason.
    const changesWithin = async (ms) => {
      const before = await line();
      const until = Date.now() + ms;
      while (Date.now() < until) {
        await page.waitForTimeout(250);
        if ((await line()) !== before) return true;
      }
      return false;
    };
    // Brought into view, not just the top of the page: on a phone the example starts near the
    // bottom of the first screen, and where wider fonts push it lower, too little of it shows
    // there for it to play.
    await page.evaluate(() => document.querySelector('#hero .scene').scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.waitForTimeout(300);
    assert.strictEqual(await changesWithin(4_500), true, `${label}: the example does not move while it is on screen`);
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    await page.waitForTimeout(400);
    assert.strictEqual(await changesWithin(4_500), false, `${label}: the example keeps running after it was scrolled away`);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForTimeout(300);
  }

  // Stage 53: on a phone the long lists open with three facts each and a button for the rest,
  // which stands nearer to its own list than to what comes after it.
  const folds = await page.evaluate(() => [...document.querySelectorAll('.fact-toggle')].map((button) => {
    const list = document.getElementById(button.getAttribute('aria-controls'));
    const shown = () => [...list.children].filter((fact) => fact.getClientRects().length > 0).length;
    const seen = button.getClientRects().length > 0;
    const before = shown();
    const label = button.textContent;
    if (seen) button.click();
    return { seen, before, label, all: list.children.length };
  }));
  assert.deepStrictEqual(folds.map((fold) => fold.label), [8, 10, 10, 6].map((count) => `Show all ${count}`), `${label}: the lists that fold`);
  const phone = await page.evaluate(() => window.innerWidth < 700);
  assert(folds.every((fold) => fold.seen === phone && fold.before === (phone ? 3 : fold.all)), `${label}: folded lists ${JSON.stringify(folds)}`);
  if (phone) {
    await page.waitForFunction(() => [...document.querySelectorAll('.fact-toggle')].every((button) => button.textContent === 'Show fewer' && button.getAttribute('aria-expanded') === 'true'));
    assert.strictEqual(await page.locator('.fact-lines[data-folded]').count(), 0, `${label}: every list is open`);
  }

  // The full guide, opened from its button: every step and chapter is there and fits.
  await page.locator('#how-to-use').getByRole('button', { name: 'Read the full guide' }).click();
  await page.waitForFunction(() => document.querySelector('#how-full-guide').open === true);
  await assertVisible(page, ['.how-guide-body', '#how-quick-start', '.how-manual-card', '.how-fixes', '.how-glossary'], `${label} guide open`);
  assert.strictEqual(await page.locator('.how-guide-body .how-steps .how-step-card').count(), 7, `${label}: seven steps in the guide`);
  assert.strictEqual(await page.locator('.how-manual-card').count(), 13, `${label}: thirteen chapters in the guide`);
  assert.strictEqual(await page.locator('.how-manual-card[open]').count(), 0, `${label}: chapters start folded`);
  assert.strictEqual(await page.locator('.how-fixes > div').count(), 16, `${label}: sixteen fixes in the guide`);
  // Left with everything open, so that the caller's checks of the layout cover all of it.
  await page.evaluate(() => { for (const part of document.querySelectorAll('#landing-react-root details')) part.open = true; });
}

// Text that leaves the card it sits in, or is squeezed into a sliver one word wide, is a
// layout failure the checks above do not see: nothing overflows the page. Works on
// geometry alone, so sections that have not faded in yet are covered too.
// Stage 48: the landing page's bar is one row, and no button in it breaks a word; where the
// name and the buttons do not both fit, the name gives way.
async function assertLandingBar(page, label) {
  const bar = await page.evaluate(() => {
    // Of the text alone: the box of an element inside the button starts higher than its words.
    const lines = (el) => {
      const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      const tops = new Set();
      while (words.nextNode()) {
        range.selectNodeContents(words.currentNode);
        Array.from(range.getClientRects()).filter((b) => b.width > 0).forEach((b) => tops.add(Math.round(b.top)));
      }
      return tops.size;
    };
    const surface = document.querySelector('.landing-nav-surface');
    const row = surface.firstElementChild;
    const { paddingTop, paddingBottom } = getComputedStyle(row);
    const buttons = Array.from(surface.querySelectorAll('.landing-button')).filter((b) => b.getClientRects().length);
    return {
      broken: buttons.filter((b) => lines(b) > 1).map((b) => b.innerText.trim()),
      row: Math.round(row.getBoundingClientRect().height - parseFloat(paddingTop) - parseFloat(paddingBottom)),
      wider: surface.scrollWidth > surface.clientWidth,
    };
  });
  assert(!bar.broken.length && bar.row <= 48 && !bar.wider, `${label}: the bar: ${JSON.stringify(bar)}`);
}

async function readLandingText(page) {
  return page.evaluate(() => {
    const root = document.querySelector('#landing-react-root');
    const alpha = (color) => {
      const match = /rgba?\(([^)]+)\)/.exec(color || '');
      if (!match) return 0;
      const parts = match[1].split(/[ ,/]+/).filter(Boolean);
      return parts.length >= 4 ? parseFloat(parts[3]) : 1;
    };
    const problems = [];
    for (const element of root.querySelectorAll('*')) {
      if (element.closest('svg')) continue;
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const rects = [];
      for (const node of element.childNodes) {
        if (node.nodeType !== 3 || !node.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) if (rect.width > 0.5 && rect.height > 0.5) rects.push(rect);
      }
      if (rects.length === 0) continue;
      const left = Math.min(...rects.map((rect) => rect.left));
      const right = Math.max(...rects.map((rect) => rect.right));
      const text = element.textContent.trim().replace(/\s+/g, ' ').slice(0, 40);

      // The nearest ancestor that is drawn as a box: a border, a background or clipping.
      let box = element.parentElement;
      while (box && box !== root) {
        const boxStyle = getComputedStyle(box);
        const drawn = (parseFloat(boxStyle.borderTopWidth) > 0 && alpha(boxStyle.borderTopColor) > 0.02)
          || alpha(boxStyle.backgroundColor) > 0.02
          || boxStyle.backgroundImage !== 'none'
          || boxStyle.overflowX !== 'visible';
        if (drawn) break;
        box = box.parentElement;
      }
      if (box && box !== root) {
        const boxRect = box.getBoundingClientRect();
        const over = Math.max(right - boxRect.right, boxRect.left - left);
        if (over > 1.5) problems.push(`"${text}" leaves its box by ${Math.round(over)}px`);
      }

      const lines = new Set(rects.map((rect) => Math.round(rect.top))).size;
      if (text.length >= 12 && right - left < 64 && lines >= 6) {
        problems.push(`"${text}" is squeezed into ${Math.round(right - left)}px (${lines} lines)`);
      }
    }
    return [...new Set(problems)];
  });
}

const LANDING_SECTIONS = ['#hero', '#everything', '#how-to-use', '#trust', '#compare', '.landing-footer'];

async function runLandingOnly(browser, baseUrl, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  await context.addInitScript(watchVisit);
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  const requests = watchRequests(page, baseUrl);

  try {
    const releaseLanding = await holdLanding(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await assertPreloader(page, width, releaseLanding);
    await page.waitForLoadState('networkidle');
    await waitForLanding(page);
    await page.evaluate(() => document.fonts.ready);
    await assertVisible(page, LANDING_SECTIONS, `landing ${width}px`);

    // Not a touch layout: everything below applies except the 44px touch targets.
    const assertWideLayout = async (label) => {
      const report = await readLayout(page, 'landing');
      assert.strictEqual(report.documentWidth, report.viewportWidth, `${label}: document is ${report.documentWidth}px wide`);
      assert.deepStrictEqual(report.outOfBounds, [], `${label}: elements outside viewport`);
      assert.deepStrictEqual(report.overlapPairs, [], `${label}: sibling collisions`);
      assert.deepStrictEqual(await readLandingText(page), [], `${label}: text outside its card or squeezed`);
    };
    await assertWideLayout(`landing ${width}px`);
    await assertLandingBar(page, `landing ${width}px`);
    await assertLandingContent(page, `landing ${width}px`, { example: width === 1440 });
    await assertWideLayout(`landing ${width}px, everything open`);
    assert.deepStrictEqual(await readFontProblems(page), [], `landing ${width}px: fonts`);
    assert.deepStrictEqual(requests.outside(), [], `landing ${width}px: requests that left the site`);
    assert.deepStrictEqual(consoleErrors, [], `landing ${width}px: console errors`);
    console.log(`PASS landing layout ${width}px`);
  } finally {
    await context.close();
  }
}

// A camera and a microphone, and a screen with a sound, whose pictures move.
function fakeDevices() {
  const picture = (width, height) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    let n = 0;
    setInterval(() => { ctx.fillStyle = `hsl(${(n += 7) % 360} 60% 50%)`; ctx.fillRect(0, 0, width, height); }, 66);
    return canvas.captureStream(15);
  };
  const sound = () => {
    const ctx = new AudioContext({ sinkId: { type: 'none' } });
    const tone = ctx.createOscillator();
    const sink = ctx.createMediaStreamDestination();
    tone.connect(sink);
    tone.start();
    return sink.stream;
  };
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    if (window.__noCamera) throw new DOMException('No camera', 'NotAllowedError');
    if (!(constraints && constraints.video)) {
      const stream = sound();
      [window.__microphone] = stream.getAudioTracks();
      return stream;
    }
    if (window.__cameraInUse) throw new DOMException('Another app has it', 'NotReadableError');
    return picture(640, 480);
  };
  navigator.mediaDevices.getDisplayMedia = async () => {
    const stream = picture(640, 360);
    stream.addTrack(sound().getAudioTracks()[0]);
    return stream;
  };
  // Two cameras, as every phone has them.
  navigator.mediaDevices.enumerateDevices = async () => [{ kind: 'videoinput' }, { kind: 'videoinput' }, { kind: 'audioinput' }];
}

// Stage 52: in a call, the microphone muted in the device's settings and the camera in use by
// another app, which the call says; and both in order again, for the next press on the camera.
async function trouble(device, on) {
  await device.evaluate((muted) => {
    window.__cameraInUse = muted;
    Object.defineProperty(window.__microphone, 'muted', { value: muted, configurable: true });
    window.__microphone.dispatchEvent(new Event(muted ? 'mute' : 'unmute'));
    if (muted) document.querySelector('#call-camera').click();
  }, on);
  await device.waitForFunction((lines) => document.querySelectorAll('#call-notice p').length === lines, on ? 2 : 1, { timeout: 10_000 });
}

function assertLayout(report, label) {
  assert.strictEqual(
    report.documentWidth,
    report.viewportWidth,
    `${label}: document is ${report.documentWidth}px wide in a ${report.viewportWidth}px viewport`,
  );
  assert.deepStrictEqual(report.outOfBounds, [], `${label}: elements outside viewport`);
  assert.deepStrictEqual(report.overlapPairs, [], `${label}: sibling collisions`);
  assert.deepStrictEqual(report.clipped, [], `${label}: clipped critical containers`);
  assert.deepStrictEqual(report.shortTargets, [], `${label}: touch targets below 44px`);
  assert.deepStrictEqual(report.zooms, [], `${label}: a phone would zoom into the page at these`);
  assert.deepStrictEqual(report.asked, [], `${label}: Chrome would ask Google about these`);
}

async function assertVisible(page, selectors, label) {
  for (const selector of selectors) {
    const element = page.locator(selector).first();
    assert(await element.isVisible(), `${label}: ${selector} is missing or hidden`);
  }
}

// `releaseLanding` lets the held landing page through (holdLanding). Until it is called the
// intro has to stay, whatever is clicked: it is the loading screen.
async function assertPreloader(page, width, releaseLanding) {
  const preloader = page.locator('#atonashi-preloader');
  await preloader.waitFor({ state: 'visible', timeout: 10_000 });
  await assertVisible(page, [
    '#atonashi-preloader-enter',
    '#atonashi-preloader-title svg',
    '.atonashi-preloader-tagline',
    '#atonashi-preloader-status',
    '#atonashi-preloader-skip',
  ], `preloader ${width}px`);

  const report = await page.evaluate(() => {
    const tolerance = 1;
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const selectors = [
      '#atonashi-preloader',
      '#atonashi-preloader-enter',
      '#atonashi-preloader-title',
      '.atonashi-preloader-tagline',
      '#atonashi-preloader-status',
      '#atonashi-preloader-skip',
    ];
    const outsideViewport = selectors.filter((selector) => {
      const rect = document.querySelector(selector).getBoundingClientRect();
      return rect.left < -tolerance
        || rect.top < -tolerance
        || rect.right > viewport.width + tolerance
        || rect.bottom > viewport.height + tolerance;
    });
    const rootStyle = getComputedStyle(document.documentElement);
    const bodyStyle = getComputedStyle(document.body);
    return {
      viewport,
      documentWidth: document.documentElement.scrollWidth,
      outsideViewport,
      rootLocked: rootStyle.overflow === 'hidden',
      bodyLocked: bodyStyle.overflow === 'hidden',
      appInert: document.querySelector('main.app').inert,
      appHiddenFromAssistiveTech: document.querySelector('main.app').getAttribute('aria-hidden') === 'true',
    };
  });

  assert.strictEqual(report.documentWidth, report.viewport.width, `preloader ${width}px: horizontal overflow`);
  assert.deepStrictEqual(report.outsideViewport, [], `preloader ${width}px: critical content outside viewport`);
  assert(report.rootLocked && report.bodyLocked, `preloader ${width}px: page scroll is not locked`);
  assert(report.appInert, `preloader ${width}px: application is interactive behind the intro`);
  assert(report.appHiddenFromAssistiveTech, `preloader ${width}px: application is exposed behind the intro`);

  assert.strictEqual(
    await page.locator('#atonashi-preloader-status').textContent(),
    'Loading',
    `preloader ${width}px: status while the page loads`,
  );

  // The intro opens by itself once the landing page is there and it has played. Nobody has
  // to click; a click on the logo or on "Skip intro" only stops it waiting to finish playing.
  // Three ways in, one per width.
  const stillLoading = async (after) => {
    assert.strictEqual(await preloader.isVisible(), true, `preloader ${width}px opened ${after}, onto a page that was not there`);
    assert.strictEqual(await page.locator(LANDING_READY).count(), 0, `preloader ${width}px: the landing page started to work while it was held back`);
  };
  if (width === VIEWPORTS[0]) {
    // Nobody clicks. Long after it has played, it is still there, because the page is not.
    await page.waitForFunction(() => performance.now() > 2_600);
    await stillLoading('by itself');
    releaseLanding();
    await preloader.waitFor({ state: 'hidden', timeout: 8_000 });
    const visit = await page.evaluate(() => window.__visit);
    assert(visit.doneAt >= 1_700, `preloader ${width}px was gone after ${Math.round(visit.doneAt)} ms, before it had played`);
  } else {
    await page.locator(width === VIEWPORTS[1] ? '#atonashi-preloader-enter' : '#atonashi-preloader-skip').click();
    await page.waitForTimeout(300);
    await stillLoading('at a click');
    releaseLanding();
    await preloader.waitFor({ state: 'hidden', timeout: 6_000 });
  }
  assert.strictEqual(await page.locator(LANDING_READY).count(), 1, `preloader ${width}px opened before the landing page worked`);

  const released = await page.evaluate(() => ({
    enabledClass: document.documentElement.classList.contains('atonashi-preloader-enabled'),
    revealingClass: document.documentElement.classList.contains('atonashi-preloader-revealing'),
    appInert: document.querySelector('main.app').inert,
    appAriaHidden: document.querySelector('main.app').hasAttribute('aria-hidden'),
  }));
  assert.deepStrictEqual(released, {
    enabledClass: false,
    revealingClass: false,
    appInert: false,
    appAriaHidden: false,
  }, `preloader ${width}px: page was not fully released`);
}

// The dashboard's bar: up to 860px the brand and every button share the first row and the
// connection pill has the second to itself; wider, it is all one row. Nothing in the pill is
// cut off.
async function readTopBar(page) {
  return page.evaluate(() => {
    const bar = document.querySelector('.topbar');
    const boxes = [...bar.children]
      .filter((el) => el.getClientRects().length)
      .map((el) => el.getBoundingClientRect())
      .sort((a, b) => a.top - b.top);
    let rows = 0;
    let bottom = -Infinity;
    for (const box of boxes) {
      if (box.top >= bottom - 1) rows += 1;
      bottom = Math.max(bottom, box.bottom);
    }
    const cut = [...bar.querySelectorAll('.conn-label, .conn-meta')]
      .filter((el) => el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.textContent);
    return { rows, cut };
  });
}

async function assertTopBar(page, width, label) {
  const { rows, cut } = await readTopBar(page);
  assert.strictEqual(rows, width <= 860 ? 2 : 1, `${label}: the bar has ${rows} rows`);
  assert.deepStrictEqual(cut, [], `${label}: cut off in the bar`);
}

// The cards keep to one grid: each is as wide as the page's column, or half of it where two
// stand side by side, and two side by side start and end level (one above another counts as
// one). The bar's mark stands where they start.
async function assertCardsLevel(page, label) {
  await settled(page);
  const off = await page.evaluate(() => {
    const near = (a, b) => Math.abs(a - b) <= 1;
    const box = (el) => {
      const { left, right, top, bottom } = el.getBoundingClientRect();
      return { name: `#${el.id || el.className}`, left, right, top, bottom };
    };
    const column = box(document.querySelector('#guide'));
    const found = near(box(document.querySelector('.topbar-mark')).left, column.left) ? [] : ['the mark in the bar'];
    const cards = [...document.querySelectorAll('#dashboard-shell .card, .hide-address, #advanced-panel')]
      .map(box).filter((c) => c.bottom > c.top).sort((a, b) => a.top - b.top);
    const rows = [];
    for (const card of cards) {
      const row = rows[rows.length - 1];
      if (row && card.top < row.bottom - 1) {
        row.cards.push(card);
        row.bottom = Math.max(row.bottom, card.bottom);
      } else rows.push({ bottom: card.bottom, cards: [card] });
    }
    for (const { cards: row } of rows) {
      const left = row.filter((c) => near(c.left, column.left));
      const right = row.filter((c) => near(c.right, column.right));
      if (row.length === 1 && left.length && right.length) continue;
      const ends = (side) => [Math.min(...side.map((c) => c.top)), Math.max(...side.map((c) => c.bottom)), side[0] && side[0].right - side[0].left];
      const [a, b] = [ends(left), ends(right)];
      if (left.length + right.length !== row.length || !a.every((end, i) => near(end, b[i]))) {
        found.push(row.map((c) => `${c.name} ${[c.left, c.right, c.top, c.bottom].map(Math.round).join(' ')}`).join(' | '));
      }
    }
    // From a large phone on, a button says what it does in one line, in any font. A device nearby
    // is drawn, and has its name and its kind under each other: each of them is in one line.
    const said = [...document.querySelectorAll('#dashboard-shell .btn, .topbar .btn')]
      .flatMap((button) => (button.matches('.nearby-device') ? [...button.querySelectorAll(':scope > span:not(.drawn-device)')] : button));
    for (const button of window.innerWidth < 430 ? [] : said) {
      if (!button.checkVisibility()) continue;
      const words = document.createRange();
      words.selectNodeContents(button);
      const tops = [...words.getClientRects()].filter((r) => r.width > 1).map((r) => r.top);
      if (Math.max(...tops) - Math.min(...tops) > 8) found.push(`"${button.innerText.trim()}" in more than one line`);
    }
    return cards.length ? found : ['no cards'];
  });
  assert.deepStrictEqual(off, [], `${label}: out of line`);
}

// The link of a note sealed for one day, `daysAgo`.
async function noteFrom(page, baseUrl, daysAgo) {
  const token = await page.evaluate(async (ago) => {
    const [{ makeSealWords }, { sealNote }] = await Promise.all([import('/sealed.js'), import('/sealed-note.js')]);
    return sealNote('a note', makeSealWords(), { days: 1, now: Date.now() - ago * 86_400_000 });
  }, daysAgo);
  return new URL(`#note=${token}`, baseUrl).href;
}

// Stage 50: on a computer the cards stand two by two. With the server there and without it,
// waiting for a device, and with one connected and photos chosen, on both sides.
async function runDashboardWide(browser, baseUrl, width) {
  const label = `dashboard ${width}px`;
  const contexts = [];
  const open = async (address) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    contexts.push(context);
    const page = await context.newPage();
    const errors = collectErrors(page);
    await page.goto(address, { waitUntil: 'domcontentloaded' });
    return { context, page, errors };
  };
  const check = async (page, what) => {
    const report = await readLayout(page, 'dashboard');
    assert.strictEqual(report.documentWidth, report.viewportWidth, `${label}, ${what}: document is ${report.documentWidth}px wide`);
    assert.deepStrictEqual(report.outOfBounds, [], `${label}, ${what}: elements outside viewport`);
    assert.deepStrictEqual(report.overlapPairs, [], `${label}, ${what}: sibling collisions`);
    await assertCardsLevel(page, `${label}, ${what}`);
  };

  try {
    const host = await open(`${baseUrl}?dashboard=1`);
    const { page } = host;
    await assertVisible(page, ['#host-card', '#join-card', '#offline-card', '#sealed-card', '#light-card', '#live-soon'], `${label}, start`);
    await check(page, 'start');
    // The buttons of the two cards that need no room stand on one line, whatever is above them.
    const level = await page.evaluate(() => ['#sealed-card', '#light-card'].map((card) => Math.round(document.querySelector(`${card} .actions`).getBoundingClientRect().top)));
    assert.strictEqual(level[0], level[1], `${label}, start: the buttons of Sealed files and Send by light`);

    const noServer = (value) => page.waitForFunction((v) => document.querySelector('#room-controls').dataset.noServer === v, value, { timeout: 15_000 });
    await host.context.setOffline(true);
    await noServer('true');
    await check(page, 'no internet');
    host.errors.length = 0;
    await host.context.setOffline(false);
    await noServer('false');

    await page.locator('#launchpad-host').click();
    await page.locator('#invite-card').waitFor({ state: 'visible' });
    await check(page, 'invite');
    await page.locator('#show-invite-qr').click();
    await page.locator('#invite-qr-canvas').waitFor({ state: 'visible' });
    await check(page, 'invite with its QR code');

    await page.locator('#include-passphrase-link').check();
    const guest = await open(await page.locator('#join-link').inputValue());
    const ready = (device) => device.waitForFunction(() => document.querySelector('#send-gate-reason').textContent === 'Choose at least one file to send', null, { timeout: 20_000 });
    await Promise.all([ready(page), ready(guest.page)]);
    await check(page, 'connected');
    await check(guest.page, 'connected, the other device');
    const photo = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 48;
      return canvas.toDataURL('image/jpeg').split(',')[1];
    }), 'base64');
    await page.locator('#file-input').setInputFiles(['one.jpg', 'two.jpg'].map((name) => ({ name, mimeType: 'image/jpeg', buffer: photo })));
    await page.waitForFunction(() => !document.querySelector('#send-file').disabled, null, { timeout: 10_000 });
    await assertVisible(page, ['#edit-photos', '#seen-once-row'], `${label}, photos chosen`);
    await check(page, 'photos chosen');
    await page.locator('#send-file').click();
    await guest.page.locator('#transfers .transfer-in').waitFor({ state: 'visible', timeout: 10_000 });
    await check(guest.page, 'photos offered');
    assert.deepStrictEqual([...host.errors, ...guest.errors], [], `${label}: console errors`);
    console.log(`PASS ${label}: every row of cards starts and ends level, with a server, without one, waiting, connected`);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}

// Stage 53: a window is as wide as somebody draws it, and a row can be too narrow for its words between two of the
// widths above and nowhere else. Both pages are drawn out here from a small phone to a large screen: the landing page
// with all of its guide open, and the dashboard before a device is there, while it is waited for, and with one.
async function runEveryWidth(browser, baseUrl, language) {
  const label = `every width (${language})`;
  const contexts = [];
  const open = async (address) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' });
    contexts.push(context);
    const page = await context.newPage();
    await page.goto(address, { waitUntil: 'domcontentloaded' });
    return page;
  };
  const found = [];
  const drawOut = async (page, what, checks) => {
    for (let width = 320; width <= 1500; width += 24) {
      await page.setViewportSize({ width, height: 900 });
      for (const check of checks) {
        await check(page, width).catch(({ message, actual }) => {
          found.push(`${what}, ${width}px: ${message.split('\n')[0]}${Array.isArray(actual) ? ` ${actual.join(', ')}` : ''}`);
        });
      }
    }
  };
  const nothingOut = (mode) => async (page, width) => {
    await settled(page);
    const report = await readLayout(page, mode);
    // A finger needs 44px; a mouse does not.
    assertLayout(width > 768 ? { ...report, shortTargets: [] } : report, 'it');
  };
  const dashboard = [nothingOut('dashboard'), (page, width) => assertTopBar(page, width, 'the bar'), (page) => assertCardsLevel(page, 'the cards')];

  const landing = async () => {
    const page = await open(`${baseUrl}?lang=${language}`);
    await waitForLanding(page);
    await page.locator('#atonashi-preloader').waitFor({ state: 'hidden', timeout: 10_000 });
    await page.evaluate(() => {
      for (const part of document.querySelectorAll('#landing-react-root details')) part.open = true;
      return document.fonts.ready;
    });
    await drawOut(page, 'the landing page', [
      nothingOut('landing'),
      (at) => assertLandingBar(at, 'the bar'),
      async (at) => assert.deepStrictEqual(await readLandingText(at), [], 'text outside its card or squeezed'),
    ]);
  };
  const devices = async () => {
    const host = await open(`${baseUrl}?dashboard=1&lang=${language}`);
    await host.locator('#host-card').waitFor({ state: 'visible' });
    await drawOut(host, 'the start', dashboard);
    await host.setViewportSize({ width: 1280, height: 900 });
    await host.locator('#launchpad-host').click();
    await host.locator('#show-invite-qr').click();
    await host.locator('#invite-qr-canvas').waitFor({ state: 'visible' });
    await drawOut(host, 'an invite', dashboard);
    await host.locator('#include-passphrase-link').check();
    const guest = await open(await host.locator('#join-link').inputValue());
    await guest.locator('#talk-live:enabled').waitFor({ state: 'visible', timeout: 20_000 });
    await host.locator('#talk-live:enabled').waitFor({ state: 'visible', timeout: 20_000 });
    await host.evaluate(() => {
      for (const part of document.querySelectorAll('#advanced-panel, #advanced-panel details, #security-more')) part.open = true;
    });
    await drawOut(host, 'connected, everything open', dashboard);
  };

  try {
    await Promise.all([landing(), devices()]);
    assert.deepStrictEqual(found, [], `${label}: at these widths`);
    console.log(`PASS ${label}: nothing sticks out or breaks from 320 to 1500 pixels`);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}

async function runViewport(browser, baseUrl, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true });
  await context.addInitScript(watchVisit);
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  const requests = watchRequests(page, baseUrl);

  try {
    const releaseLanding = await holdLanding(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await assertPreloader(page, width, releaseLanding);
    await page.waitForLoadState('networkidle');
    await waitForLanding(page);
    await page.evaluate(() => document.fonts.ready);
    await assertVisible(page, LANDING_SECTIONS, `landing ${width}px`);
    assertLayout(await readLayout(page, 'landing'), `landing ${width}px`);
    assert.deepStrictEqual(await readLandingText(page), [], `landing ${width}px: text outside its card or squeezed`);

    if (SCREENSHOTS) {
      await page.screenshot({ path: path.join(ROOT, 'output', 'playwright', `landing-${width}.png`), fullPage: true });
    }

    await assertLandingContent(page, `landing ${width}px`, { example: width === 390 });
    assertLayout(await readLayout(page, 'landing'), `landing ${width}px, everything open`);
    assert.deepStrictEqual(await readLandingText(page), [], `landing ${width}px, everything open: text outside its card or squeezed`);
    assert.deepStrictEqual(await readFontProblems(page), [], `landing ${width}px: fonts`);
    // On a phone the button in the bar says "Start"; from 640px on it has room for all of it.
    assert.strictEqual(
      (await page.locator('.landing-nav-shell .landing-button-secondary').innerText()).trim(),
      width < 640 ? 'Start' : 'Start a private room',
      `landing ${width}px: the button in the bar`,
    );
    await assertLandingBar(page, `landing ${width}px`);
    // A landing visit needs neither QR library, and nothing from anywhere else.
    assert.deepStrictEqual(requests.paths().filter((entry) => entry.startsWith('/vendor/')), [], `landing ${width}px: QR libraries in the page load`);
    assert.deepStrictEqual(requests.outside(), [], `landing ${width}px: requests that left the site`);

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.locator('#hero').getByRole('button', { name: 'Start a private room' }).click();
    await page.locator('.app-shell-dashboard').waitFor({ state: 'visible' });

    // 1. Start: one screen, two choices, nothing else competing for attention.
    await assertVisible(page, [
      '.topbar',
      '#conn-pill',
      '#guide',
      '#stepper',
      '#host-card',
      '#launchpad-host',
      '#join-card',
      '#invite-package-input',
      '#apply-join-invite-package',
      '#advanced-panel',
      '.footer',
    ], `dashboard start ${width}px`);
    await assertHidden(page, ['#invite-card', '#security-card', '#transfer-controls', '#disconnect'], `dashboard start ${width}px`);
    assertLayout(await readLayout(page, 'dashboard'), `dashboard start ${width}px`);
    await assertTopBar(page, width, `dashboard start ${width}px`);
    await assertCardsLevel(page, `dashboard start ${width}px`);
    // With the server there, connecting without internet (Stage 36) comes after both choices,
    // and the page as a whole stays short. (Where Create a room ends depends on the font: at
    // 320px, DejaVu Sans puts it below a 900px screen, as it did before Stage 36.)
    const start = await page.evaluate(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      return {
        height: document.documentElement.scrollHeight,
        firstEnd: Math.round(box('#launchpad-host').bottom),
        choicesEnd: Math.round(Math.max(box('#host-card').bottom, box('#join-card').bottom)),
        offlineTop: Math.round(box('#offline-card').top),
        sealedTop: Math.round(box('#sealed-card').top),
        soonTop: Math.round(box('#live-soon').top),
        lightTop: Math.round(box('#light-card').top),
        aloneEnd: Math.round(Math.max(box('#sealed-card').bottom, box('#light-card').bottom)),
        soon: Array.from(document.querySelectorAll('#live-soon button')).filter((b) => !b.hidden).map((b) => b.disabled),
      };
    });
    assert(start.offlineTop >= start.choicesEnd, `dashboard start ${width}px: connecting without internet starts at ${start.offlineTop}px, before the two choices end (${start.choicesEnd}px)`);
    assert(start.sealedTop >= start.choicesEnd, `dashboard start ${width}px: sealed files start at ${start.sealedTop}px, before the two choices end (${start.choicesEnd}px)`);
    assert(start.lightTop >= start.choicesEnd, `dashboard start ${width}px: sending by light starts at ${start.lightTop}px, before the two choices end (${start.choicesEnd}px)`);
    // Stage 48: Live waits after the cards, greyed out, until a device is connected.
    assert(start.soonTop > start.aloneEnd && start.soon.length === 6 && start.soon.every(Boolean), `dashboard start ${width}px: the waiting Live card: ${JSON.stringify(start)}`);
    // Stage 44 added the Privacy and Terms links under it, a tap tall: about 48px at 320px.
    // Stage 45 added the sealed file's card after both choices: at 320px the page is 3,203px
    // in the system font and 3,276px in DejaVu Sans. Stage 46 added Seal a note to it: 3,310px
    // and 3,383px. Stage 48 added the waiting Live card after the sealed file's: 3,717px and 3,791px.
    // Stage 50 set the cards closer to their words: 3,516px and 3,638px. Stage 52 added Write and
    // draw to the waiting Live card, the last one: 3,567px and 3,714px. Stage 53 added the card of
    // Send by light, and Hold to talk and Watch a room to the Live card: 3,867px and 4,146px. Its
    // drawings made that 4,071px and 4,224px, and what comes first is nearer: the button that starts
    // a room ends at 593px at most, where it was 846 to 1,017px on a phone.
    assert(start.firstEnd <= 640, `dashboard start ${width}px: the first action ends at ${start.firstEnd}px; it must not be buried`);
    assert(start.height < 4300, `dashboard start ${width}px: page is ${start.height}px tall`);
    if (SCREENSHOTS) await page.screenshot({ path: path.join(ROOT, 'output', 'playwright', `dashboard-start-${width}.png`), fullPage: true });

    // 1b. Stage 45: the sealed file's window fits this width, both ways round, with words.
    await page.locator('#seal-start').click();
    await page.locator('#seal-view').waitFor({ state: 'visible' });
    await page.locator('#seal-input').setInputFiles([{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') }]);
    await page.waitForFunction(() => !document.querySelector('#seal-words-box').hidden && !document.querySelector('#seal-go').disabled);
    await assertVisible(page, ['#seal-view .segmented', '#seal-words', '#seal-copy-words', '#seal-new-words', '#seal-split', '#seal-go', '#seal-close'], `sealed file ${width}px`);
    assert((await page.locator('#seal-view .sheet-panel').boundingBox()).width <= 560, `sealed file ${width}px: the window is wider than its 560px`);
    assertLayout(await readLayout(page, 'dashboard'), `sealed file ${width}px`);
    // Stage 52: its words split among three people, and the field for a second person's.
    await page.locator('label:has(#seal-split)').click();
    await assertVisible(page, ['#seal-shares li:nth-child(1) .btn', '#seal-shares li:nth-child(3) .seal-words-value', '#seal-shares-hint', '#seal-new-words', '#seal-go'], `words split among three ${width}px`);
    assertLayout(await readLayout(page, 'dashboard'), `words split among three ${width}px`);
    const oneShare = await page.locator('#seal-shares .seal-words-value').first().textContent();
    await page.locator('#seal-view .segmented label').nth(1).click();
    await page.locator('#seal-open-words').fill(oneShare);
    await assertVisible(page, ['#seal-open-words', '#seal-open-second', '#seal-open-go'], `opening a sealed file ${width}px`);
    assertLayout(await readLayout(page, 'dashboard'), `opening a sealed file ${width}px`);
    await page.locator('#seal-close').click();
    await page.locator('#seal-view').waitFor({ state: 'hidden' });

    // 1c. Stage 46: the sealed note's window fits this width, sealed and opened again.
    await page.locator('#note-start').click();
    await page.locator('#note-view').waitFor({ state: 'visible' });
    await page.locator('#note-text').fill('The door code is 4071, and the spare key is under the blue pot by the gate.');
    await assertVisible(page, ['#note-text', '#note-room', '#note-days-label', '#note-days-box .segmented', '#note-go'], `a note typed ${width}px`);
    assertLayout(await readLayout(page, 'dashboard'), `a note typed ${width}px`);
    await page.locator('#note-go').click();
    await page.locator('#note-made').waitFor({ state: 'visible', timeout: 20_000 });
    await assertVisible(page, ['#note-view .segmented', '#note-link', '#note-until', '#note-copy-link', '#note-words', '#note-copy-words', '#note-again', '#note-close'], `sealed note ${width}px`);
    assertLayout(await readLayout(page, 'dashboard'), `sealed note ${width}px`);
    const sealedNote = { link: await page.locator('#note-link').textContent(), words: await page.locator('#note-words').textContent() };
    await page.locator('#note-view .segmented label').nth(1).click();
    await page.locator('#note-paste').fill(sealedNote.link);
    await page.locator('#note-open-words').fill(sealedNote.words);
    await page.locator('#note-open-go').click();
    await page.locator('#note-shown-box').waitFor({ state: 'visible', timeout: 20_000 });
    await assertVisible(page, ['#note-paste', '#note-open-until', '#note-open-words', '#note-shown', '#note-copy-shown'], `opened note ${width}px`);
    assertLayout(await readLayout(page, 'dashboard'), `opened note ${width}px`);
    // One that has ended is told of at once.
    await page.locator('#note-paste').fill(await noteFrom(page, baseUrl, 2));
    await page.waitForFunction(() => document.getElementById('note-state').textContent.startsWith('This note has ended.'), null, { timeout: 10_000 });
    assertLayout(await readLayout(page, 'dashboard'), `an ended note ${width}px`);
    await page.locator('#note-close').click();
    await page.locator('#note-view').waitFor({ state: 'hidden' });

    // 2. Host: invite + passphrase.
    await page.locator('#launchpad-host').click();
    await page.locator('#invite-card').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelector('#join-link').value.length > 20);
    for (const selector of ['#room-id', '#room-join-key', '#join-link', '#passphrase']) {
      assert((await page.locator(selector).inputValue()).length > 20, `${selector} was not generated`);
    }
    await page.locator('#show-invite-qr').click();
    await page.locator('#invite-qr-canvas').waitFor({ state: 'visible' });
    await assertVisible(page, ['#invite-card', '#copy-join-link', '#security-card', '#passphrase', '#disconnect', '#clear-invite-qr'], `dashboard invite ${width}px`);
    await assertHidden(page, ['#room-controls', '#transfer-controls', '#show-invite-qr'], `dashboard invite ${width}px`);
    assertLayout(await readLayout(page, 'dashboard'), `dashboard invite ${width}px`);
    await assertTopBar(page, width, `dashboard invite ${width}px`);
    await assertCardsLevel(page, `dashboard invite ${width}px`);
    if (SCREENSHOTS) await page.screenshot({ path: path.join(ROOT, 'output', 'playwright', `dashboard-invite-${width}.png`), fullPage: true });

    // 3. A second device at the same width joins from the link and is asked for the passphrase.
    const joinLink = await page.locator('#join-link').inputValue();
    const passphrase = await page.locator('#passphrase').inputValue();
    const peerContext = await page.context().browser().newContext({ viewport: { width, height: 900 }, acceptDownloads: true });
    const peer = await peerContext.newPage();
    const peerErrors = [];
    peer.on('console', (message) => {
      if (message.type() === 'error') peerErrors.push(message.text());
    });
    peer.on('pageerror', (error) => peerErrors.push(error.message));

    try {
      await peer.goto(joinLink, { waitUntil: 'domcontentloaded' });
      assert.strictEqual(await peer.locator('#atonashi-preloader').isVisible(), false, `join link ${width}px showed the intro`);
      await peer.locator('#transfer-controls').waitFor({ state: 'visible', timeout: 20_000 });
      await peer.waitForFunction(() => document.querySelector('#security-chip').textContent.includes('Passphrase needed'), null, { timeout: 10_000 });
      await assertVisible(peer, ['#security-card', '#passphrase', '#receive-card', '#send-card', '#transfers-card'], `peer needs passphrase ${width}px`);
      assertLayout(await readLayout(peer, 'dashboard'), `peer needs passphrase ${width}px`);
      await assertCardsLevel(peer, `peer needs passphrase ${width}px`);
      // A reason that does block sending is in the warning colour.
      await peer.waitForFunction(() => {
        const el = document.querySelector('#send-gate-reason');
        return el.textContent === 'Enter the passphrase used by the other device' && el.classList.contains('send-gate-reason-warn');
      }, null, { timeout: 10_000 });

      // Typed, not pasted: this is the path a person actually takes.
      await peer.locator('#passphrase').pressSequentially(passphrase, { delay: 8 });
      await Promise.all([
        peer.waitForFunction(() => document.querySelector('#security-chip').textContent.includes('Verified'), null, { timeout: 20_000 }),
        page.waitForFunction(() => document.querySelector('#security-chip').textContent.includes('Verified'), null, { timeout: 20_000 }),
      ]);

      // Verified: nothing is left to do in the encryption card, so it folds to one line on
      // both devices, and opens again when asked.
      for (const [who, device] of [['host', page], ['peer', peer]]) {
        await device.waitForFunction(() => document.querySelector('#security-card').dataset.compact === 'true', null, { timeout: 10_000 });
        await assertVisible(device, ['#security-card', '#security-chip', '#security-toggle'], `${who} verified ${width}px`);
        await assertHidden(device, ['#passphrase', '#security-copy', '#security-more'], `${who} verified ${width}px`);
        assert.strictEqual(await device.locator('#security-toggle').textContent(), 'Details', `${who} verified ${width}px: fold button`);
        assert.strictEqual(await device.locator('#security-toggle').getAttribute('aria-expanded'), 'false', `${who} verified ${width}px: fold state`);
        // Stage 53: the code and the line that says it was checked are enough there; the other
        // ways to check it wait under Details.
        await device.locator('#security-checked').waitFor({ state: 'visible', timeout: 10_000 });
        await assertVisible(device, ['#security-code'], `${who} verified ${width}px`);
        await assertHidden(device, ['#security-words', '#security-pq', '#security-scan'], `${who} verified ${width}px`);
      }
      await peer.locator('#security-toggle').click();
      await assertVisible(peer, ['#passphrase', '#copy-passphrase', '#security-copy', '#security-code', '#security-checked', '#security-words', '#security-pq', '#security-scan'], `peer opened the encryption card ${width}px`);
      assert.strictEqual(await peer.locator('#security-toggle').textContent(), 'Hide', `peer opened the encryption card ${width}px: button`);
      assert.strictEqual(await peer.locator('#security-toggle').getAttribute('aria-expanded'), 'true', `peer opened the encryption card ${width}px: state`);
      assertLayout(await readLayout(peer, 'dashboard'), `peer encryption card open ${width}px`);
      await peer.locator('#security-toggle').click();
      await assertHidden(peer, ['#passphrase'], `peer closed the encryption card ${width}px`);

      // Stage 53: "Who is sending?" has its answers under it: the way to each of the three cards,
      // on the first screen of a phone, where the cards are under each other.
      if (width <= 860) {
        for (const lang of ['en', 'hi']) {
          if (lang === 'hi') await peer.locator('#language-switch').click();
          await peer.waitForFunction((l) => document.documentElement.lang === l, lang);
          const ways = await peer.evaluate(() => [...document.querySelectorAll('#guide-ways button')].map((button) => {
            const { top, bottom, width: wide } = button.getBoundingClientRect();
            return { top: Math.round(top + window.scrollY), bottom: Math.round(bottom + window.scrollY), wide: Math.round(wide), fits: button.scrollWidth <= button.clientWidth };
          }));
          assert(ways.length === 3 && ways.every((way) => way.fits && way.bottom < 600 && way.top === ways[0].top && Math.abs(way.wide - ways[0].wide) <= 1), `the ways to the cards ${width}px ${lang}: ${JSON.stringify(ways)}`);
        }
        await peer.locator('#language-switch').click();
        await peer.waitForFunction(() => document.documentElement.lang === 'en');
        for (const card of ['live-card', 'receive-card', 'send-card']) {
          await peer.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
          await peer.locator(`#guide-ways [data-to="${card}"]`).click();
          // At the top of the window, or as near to it as the end of the page lets it come.
          await peer.waitForFunction((id) => {
            const { top } = document.getElementById(id).getBoundingClientRect();
            const below = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
            return Math.abs(top - 12) < 2 || (top > 12 && top < window.innerHeight / 2 && below < 2);
          }, card, { timeout: 10_000 });
        }
      } else {
        await assertHidden(peer, ['#guide-ways'], `peer ${width}px`);
      }

      // 4. Receive as a browser download (the mode every browser has), send two files.
      await peer.locator('#ready-download').click();
      await page.locator('#file-input').setInputFiles([
        { name: 'a-file-with-a-fairly-long-descriptive-name-2026.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(300 * 1024, 5) },
        { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('atonashi\n'.repeat(400)) },
      ]);
      await page.waitForFunction(() => !document.querySelector('#send-file').disabled, null, { timeout: 15_000 });
      assertLayout(await readLayout(page, 'dashboard'), `host ready to send ${width}px`);

      const downloads = [];
      peer.on('download', (download) => downloads.push(download.suggestedFilename()));
      await page.locator('#send-file').click();
      // The peer asks before each batch: the offer has to fit this width, and a tap takes it.
      const accept = peer.locator('#transfers').getByRole('button', { name: 'Accept', exact: true });
      await accept.waitFor({ state: 'visible', timeout: 15_000 });
      await assertVisible(peer, ['#transfers .offer', '#transfers .offer-names'], `peer offered a batch ${width}px`);
      assertLayout(await readLayout(peer, 'dashboard'), `peer offered a batch ${width}px`);
      // Stage 50: from the top of the page, a button at the foot of the screen goes to it.
      await peer.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      const way = peer.locator('#way-there');
      await way.waitFor({ state: 'visible', timeout: 10_000 });
      const foot = await way.evaluate(async (el) => {
        await Promise.all(el.getAnimations().map((a) => a.finished));
        const { left, right, top, bottom, height } = el.getBoundingClientRect();
        const words = document.createRange();
        words.selectNodeContents(el);
        return { left, beside: window.innerWidth - right, under: window.innerHeight - bottom, inside: top > 0, height, words: words.getBoundingClientRect().height };
      });
      assert(foot.inside && foot.left >= 16 && Math.abs(foot.left - foot.beside) <= 1 && foot.under >= 16 && foot.height >= 44 && foot.words < 30, `peer offered a batch ${width}px: the button to it: ${JSON.stringify(foot)}`);
      await way.click();
      await way.waitFor({ state: 'hidden', timeout: 10_000 });
      const reached = await accept.evaluate((el) => { const { top, bottom } = el.getBoundingClientRect(); return top >= 0 && bottom <= window.innerHeight; });
      assert(reached, `peer offered a batch ${width}px: the button does not reach Accept`);
      await accept.click();
      await page.waitForFunction(
        () => (document.querySelector('#transfers').textContent.match(/offered it as a download/g) || []).length === 2,
        null,
        { timeout: 30_000 },
      );
      await peer.waitForFunction(() => document.querySelectorAll('#transfers .transfer-action').length === 4, null, { timeout: 10_000 });
      await peer.waitForTimeout(300);
      assert.deepStrictEqual(
        downloads.slice().sort(),
        ['a-file-with-a-fairly-long-descriptive-name-2026.pdf', 'notes.txt'],
        `download mode ${width}px did not hand both files to the browser`,
      );

      // Two files make a batch: the line that speaks for all of it is on both screens,
      // and the checks below cover it at this width.
      const lineText = async (device, id) => (await device.locator(id).textContent()).replace(/\s+/g, ' ').trim();
      assert.match(await lineText(page, '#overall-out'), /^Sent 2 of 2 files · [\d.]+ KB$/, `host overall line ${width}px`);
      await peer.waitForFunction(() => document.querySelector('#overall-in-label').textContent === 'Received', null, { timeout: 10_000 });
      assert.match(await lineText(peer, '#overall-in'), /^Received 2 of 2 files · [\d.]+ KB$/, `peer overall line ${width}px`);
      await assertVisible(page, ['#transfers-overall', '#overall-out-bar'], `host overall line ${width}px`);
      await assertVisible(peer, ['#transfers-overall', '#overall-in-bar'], `peer overall line ${width}px`);

      // The line is what the first screen is for: under the title, above every card.
      for (const [who, device] of [['host', page], ['peer', peer]]) {
        const where = await device.evaluate(() => {
          const top = (el) => Math.round(el.getBoundingClientRect().top + window.scrollY);
          const box = document.querySelector('#transfers-overall');
          return {
            inGuide: !!box.closest('#guide'),
            bottom: Math.round(box.getBoundingClientRect().bottom + window.scrollY),
            title: top(document.querySelector('#guide-title')),
            firstCard: top(document.querySelector('#security-card')),
            screen: window.innerHeight,
          };
        });
        assert(where.inGuide && where.bottom <= where.screen && where.title < where.bottom && where.bottom <= where.firstCard,
          `${who} ${width}px: the overall line is not on the first screen under the title: ${JSON.stringify(where)}`);
      }

      // The longest line the app writes, at this width: it may wrap, it may not be cut
      // off, and no line may begin with the dot that separates two figures.
      const longLine = await peer.evaluate(() => {
        const text = document.querySelector('#overall-in-text');
        const list = text.querySelector('.overall-parts');
        const kept = Array.from(list.childNodes);
        list.textContent = '';
        ['999 of 999 files', '100%', '999.9 MB of 999.9 MB', '999.9 MB/s', 'about 99 h 59 min left', '99 not received'].forEach((figure, i) => {
          const part = document.createElement('span');
          part.className = 'overall-part';
          if (i > 0) {
            const dot = document.createElement('span');
            dot.className = 'overall-sep';
            dot.textContent = ' · ';
            part.appendChild(dot);
          }
          part.appendChild(document.createTextNode(figure));
          list.appendChild(part);
        });
        const box = text.getBoundingClientRect();
        const parts = Array.from(list.children);
        const lines = new Set(parts.map((part) => Math.round(part.getBoundingClientRect().top))).size;
        // A dot is clipped when its figure starts a line; one that is seen follows a figure
        // on the same line.
        const strayDots = parts.filter((part, i) => {
          if (i === 0) return false;
          const dot = part.firstElementChild.getBoundingClientRect();
          const before = parts[i - 1].getBoundingClientRect();
          const seen = dot.right > box.left + 0.5;
          return seen && Math.round(before.top) !== Math.round(part.getBoundingClientRect().top);
        }).length;
        const out = { cutOff: text.scrollWidth > text.clientWidth + 1, strayDots, lines };
        list.textContent = '';
        kept.forEach((node) => list.appendChild(node));
        return out;
      });
      assert(!longLine.cutOff && longLine.strayDots === 0, `peer ${width}px: a long overall line is cut off or begins a line with a dot: ${JSON.stringify(longLine)}`);
      if (width <= 430) assert(longLine.lines >= 2, `peer ${width}px: a long overall line was expected to wrap: ${JSON.stringify(longLine)}`);

      // Nothing is wrong when no file is chosen, so that line is not in the warning colour.
      // The host has not said where files go, but it is asked before each batch, so that
      // does not hold the peer back either.
      for (const [who, device] of [['host', page], ['peer', peer]]) {
        const hint = await device.evaluate(() => {
          const el = document.querySelector('#send-gate-reason');
          return { text: el.textContent, warn: el.classList.contains('send-gate-reason-warn') };
        });
        assert.deepStrictEqual(hint, { text: 'Choose at least one file to send', warn: false }, `${who} send hint ${width}px`);
      }

      // The footer says what resume does, not what was true before it.
      const footer = (await page.locator('.footer').textContent()).replace(/\s+/g, ' ');
      assert(/continues where it stopped/.test(footer) && !/if a transfer is interrupted, send the file again/.test(footer),
        `footer ${width}px still predates resume: ${footer}`);
      assertLayout(await readLayout(page, 'dashboard'), `host after delivery ${width}px`);
      assertLayout(await readLayout(peer, 'dashboard'), `peer after download ${width}px`);
      if (SCREENSHOTS) {
        await page.screenshot({ path: path.join(ROOT, 'output', 'playwright', `dashboard-delivered-${width}.png`), fullPage: true });
        await peer.screenshot({ path: path.join(ROOT, 'output', 'playwright', `dashboard-received-${width}.png`), fullPage: true });
      }

      // 4b. Stage 40: the camera window and the black-out window fit this width.
      await page.evaluate(() => {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 480;
        canvas.getContext('2d').fillRect(0, 0, 640, 480);
        navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(5);
      });
      await page.locator('#open-capture').click();
      await page.waitForFunction(() => !document.querySelector('#capture-shoot').disabled, null, { timeout: 10_000 });
      await assertVisible(page, ['#capture-view .segmented', '#capture-preview', '#capture-shoot', '#capture-close'], `camera ${width}px`);
      assertLayout(await readLayout(page, 'dashboard'), `camera ${width}px`);
      await page.locator('#capture-close').click();
      const picture = await page.evaluate(async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 1200;
        canvas.height = 800;
        canvas.getContext('2d').fillRect(0, 0, 1200, 800);
        const bytes = new Uint8Array(await (await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))).arrayBuffer());
        return btoa(String.fromCharCode(...bytes));
      });
      await page.locator('#file-input').setInputFiles([{ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(picture, 'base64') }]);
      await page.locator('#edit-photos').click();
      await page.waitForFunction(() => !document.querySelector('#editor-canvas').hidden, null, { timeout: 10_000 });
      await assertVisible(page, ['#editor-view .segmented', '#editor-canvas', '#editor-undo', '#editor-smaller', '#editor-done'], `black out ${width}px`);
      assertLayout(await readLayout(page, 'dashboard'), `black out ${width}px`);
      await page.locator('#editor-cancel').click();

      // 4b'. Stage 45: the other device watches this one's screen at this width, with a button
      // for its sound (Stage 49), and Stop watching ends it on both.
      for (const device of [page, peer]) await device.evaluate(fakeDevices);
      await page.waitForFunction(() => !document.querySelector('#show-screen').disabled, null, { timeout: 10_000 });
      // Both sit in the Live card with the messages, which comes after Send in one column, and
      // the waiting one is gone.
      await assertVisible(page, ['#live-card #talk-live', '#live-card #show-screen', '#live-card #message-input'], `live card ${width}px`);
      await assertHidden(page, ['#live-soon'], `live card ${width}px`);
      // Where the cards come to rest, once they have risen into place.
      await settled(page);
      const liveAfterSend = await page.evaluate(() => {
        const send = document.querySelector('#send-card').getBoundingClientRect();
        const live = document.querySelector('#live-card').getBoundingClientRect();
        return Math.round(live.top - send.bottom);
      });
      const gap = width <= 560 ? 16 : 20;
      assert(liveAfterSend === gap, `live card ${width}px: ${liveAfterSend}px after Send, wanted ${gap}`);
      await page.locator('#show-screen').click();
      await peer.locator('#transfers .transfer-action', { hasText: /^Watch$/ }).last().click();
      await peer.waitForFunction(() => document.querySelector('#screen-view').classList.contains('has-picture'), null, { timeout: 20_000 });
      await assertVisible(peer, ['#screen-view', '#screen-sound', '#screen-full', '#screen-stop-watching', '#screen-video'], `watching a screen ${width}px`);
      assertLayout(await readLayout(peer, 'dashboard'), `watching a screen ${width}px`);
      await peer.locator('#screen-stop-watching').click();
      await page.waitForFunction(() => document.querySelector('#show-screen').textContent === 'Show my screen', null, { timeout: 10_000 });

      // 4b''. Stage 46: a call at this width, in English and in Hindi: ringing on the other
      // device, then live with both cameras on. It is docked at the window's foot, and the page
      // keeps room at its end so that the call covers nothing for good.
      const callFits = (device, selectors) => async (what) => {
        await assertVisible(device, selectors, `${what} ${width}px`);
        assertLayout(await readLayout(device, 'dashboard'), `${what} ${width}px`);
        // At once: the page scrolls smoothly otherwise, and would be measured on its way.
        const covered = await device.evaluate(() => {
          window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
          const call = document.querySelector('#call-view').getBoundingClientRect();
          return Math.round(document.querySelector('.footer').getBoundingClientRect().bottom - call.top);
        });
        assert(covered <= 0, `${what} ${width}px: at the page's end the call covers ${covered}px of it`);
      };
      const alsoInHindi = async (device, check, what) => {
        await check(what);
        await device.locator('#language-switch').click();
        await device.waitForFunction(() => document.documentElement.lang === 'hi' && document.querySelector('#call-end').textContent !== 'Hang up');
        await device.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
        await check(`${what} in Hindi`);
        await device.locator('#language-switch').click();
        await device.waitForFunction(() => document.documentElement.lang === 'en');
      };
      await page.waitForFunction(() => !document.querySelector('#talk-live').disabled, null, { timeout: 10_000 });
      await page.locator('#talk-live').click();
      await peer.locator('#call-answer').waitFor({ state: 'visible', timeout: 10_000 });
      await alsoInHindi(peer, callFits(peer, ['#call-view', '#call-title', '#call-answer', '#call-decline']), 'ringing');
      await peer.locator('#call-answer').click();
      await page.waitForFunction(() => !document.querySelector('#call-clock').hidden, null, { timeout: 20_000 });
      await trouble(page, true);
      await alsoInHindi(page, callFits(page, ['#call-view', '#call-state', '#call-notice p:first-child', '#call-notice p:last-child', '#call-mute', '#call-camera', '#call-end']), 'a call with troubles');
      await trouble(page, false);
      await page.locator('#call-camera').click();
      await peer.waitForFunction(() => !document.querySelector('#call-camera').hidden, null, { timeout: 10_000 });
      await peer.locator('#call-camera').click();
      await page.waitForFunction(() => {
        const remote = document.querySelector('.call-remote');
        return !document.querySelector('#call-media').hidden && !document.querySelector('#call-self').hidden && remote.videoWidth > 0;
      }, null, { timeout: 20_000 });
      await alsoInHindi(page, callFits(page, ['#call-view', '#call-media', '.call-remote', '#call-self', '#call-clock', '#call-mute', '#call-camera', '#call-end']), 'talking live');
      await page.locator('#call-end').click();
      await peer.waitForFunction(() => document.querySelector('#call-view').hidden, null, { timeout: 10_000 });
      assert.strictEqual(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--call-room').trim()), '0px', `after the call ${width}px: room is still kept for it`);

      // 4b'''. Stage 49: a third device, and a call of three at this width, in English and in
      // Hindi: rung with others, then live with every camera on, two of them side by side, and a
      // line with a button for each device on the one that made the room.
      const thirdContext = await browser.newContext({ viewport: { width, height: 900 } });
      try {
        const third = await thirdContext.newPage();
        await page.locator('#add-device').click();
        await page.waitForFunction(() => !document.querySelector('#invite-card').hidden && /^[0-9]{3} [0-9]{3} [0-9]{3}$/.test(document.querySelector('#join-code-value').textContent), null, { timeout: 10_000 });
        await third.goto(`${baseUrl}?dashboard=1`, { waitUntil: 'domcontentloaded' });
        await third.locator('#join-code-input').fill(await page.locator('#join-code-value').textContent());
        await third.locator('#join-with-code').click();
        await third.waitForFunction(() => document.querySelector('#security-chip').textContent.includes('Verified'), null, { timeout: 20_000 });
        await page.waitForFunction(() => document.querySelectorAll('#device-list .device').length === 2 && document.querySelector('#invite-card').hidden, null, { timeout: 10_000 });
        const everyone = [page, peer, third];
        for (const device of everyone) await letWorkletsRun(device);
        await third.evaluate(fakeDevices);
        await assertVisible(page, ['#device-list .device:first-child', '#device-list .device:last-child'], `two devices ${width}px`);
        assertLayout(await readLayout(page, 'dashboard'), `two devices ${width}px`);
        await alsoInHindi(page, async (what) => {
          const under = await page.evaluate(() => Array.from(document.querySelectorAll('#device-list .device')).flatMap((row) => {
            const button = row.querySelector('.device-remove').getBoundingClientRect();
            return ['.device-name', '.device-status', '.device-code'].filter((part) => {
              const words = document.createRange();
              words.selectNodeContents(row.querySelector(part));
              return Array.from(words.getClientRects()).some((box) => box.right > button.left && box.left < button.right && box.bottom > button.top + 1 && box.top < button.bottom - 1);
            });
          }));
          assert.deepStrictEqual(under, [], `${what}: these words lie under Remove`);
        }, 'the lines of two devices');
        await page.waitForFunction(() => !document.querySelector('#talk-live').disabled, null, { timeout: 10_000 });
        await page.locator('#talk-live').click();
        for (const device of [peer, third]) await device.locator('#call-answer').waitFor({ state: 'visible', timeout: 10_000 });
        assert(/^With 1 more device/.test(await peer.locator('#call-state').textContent()), `rung with others ${width}px: ${await peer.locator('#call-state').textContent()}`);
        await alsoInHindi(peer, callFits(peer, ['#call-view', '#call-title', '#call-state', '#call-answer', '#call-decline']), 'rung with others');
        for (const device of [peer, third]) {
          await device.locator('#call-answer').click();
          await device.waitForFunction(() => !document.querySelector('#call-clock').hidden, null, { timeout: 20_000 });
        }
        for (const device of everyone) await device.locator('#call-camera').click();
        await page.waitForFunction(() => {
          const faces = Array.from(document.querySelectorAll('.call-remote:not([hidden])'));
          return faces.length === 2 && faces.every((face) => face.videoWidth > 0) && !document.querySelector('#call-self').hidden;
        }, null, { timeout: 20_000 });
        const calling = ['#call-view', '.call-remote', '#call-self', '#call-clock', '#call-mute', '#call-camera', '#call-end',
          '.call-person:first-child .call-person-state', '.call-person:first-child .btn', '.call-person:last-child .call-person-name', '.call-person:last-child .btn'];
        await alsoInHindi(page, callFits(page, calling), 'a call of three');
        // This device's own picture lies over no part of a face.
        const covered = await page.evaluate(() => {
          const own = document.querySelector('#call-self').getBoundingClientRect();
          return Array.from(document.querySelectorAll('.call-remote:not([hidden])')).filter((face) => {
            const { left, top, width: wide, height: high } = face.getBoundingClientRect();
            const scale = Math.min(wide / face.videoWidth, high / face.videoHeight);
            return left + (wide + face.videoWidth * scale) / 2 > own.left + 1 && top + (high + face.videoHeight * scale) / 2 > own.top + 1;
          }).length;
        });
        assert.strictEqual(covered, 0, `a call of three ${width}px: a face lies under the own picture`);
        if (SCREENSHOTS) await page.screenshot({ path: path.join(ROOT, 'output', 'playwright', `dashboard-call-of-three-${width}.png`) });
        await peer.waitForFunction(() => /^1 more device/.test(document.querySelector('#call-state').textContent) && document.querySelector('.call-remote').videoWidth > 0, null, { timeout: 20_000 });
        await alsoInHindi(peer, callFits(peer, ['#call-view', '.call-remote', '#call-self', '#call-state', '#call-mute', '#call-camera', '#call-end']), 'in a call of three');
        // Another device is sent both in one picture, and the middle of either is free.
        assert.strictEqual(await peer.evaluate(() => {
          const face = document.querySelector('.call-remote');
          const { left, top, width: wide, height: high } = face.getBoundingClientRect();
          return [0.25, 0.75].filter((part) => document.elementFromPoint(left + part * wide, top + high / 2) !== face).length;
        }), 0, `in a call of three ${width}px: a face lies under the own picture`);
        await page.locator('#call-end').click();
        for (const device of everyone) await device.waitForFunction(() => document.querySelector('#call-view').hidden, null, { timeout: 10_000 });
        await page.locator('#device-list .device:last-child .device-remove').click();
        await page.waitForFunction(() => document.querySelectorAll('#device-list .device').length === 1 && !document.body.classList.contains('multi-device'), null, { timeout: 10_000 });
      } finally {
        await thirdContext.close();
      }

      // 4c. Stage 41: the speed limit and the zip choice fit this width, and so does Pause,
      // beside the overall line or under it, with the line still on the first screen.
      await assertVisible(page, ['#speed-limit'], `speed limit ${width}px`);
      await assertVisible(peer, ['#zip-batches-row', '#speed-limit'], `zip choice ${width}px`);
      await page.selectOption('#speed-limit', '524288');
      await page.locator('#file-input').setInputFiles([{ name: 'slow.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(2 * 1024 * 1024, 7) }]);
      await page.waitForFunction(() => !document.querySelector('#send-file').disabled, null, { timeout: 15_000 });
      await page.locator('#send-file').click();
      await accept.waitFor({ state: 'visible', timeout: 15_000 });
      await accept.click();
      const pause = page.locator('#pause-transfers');
      await pause.waitFor({ state: 'visible', timeout: 15_000 });
      await pause.click();
      await peer.waitForFunction(() => /^Paused by /.test(document.querySelector('#overall-in-label').textContent), null, { timeout: 10_000 });
      await assertVisible(page, ['#pause-transfers', '#overall-out-bar'], `host paused ${width}px`);
      await assertVisible(peer, ['#pause-transfers', '#overall-in-bar'], `peer sees the pause ${width}px`);
      for (const [who, device] of [['host', page], ['peer', peer]]) {
        const where = await device.evaluate(() => {
          const box = document.querySelector('#transfers-overall').getBoundingClientRect();
          return { bottom: Math.round(box.bottom + window.scrollY), screen: window.innerHeight };
        });
        assert(where.bottom <= where.screen, `${who} ${width}px: the paused overall line is not on the first screen: ${JSON.stringify(where)}`);
      }
      assertLayout(await readLayout(page, 'dashboard'), `host paused ${width}px`);
      assertLayout(await readLayout(peer, 'dashboard'), `peer sees the pause ${width}px`);
      if (SCREENSHOTS) {
        await page.screenshot({ path: path.join(ROOT, 'output', 'playwright', `dashboard-paused-${width}.png`) });
        await peer.screenshot({ path: path.join(ROOT, 'output', 'playwright', `dashboard-paused-by-${width}.png`) });
      }
      await pause.click();
      await page.selectOption('#speed-limit', '0');
      await peer.waitForFunction(() => document.querySelector('#overall-in-label').textContent === 'Received', null, { timeout: 30_000 });

      // 5. Everything under "Advanced" must hold up at this width too.
      await page.evaluate(() => {
        document.querySelector('#advanced-panel').open = true;
        for (const panel of document.querySelectorAll('#advanced-panel details')) panel.open = true;
        document.querySelector('#security-more').open = true;
      });
      await settled(page);
      await assertVisible(page, [
        '#fingerprint-panel',
        '#fingerprint-compare',
        '#operator-console',
        '#room-id',
        '#transfer-advanced',
        '#network-panel',
        '#preflight-panel',
        '#connection-panel',
        '#ledger-panel',
        '#transfer-ledger-list .ledger-entry',
        '#activity-panel',
        '#activity-timeline',
      ], `dashboard advanced ${width}px`);
      assertLayout(await readLayout(page, 'dashboard'), `dashboard advanced ${width}px`);
      if (SCREENSHOTS) await page.screenshot({ path: path.join(ROOT, 'output', 'playwright', `dashboard-advanced-${width}.png`), fullPage: true });

      // 6. Leaving returns both devices to a clean start, with an explanation on the other side.
      await page.locator('#disconnect').click();
      await page.locator('#room-controls').waitFor({ state: 'visible' });
      await peer.locator('#notice').waitFor({ state: 'visible', timeout: 15_000 });
      await peer.locator('#room-controls').waitFor({ state: 'visible' });
      await alsoInHindi(peer, async (what) => {
        assertLayout(await readLayout(peer, 'dashboard'), what);
        const lines = await peer.locator('#notice-dismiss').evaluate((el) => {
          const words = document.createRange();
          words.selectNodeContents(el);
          return new Set(Array.from(words.getClientRects(), ({ top }) => Math.round(top))).size;
        });
        assert.strictEqual(lines, 1, `${what}: the button of the notice breaks into ${lines} lines`);
      }, `peer after host left ${width}px`);
      assert.deepStrictEqual(peerErrors, [], `${width}px peer browser console errors`);
    } finally {
      await peerContext.close();
    }

    assert.deepStrictEqual(consoleErrors, [], `${width}px browser console errors`);
    console.log(`PASS mobile layout ${width}px`);
  } finally {
    await context.close();
  }
}

// Stage 52: the page two devices write and draw on, in every window and both languages: asked for,
// open on both, with something that arrived under it, rung, and beside a call; and a call beside
// the other's screen. `tall`: opened on a phone held upright, which makes a page of that shape.
// Every button can be reached and says all it has to, and nothing lies on the page or the screen.
// Since Stage 53 also each kind of call by itself, with what More holds.
// A call that rings and can be answered: for its first moment it takes no press, which was on its way elsewhere.
const rings = (device) => device.waitForFunction(() => /^call-view(?=.*is-ringing)(?!.*is-new)/.test(document.querySelector('#call-view').className), null, { timeout: 10_000 });

async function runSharedPage(browser, baseUrl, tall) {
  const label = tall ? 'the shared page of a phone' : 'the shared page';
  const contexts = [];
  const errors = [];
  const open = async (address) => {
    const [width, height] = tall ? [390, 844] : [1280, 800];
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    contexts.push(context);
    const device = await context.newPage();
    errors.push(collectErrors(device));
    await letWorkletsRun(device);
    await device.goto(address, { waitUntil: 'domcontentloaded' });
    await device.evaluate(fakeDevices);
    return device;
  };
  const press = (device, selector) => device.locator(selector).last().evaluate((el) => el.click());
  const speak = async (device, lang) => {
    if (await device.evaluate(() => document.documentElement.lang) === lang) return;
    await press(device, '#language-switch');
    await device.waitForFunction((l) => document.documentElement.lang === l, lang, { timeout: 10_000 });
  };
  // `within`: whose buttons have to be reached; `atOnce`: those that are in sight without moving
  // anything; `whole`: what nothing may lie on; `large`: the one of it that matters most, and the
  // least part of the window it has to take.
  const fits = async (device, what, { within, shown, atOnce = [], whole = [], large = null }) => {
    for (const lang of ['en', 'hi']) {
      await speak(device, lang);
      for (const [width, height] of SHARED_VIEWPORTS) {
        const where = `${label}, ${what}, ${width} by ${height}${lang === 'hi' ? ' in Hindi' : ''}`;
        await device.setViewportSize({ width, height });
        await device.evaluate(() => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 0)); }));
        await assertVisible(device, typeof shown === 'function' ? shown(width, height) : shown, where);
        assertLayout(await readLayout(device, 'dashboard'), where);
        for (const more of await device.locator('#board-more').isVisible() && within.includes('#board-view') ? [false, true] : [false]) {
          if (more) await press(device, '#board-more');
          const wrong = await device.evaluate(([roots, first, clear, [largest, least] = []]) => {
            const found = [];
            document.querySelector('#call-view').scrollTop = 0;
            for (const selector of first) {
              const el = document.querySelector(selector);
              const box = el.getBoundingClientRect();
              for (const y of [box.top + 2, box.bottom - 2]) if (!el.contains(document.elementFromPoint(box.left + box.width / 2, y))) found.push(`${selector} is not in sight at once`);
            }
            for (const el of document.querySelectorAll(roots.map((root) => `${root} :is(button, label:not(.field-label), input[type="range"])`).join())) {
              if (!el.getClientRects().length) continue;
              el.scrollIntoView({ block: 'center', behavior: 'instant' });
              const box = el.getBoundingClientRect();
              const name = el.textContent.trim() || el.querySelector('[aria-label]')?.getAttribute('aria-label') || el.id;
              if (box.height < 43.5) found.push(`${name} is ${Math.round(box.height)}px high`);
              if (el.scrollWidth > el.clientWidth + 1) found.push(`${name} is cut off`);
              const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
              if (!el.contains(top)) found.push(`${name} lies under ${top && (top.id || top.className || top.tagName)}`);
            }
            const box = (selector) => document.querySelector(selector).getBoundingClientRect();
            const call = box('#call-view');
            for (const selector of clear) {
              const one = box(selector);
              if (one.left < -1 || one.top < -1 || one.right > innerWidth + 1 || one.bottom > innerHeight + 1) found.push(`${selector} is not all in the window`);
              if (call.width && call.left < one.right - 1 && one.left < call.right - 1 && call.top < one.bottom - 1 && one.top < call.bottom - 1) found.push(`the call lies on ${selector}`);
            }
            const one = largest && box(largest);
            const share = one ? (one.width * one.height) / (innerWidth * innerHeight) : 1;
            if (share < least) found.push(`${largest} takes only ${Math.round(100 * share)} % of the window`);
            // Made small beside them, a call has the time in one line with the name.
            const [name, time] = [box('#call-title'), box('#call-clock')];
            if (name.width && time.width && getComputedStyle(document.querySelector('.call-copy')).display === 'grid'
              && (Math.abs(name.bottom - time.bottom) > 3 || Math.abs(name.left - box('.call-copy').left) > 1 || time.left < name.right)) found.push('the time is not beside the name');
            return found;
          }, [within, atOnce, more ? [] : whole, more ? [] : large || []]);
          assert.deepStrictEqual(wrong, [], `${where}${more ? ', with more' : ''}`);
          if (more) await press(device, '#board-more');
        }
      }
    }
    await speak(device, 'en');
  };
  const ready = (device) => device.waitForFunction(() => document.querySelector('#write-draw').disabled === false && document.querySelector('#talk-live').disabled === false, null, { timeout: 20_000 });
  // A call with nothing beside it, and then with what More holds.
  const alone = async (device, what, shown) => {
    const buttons = ['#call-more', '#call-end'];
    await fits(device, what, { within: ['#call-view'], shown: [...shown, ...buttons], atOnce: [...shown.filter((one) => one === '#call-hold'), ...buttons] });
    await press(device, '#call-more');
    await fits(device, `${what}, with more`, { within: ['#call-view'], shown: ['#call-disguise-row', ...buttons], atOnce: buttons });
    await press(device, '#call-more');
  };
  const page = (least) => ({ whole: ['#board-page', '.board-ways', '#board-undo', '#board-more'], large: ['#board-page', least] });
  const onPage = ['#board-page', '#board-undo', '#board-hide', '#board-close'];

  try {
    const host = await open(`${baseUrl}?dashboard=1`);
    await host.locator('#launchpad-host').click();
    await host.locator('#include-passphrase-link').check();
    const guest = await open(await host.locator('#join-link').inputValue());
    await Promise.all([ready(host), ready(guest)]);

    await press(host, '#write-draw');
    await guest.locator('#transfers .transfer-action', { hasText: 'Open it' }).waitFor({ timeout: 10_000 });
    await fits(guest, 'asked to it', { within: ['#transfers'], shown: ['#transfers .transfer-in .btn-primary'] });
    await press(guest, '#transfers .transfer-in .btn-primary');
    await host.waitForFunction(() => /^With /.test(document.querySelector('#board-state').textContent), null, { timeout: 10_000 });
    await fits(host, 'open', { within: ['#board-view'], shown: [...onPage, '#board-state'], ...page(0.25) });

    await press(guest, '#board-hide');
    await guest.locator('#message-input').fill('The door code is 4711.');
    await guest.locator('#send-message').click();
    await host.locator('#board-question').waitFor({ state: 'visible', timeout: 10_000 });
    await fits(host, 'something arrived', { within: ['#board-view'], shown: [...onPage, '#board-question'], ...page(0.25) });
    await press(host, '#board-question .btn:not(.btn-primary)');

    await press(guest, '#talk-live');
    await rings(host);
    await fits(host, 'rung', { within: ['#call-view'], shown: ['#call-title', '#call-answer', '#call-decline'] });
    await press(host, '#call-answer');
    await host.waitForFunction(() => !document.querySelector('#call-clock').hidden, null, { timeout: 20_000 });
    const inCall = [...onPage, '#call-mute', '#call-camera', '#call-end'];
    await fits(host, 'beside a call', { within: ['#board-view', '#call-view'], shown: inCall, ...page(0.2) });
    // In every language a call with nothing to tell keeps to its name and its time.
    await speak(host, 'hi');
    await host.setViewportSize({ width: 390, height: 664 });
    for (let twice = 0; twice < 2; twice += 1) await press(host, '#call-mute');
    assert.strictEqual(await host.locator('#call-state').isVisible(), false, `${label}, beside a call in Hindi: it takes a line to say that it is live`);
    await trouble(host, true);
    await fits(host, 'beside a call with troubles', { within: ['#board-view', '#call-view'], shown: [...inCall, '#call-notice p'], ...page(0.11) });
    await trouble(host, false);
    for (const device of [host, guest]) await press(device, '#call-camera');
    for (const device of [host, guest]) await device.waitForFunction(() => document.querySelector('.call-remote').videoWidth > 0, null, { timeout: 20_000 });
    // On the smallest phones the page takes the room of the face.
    const roomForAFace = (width, height) => (height < 500 ? width >= 760 : width >= 350);
    await fits(host, 'beside a call with cameras', {
      within: ['#board-view', '#call-view'], shown: (...size) => (roomForAFace(...size) ? [...inCall, '.call-remote'] : inCall), ...page(0.2),
    });

    await press(host, '#board-hide');
    await alone(host, 'a call with cameras', ['#call-media', '.call-remote', '#call-self', '#call-title', '#call-clock', '#call-mute', '#call-camera']);
    await press(host, '#show-screen');
    await guest.locator('#transfers .transfer-action', { hasText: /^Watch$/ }).waitFor({ timeout: 10_000 });
    await press(guest, '#transfers .transfer-in .btn-primary');
    await guest.waitForFunction(() => document.querySelector('#screen-view').classList.contains('has-picture'), null, { timeout: 20_000 });
    const screen = (least) => ({ whole: ['#screen-video', '.screen-view-bar'], large: ['#screen-video', least] });
    await fits(guest, 'a screen beside a call', { within: ['#screen-view', '#call-view'], shown: ['#screen-video', '#screen-point', '#screen-stop-watching', '#call-end'], ...screen(0.19) });
    await press(guest, '#call-end');
    await guest.waitForFunction(() => document.querySelector('#call-view').hidden, null, { timeout: 10_000 });
    await fits(guest, 'a screen', { within: ['#screen-view'], shown: ['#screen-video', '#screen-point', '#screen-stop-watching'], ...screen(0.34) });

    // Stage 53: the other two kinds of a call have a button to hold.
    await press(guest, '#screen-stop-watching');
    await press(host, '#write-draw');
    for (const [start, what] of [['#hold-talk', 'a walkie-talkie'], ['#watch-room', 'a room that is watched']]) {
      await guest.waitForFunction((el) => document.querySelector(el).disabled === false, start, { timeout: 20_000 });
      await press(guest, start);
      if (start === '#watch-room') {
        await guest.waitForFunction(() => document.querySelector('#room-start').disabled === false, null, { timeout: 10_000 });
        await press(guest, '#room-start');
      }
      await rings(host);
      await press(host, '#call-answer');
      await host.waitForFunction(() => !document.querySelector('#call-hold').hidden && !document.querySelector('#call-clock').hidden, null, { timeout: 20_000 });
      await fits(host, `beside ${what}`, { within: ['#board-view', '#call-view'], shown: [...onPage, '#call-hold', '#call-end'], ...page(0.11) });
      await press(host, '#board-hide');
      await alone(host, what, ['#call-title', '#call-clock', '#call-hold', ...(start === '#watch-room' ? ['#call-media', '.call-remote', '#call-loud-mark'] : [])]);
      await press(host, '#write-draw');
      await press(host, '#call-end');
      await host.waitForFunction(() => document.querySelector('#call-view').hidden, null, { timeout: 10_000 });
    }

    // Stage 55: a call whose connection broke, and is not back yet. The other device takes in no offer.
    await guest.waitForFunction(() => document.querySelector('#talk-live').disabled === false, null, { timeout: 20_000 });
    await press(guest, '#talk-live');
    await rings(host);
    await press(host, '#call-answer');
    await host.waitForFunction(() => !document.querySelector('#call-clock').hidden, null, { timeout: 20_000 });
    await press(host, '#call-camera');
    await host.waitForFunction(() => !document.querySelector('#call-self').hidden, null, { timeout: 20_000 });
    // However long it is looked at, it waits: the eight seconds after which it would go on over the relay do not
    // run out, nor the minute it is held for, nor the two in which the page reconnects.
    await host.evaluate(() => {
      const { setTimeout: wait } = window;
      window.setTimeout = (act, ms, ...more) => wait(act, ms >= 8_000 && ms <= 120_000 ? 900_000 : ms, ...more);
    });
    await guest.evaluate(() => {
      RTCPeerConnection.prototype.setRemoteDescription = () => new Promise(() => {});
      const { send } = RTCDataChannel.prototype;
      RTCDataChannel.prototype.send = function breaks() {
        RTCDataChannel.prototype.send = send;
        this.close();
      };
    });
    await host.waitForFunction(() => /^Reconnecting to .+…$/.test(document.querySelector('#call-title').textContent), null, { timeout: 20_000 });
    await fits(host, 'beside a call that waits', { within: ['#board-view', '#call-view'], shown: [...inCall, '#call-state'], ...page(0.11) });
    await press(host, '#board-hide');
    await fits(host, 'a call that waits', { within: ['#call-view'], shown: ['#call-title', '#call-state', '#call-mute', '#call-camera', '#call-end'], atOnce: ['#call-end'] });
    await press(host, '#call-end');
    await host.waitForFunction(() => document.querySelector('#call-view').hidden, null, { timeout: 10_000 });
    assert.deepStrictEqual(errors.flat(), [], `${label}: console errors`);
    console.log(`PASS ${label}: asked, open, with something arrived, rung, beside a screen and each kind of call, one that waits for its connection, and those by themselves, in ${SHARED_VIEWPORTS.length} windows, in English and Hindi`);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}

// Stage 53: the windows of the camera, of scanning, of blacking out, of sending by light and of a
// room to watch, step by step, in both languages, and in low windows too: a browser's own bars take
// their part of the screen. What each step is for is in view, nothing lies on its picture, the title
// stands where it does in the others, and no word is cut off.
const WINDOW_VIEWPORTS = [[320, 568], [390, 664], [667, 375], [844, 390], [768, 1024], [1366, 650], [1440, 900]];

async function runWindows(browser, baseUrl) {
  const contexts = [];
  const errors = [];
  const open = async (address) => {
    const context = await browser.newContext({ viewport: { width: 1366, height: 650 }, reducedMotion: 'reduce' });
    contexts.push(context);
    const device = await context.newPage();
    errors.push(collectErrors(device));
    await letWorkletsRun(device);
    await device.goto(address, { waitUntil: 'domcontentloaded' });
    await device.evaluate(fakeDevices);
    return device;
  };
  const press = (device, selector) => device.locator(selector).last().evaluate((el) => el.click());
  const titles = new Map();
  // `main`: the button the step is there for; `whole`: what nothing may lie on; `also`: what else is to be in sight.
  const fits = async (device, view, step, main, whole = null, also = []) => {
    for (const lang of ['en', 'hi']) {
      if (await device.evaluate(() => document.documentElement.lang) !== lang) await press(device, '#language-switch');
      await device.waitForFunction((l) => document.documentElement.lang === l, lang, { timeout: 10_000 });
      for (const [width, height] of WINDOW_VIEWPORTS) {
        const where = `${step}, ${width} by ${height}${lang === 'hi' ? ' in Hindi' : ''}`;
        await device.setViewportSize({ width, height });
        await device.evaluate(() => new Promise((done) => { requestAnimationFrame(() => setTimeout(done, 60)); }));
        assertLayout(await readLayout(device, 'dashboard'), where);
        const look = () => device.evaluate(([sheet, button, clear, more]) => {
          const window_ = document.querySelector(sheet);
          window_.scrollTop = 0;
          const inSight = (selector) => {
            const el = document.querySelector(selector);
            const box = el.getBoundingClientRect();
            // Inside its round corners.
            const across = [box.left + Math.max(box.width / 10, 8), box.left + box.width / 2, box.right - Math.max(box.width / 10, 8)];
            return across.every((x) => [box.top + 3, box.bottom - 3].every((y) => el.contains(document.elementFromPoint(x, y))));
          };
          return { title: Math.round(window_.querySelector('.card-title').getBoundingClientRect().top), main: inSight(button), whole: !clear || inSight(clear), out: more.filter((one) => !inSight(one)).join() };
        }, [view, main, whole, also]);
        // The codes take their new size with the next one, a third of a second later at most.
        let found = await look();
        for (const until = Date.now() + 1_500; !(found.main && found.whole && !found.out) && Date.now() < until;) {
          await device.waitForTimeout(50);
          found = await look();
        }
        assert(found.main, `${where}: ${main} is not in sight`);
        assert.strictEqual(found.out, '', `${where}: not in sight`);
        assert(found.whole, `${where}: something lies on ${whole}`);
        const size = `${width} ${height} ${lang}`;
        if (!titles.has(size)) titles.set(size, found.title);
        assert.strictEqual(found.title, titles.get(size), `${where}: the title is not where it was`);
      }
    }
  };

  try {
    const host = await open(`${baseUrl}?dashboard=1`);
    await press(host, '#light-card .btn');
    await press(host, '#light-view input[value="text"]');
    await host.locator('#light-text').fill('The key is under the blue pot by the gate.');
    await host.waitForFunction(() => !document.querySelector('#light-start').disabled);
    await fits(host, '#light-view', 'light, a text', '#light-start');
    await press(host, '#light-start');
    await host.waitForFunction(() => document.querySelector('#light-code').width > 1);
    await fits(host, '#light-view', 'light, sending', '#light-stop', '#light-code');
    await press(host, '#light-stop');
    await press(host, '#light-view input[value="files"]');
    await host.locator('#light-files').setInputFiles([{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') }]);
    await fits(host, '#light-view', 'light, files', '#light-start');
    // A camera that is refused: the button that asks for it again is in sight, in every window that has one.
    const refused = async (view, what, button) => {
      await host.waitForFunction((id) => { const el = document.querySelector(id); return !el.hidden && !el.disabled && ['Try again', 'फिर से कोशिश करें'].includes(el.textContent.trim()); }, button, { timeout: 10_000 });
      await fits(host, view, `${what}, the camera refused`, button);
      // In place of the picture a camera is drawn, in the middle, with what is said under it or under the window.
      const drawn = await host.evaluate((sheet) => {
        const stage = document.querySelector(`${sheet} .sheet-stage`);
        const mark = stage.querySelector('.mark').getBoundingClientRect();
        const box = stage.getBoundingClientRect();
        const said = stage.querySelector('.status-line')?.getBoundingClientRect() || { bottom: mark.bottom, height: 0 };
        return { state: stage.dataset.state, wide: mark.width, aside: mark.left + mark.right - box.left - box.right, low: mark.top + said.bottom - box.top - box.bottom, gap: said.height ? said.top - mark.bottom : 0 };
      }, view);
      assert(drawn.state === 'off' && drawn.wide === 96 && Math.abs(drawn.aside) < 1.5 && Math.abs(drawn.low) < 1.5 && Math.abs(drawn.gap) < 1.5, `${what}, the camera refused: what is drawn in its place: ${JSON.stringify(drawn)}`);
    };
    await host.evaluate(() => { window.__noCamera = true; });
    await press(host, '#light-view input[value="receive"]');
    await refused('#light-view', 'light', '#light-retry');
    await host.evaluate(() => { window.__noCamera = false; });
    await press(host, '#light-close');

    await host.locator('#launchpad-host').click();
    await host.locator('#include-passphrase-link').check();
    const guest = await open(await host.locator('#join-link').inputValue());
    await Promise.all([host, guest].map((device) => device.waitForFunction(() => document.querySelector('#watch-room').disabled === false && !document.querySelector('#transfer-controls').hidden, null, { timeout: 20_000 })));

    // A call, over whichever is open while it rings, and beside it from then on: what either is there for stays in
    // sight. So does the word that one was missed.
    const rung = async () => {
      await guest.waitForFunction(() => { const { textContent, disabled } = document.querySelector('#talk-live'); return textContent === 'Talk live' && !disabled; }, null, { timeout: 10_000 });
      await press(guest, '#talk-live');
      await rings(host);
    };
    const missed = async () => {
      await rung();
      await press(guest, '#call-end');
      await host.waitForFunction(() => !document.querySelector('#call-over').hidden && document.querySelector('#call-view').hidden, null, { timeout: 10_000 });
    };
    const withACall = async (view, what, main, close) => {
      await rung();
      await fits(host, view, `${what}, and a call that rings`, '#call-answer', null, ['#call-decline']);
      await press(host, '#call-answer');
      await guest.waitForFunction(() => !document.querySelector('#call-camera').hidden, null, { timeout: 15_000 });
      await press(guest, '#call-camera');
      await host.waitForFunction(() => document.querySelector('.call-remote:not([hidden])')?.videoWidth > 0, null, { timeout: 15_000 });
      await fits(host, view, `${what}, beside a call`, main, null, [close, '#call-mute', '#call-end']);
      await press(guest, '#call-end');
      await host.waitForFunction(() => document.querySelector('#call-view').hidden, null, { timeout: 10_000 });
      await missed();
      await fits(host, view, `${what}, and a call that was missed`, main, null, [close, '#call-over-close']);
      await press(host, '#call-over-close');
    };

    await host.evaluate(() => { window.__noCamera = true; });
    for (const [open, view, what, button, close] of [
      ['#watch-room', '#room-sheet', 'a room to watch', '#room-start', '#room-close'],
      ['#open-scan', '#scan-view', 'scanning', '#scan-shoot', '#scan-close'],
      ['#open-capture', '#capture-view', 'the camera', '#capture-shoot', '#capture-close'],
    ]) {
      await press(host, open);
      await refused(view, what, button);
      await press(host, close);
    }
    await host.evaluate(() => { window.__noCamera = false; });

    await press(host, '#watch-room');
    await host.waitForFunction(() => !document.querySelector('#room-start').disabled, null, { timeout: 10_000 });
    await fits(host, '#room-sheet', 'a room to watch', '#room-start', '#room-stage');
    await press(host, '#room-close');

    await press(host, '#open-scan');
    await host.waitForFunction(() => !document.querySelector('#scan-shoot').disabled, null, { timeout: 10_000 });
    if (await host.locator('#scan-auto').isChecked()) await press(host, '#scan-auto');
    await fits(host, '#scan-view', 'scanning', '#scan-shoot', '#scan-view .sheet-stage');
    await withACall('#scan-view', 'scanning', '#scan-shoot', '#scan-close');
    await press(host, '#scan-shoot');
    await host.waitForFunction(() => document.querySelector('#scan-view').dataset.step === 'review', null, { timeout: 15_000 });
    await fits(host, '#scan-view', 'a page scanned', '#scan-use', '#scan-view .sheet-stage');
    await withACall('#scan-view', 'a page scanned', '#scan-use', '#scan-close');
    await press(host, '#scan-fit');
    await fits(host, '#scan-view', 'its corners', '#scan-fit-done', '#scan-view .sheet-stage');
    await press(host, '#scan-fit-cancel');
    // The first press says that the page will be gone.
    await press(host, '#scan-close');
    await host.waitForTimeout(700);
    await press(host, '#scan-close');
    await host.waitForFunction(() => !document.querySelector('#scan-view').open);

    await press(host, '#open-capture');
    await host.waitForFunction(() => !document.querySelector('#capture-shoot').disabled, null, { timeout: 10_000 });
    await fits(host, '#capture-view', 'the camera', '#capture-shoot', '#capture-view .sheet-stage');
    await press(host, '#capture-shoot');
    await host.locator('#capture-use').waitFor({ state: 'visible', timeout: 10_000 });
    await fits(host, '#capture-view', 'a photo taken', '#capture-use', '#capture-view .sheet-stage');
    await press(host, '#capture-close');

    await host.locator('#file-input').setInputFiles([await photoOfPaper(host), { ...await photoOfPaper(host), name: 'other.jpg' }]);
    await host.waitForFunction(() => !document.querySelector('#edit-photos').hidden, null, { timeout: 10_000 });
    await press(host, '#edit-photos');
    await host.waitForFunction(() => document.querySelector('#editor-canvas').width > 1, null, { timeout: 10_000 });
    await fits(host, '#editor-view', 'blacking out', '#editor-done', '#editor-view .sheet-stage');
    await withACall('#editor-view', 'blacking out', '#editor-done', '#editor-cancel');
    await press(host, '#editor-cancel');
    // On the page it stands clear of the foot, whole.
    await missed();
    for (const [width, height] of WINDOW_VIEWPORTS) {
      await host.setViewportSize({ width, height });
      const lies = await host.locator('#call-over').evaluate((el) => { const { left, top, right, bottom } = el.getBoundingClientRect(); return left >= 10 && top >= 10 && right <= innerWidth - 10 && bottom <= innerHeight - 10 && el.scrollHeight <= el.clientHeight; });
      assert(lies, `a call that was missed, on the page ${width} by ${height}: it is cut off`);
    }
    await press(host, '#note-start');
    await withACall('#note-view', 'a sealed note', '#note-close', '#note-close');
    await press(host, '#note-close');
    await press(host, '#light-send-start');
    await host.locator('#light-text').fill('The key is under the blue pot by the gate.');
    await host.waitForFunction(() => !document.querySelector('#light-start').disabled);
    await withACall('#light-view', 'light', '#light-start', '#light-close');
    // The longest that is told over a window.
    await press(guest, '#disconnect');
    await host.waitForFunction(() => !document.querySelector('#light-view > #call-over').hidden, null, { timeout: 10_000 });
    await fits(host, '#light-view', 'light, and that the other device left', '#light-start', null, ['#light-close', '#call-over-close']);
    await press(host, '#light-close');
    assert.deepStrictEqual(errors.flat(), [], 'the windows: console errors');
    console.log('PASS the windows, step by step');
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}

// Stage 53: whoever presses a button sees what comes of it, without looking for it up or down the
// page, and a new step begins at its beginning. Each button is pressed where it first comes into
// the window from below, and twice, as many people press: it comes to the same as once. Only what
// is switched on and off is pressed once.
const STEP_VIEWPORTS = [[320, 568], [390, 664], [1366, 650]];

async function runSteps(browser, baseUrl, [width, height]) {
  const contexts = [];
  const errors = [];
  const at = (step) => `${step}, ${width} by ${height}`;
  const open = async () => {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', permissions: ['clipboard-read', 'clipboard-write'] });
    contexts.push(context);
    const device = await context.newPage();
    device.on('dialog', (dialog) => dialog.accept());
    errors.push(collectErrors(device));
    await device.goto(`${baseUrl}?dashboard=1`, { waitUntil: 'domcontentloaded' });
    await device.evaluate(fakeDevices);
    return device;
  };
  const reach = (device, selector, block = 'end') => device.locator(selector).evaluate((el, where) => el.scrollIntoView({ block: where, behavior: 'instant' }), block);
  const press = async (device, selector, { block, once = false } = {}) => {
    await device.waitForFunction(() => !window.__e2ePressed);
    await reach(device, selector, block);
    const button = device.locator(selector);
    await button.click({ trial: true });
    const { x, y, width: wide, height: high } = await button.boundingBox();
    await device.mouse.click(x + wide / 2, y + high / 2);
    if (once) return;
    await device.waitForTimeout(180);
    await device.mouse.click(x + wide / 2, y + high / 2);
  };
  const says = async (device, selector, words) => {
    const read = () => device.locator(selector).textContent();
    let said = await read();
    for (const until = Date.now() + 10_000; said !== words && Date.now() < until;) {
      await device.waitForTimeout(25);
      said = await read();
    }
    assert.strictEqual(said, words, `${width} by ${height}: ${selector}`);
  };
  // Whole in the window, with nothing over it.
  const sees = async (device, step, ...selectors) => {
    const look = () => device.evaluate((list) => list.filter((selector) => {
      const el = document.querySelector(selector);
      if (!el) return true;
      const box = el.getBoundingClientRect();
      const clear = (y) => el.contains(document.elementFromPoint(box.left + box.width / 2, y));
      return !(box.height > 0 && box.top >= -1 && box.bottom <= innerHeight + 1 && clear(box.top + 2) && clear(box.bottom - 2));
    }), selectors);
    let missing = await look();
    for (const until = Date.now() + 5_000; missing.length && Date.now() < until;) {
      await device.waitForTimeout(50);
      missing = await look();
    }
    const where = missing.length ? await device.evaluate((list) => list.map((selector) => { const box = document.querySelector(selector)?.getBoundingClientRect(); return box && [box.top, box.bottom].map(Math.round).join(' to '); }), missing) : [];
    assert.deepStrictEqual(missing, [], `${at(step)}: not in sight, but at ${where}`);
  };

  try {
    const [host, guest] = [await open(), await open()];

    const makeRoom = async () => {
      await press(host, '#launchpad-host');
      await host.waitForFunction(() => /^\d{3} \d{3} \d{3}$/.test(document.querySelector('#join-code-value').textContent), null, { timeout: 10_000 });
      return host.locator('#join-code-value').textContent();
    };

    // A device nearby is asked where it is drawn, and both are told there, one after the other.
    const nameOf = (device) => device.waitForFunction(() => /^This device appears as ([^.]+)\./.exec(document.querySelector('#nearby-status').textContent)?.[1], null, { timeout: 10_000 }).then((name) => name.jsonValue());
    const [hostName, guestName] = [await nameOf(host), await nameOf(guest)];
    const near = '#thread-there [data-id]';
    await host.locator(near).waitFor({ timeout: 10_000 });
    await sees(host, 'a device nearby', near, `${near} .thread-name`);
    await host.locator(near).click();
    await sees(host, 'a device asked', '#nearby-request-text', '#nearby-withdraw');
    await says(host, '#nearby-request-text', `Waiting for ${guestName} to answer…`);
    await sees(guest, 'asked by a device', '#nearby-request-text', '#nearby-accept', '#nearby-decline');
    await press(host, '#nearby-withdraw');
    await says(guest, '#status', `${hostName} stopped asking.`);
    await sees(guest, 'asked no longer', '#guide-detail');
    await host.locator(near).click();
    await guest.locator('#nearby-decline').waitFor({ timeout: 10_000 });
    await press(guest, '#nearby-decline');
    await says(host, '#status', `${guestName} said no.`);
    await sees(host, 'the other said no', '#guide-detail');

    // A code whose room is gone: the notice is at the top of the page, and the button at the foot
    // of the screen says it beside the field and goes there.
    const gone = await makeRoom();
    await press(host, '#disconnect');
    await sees(host, 'the room left', '#guide-title');
    await guest.locator('#join-code-input').fill(gone);
    await press(guest, '#join-with-code', { block: 'center' });
    await says(guest, '#notice-title', 'No room has that code');
    await sees(guest, 'a dead code', '#way-there', '#join-code-input');
    await says(guest, '#way-there', 'No room has that code');
    await guest.locator('#way-there').click();
    await sees(guest, 'a dead code, told', '#notice-title', '#notice-text');
    await guest.waitForFunction(() => document.querySelector('#way-there').hidden, null, { timeout: 10_000 });

    const code = await makeRoom();
    await sees(host, 'a room made', '#join-code-value', height < 600 ? '#invite-card .card-title' : '#guide-title');
    const wide = await host.locator('#copy-join-link').evaluate((el) => el.getBoundingClientRect().width);
    await press(host, '#copy-join-link');
    await says(host, '#copy-join-link', 'Copied');
    await sees(host, 'the link copied', '#copy-join-link');
    const answered = await host.locator('#copy-join-link').evaluate((el) => el.getBoundingClientRect().width);
    assert(Math.abs(answered - wide) < 1, `${at('the link copied')}: the button went from ${wide} to ${answered} px`);
    await says(host, '#copy-join-link', 'Copy link');
    await press(host, '#show-invite-qr');
    await sees(host, 'the invite as a QR code', '#invite-qr-canvas');

    await guest.locator('#join-code-input').fill(code);
    await press(guest, '#join-with-code');
    await Promise.all([host, guest].map((device) => device.waitForFunction(() => document.querySelector('#talk-live').disabled === false, null, { timeout: 20_000 })));
    for (const device of [host, guest]) await sees(device, 'connected', '#guide-title', ...(width < 768 ? ['#guide-ways'] : []));

    await press(guest, '#security-toggle', { once: true });
    await press(guest, '#check-show', { once: true });
    await sees(guest, 'the security code as a QR code', '#check-qr');
    await press(guest, '#check-scan', { once: true });
    await sees(guest, 'scanning theirs', '#check-camera');
    await press(guest, '#check-scan', { once: true });

    // What cannot go as it is ticked: said under Send, until it is ticked otherwise.
    await reach(host, '#choose-files-label');
    await host.locator('#file-input').setInputFiles([{ name: 'beach.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a photo') }]);
    await host.waitForFunction(() => !document.querySelector('#send-file').disabled, null, { timeout: 15_000 });
    await sees(host, 'a file chosen', '#send-file', '#send-gate-reason');
    await host.locator('#print-only').check();
    await press(host, '#send-file');
    await says(host, '#send-gate-reason', 'beach.jpg cannot be printed as it is: untick Print only to send it as a file');
    await sees(host, 'a file that cannot be printed', '#send-gate-reason');
    assert(await host.locator('#send-file').isDisabled(), at('a file that cannot be printed is not offered again'));
    await host.locator('#print-only').uncheck();
    await says(host, '#send-gate-reason', 'Ready to send');

    await press(host, '#send-file');
    await sees(host, 'Send pressed', '#transfers .transfer-out:not([hidden]) .transfer-title', '#transfers .transfer-out:not([hidden]) .transfer-status');
    const arrived = (n, what) => guest.locator('#transfers .transfer-in').count().then((count) => assert.strictEqual(count, n, at(`${what} went ${count - n + 1} times`)));
    await press(guest, '#transfers .transfer-in .transfer-action:text-is("Download")');
    await sees(host, 'delivered', '#transfers .transfer-out[data-done] .transfer-title', '#transfers .transfer-out[data-done] .transfer-status');
    await arrived(1, 'the file');

    // An empty folder let go over the page.
    await host.evaluate(() => {
      const drop = new Event('drop', { bubbles: true, cancelable: true });
      drop.dataTransfer = { types: ['Files'], files: [], items: [] };
      document.body.dispatchEvent(drop);
    });
    await says(host, '#send-dropzone-hint', 'Nothing you dropped can be sent. Use Choose files or Choose a folder.');
    await sees(host, 'nothing in the drop', '#send-dropzone-hint');

    await host.locator('#message-input').fill('We are at the harbour.');
    await press(host, '#send-message');
    await says(host, '#send-message', 'Sent');
    await sees(host, 'a message sent', '#send-message');
    await says(host, '#send-message', 'Send message');
    await arrived(2, 'the message');

    // A call is in sight on both, wherever their pages stand, and what comes next is above it.
    await press(host, '#talk-live', { once: true });
    await sees(host, 'calling', '#call-title', '#call-end');
    await sees(guest, 'called', '#call-title', '#call-answer', '#call-decline');
    await press(guest, '#call-answer');
    for (const device of [host, guest]) await sees(device, 'in a call', '#call-title', '#call-mute', '#call-end');
    await reach(host, '#choose-files-label');
    await host.locator('#file-input').setInputFiles([{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') }]);
    await sees(host, 'a file chosen in a call', '#send-file', '#send-gate-reason');
    await host.locator('#send-file').click();
    await sees(host, 'Send pressed in a call', '#transfers .transfer:last-child .transfer-title', '#transfers .transfer:last-child .transfer-status');
    await guest.locator('#call-end').click();
    await Promise.all([host, guest].map((device) => device.locator('#call-view').waitFor({ state: 'hidden', timeout: 10_000 })));
    // Why it is over stands where the call was, and is put away there.
    await sees(host, 'a call the other ended', '#call-over-title', '#call-over-says', '#call-over-close');
    await press(host, '#call-over-close');

    await press(host, '#show-screen', { once: true });
    await says(host, '#show-screen', 'Stop showing');
    await sees(host, 'the screen shown', '#show-screen');
    await guest.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await says(guest, '#way-there', 'Files to accept or decline');
    await press(host, '#show-screen', { once: true });
    await says(host, '#show-screen', 'Show my screen');

    await press(host, '#add-device');
    await sees(host, 'one more device', '#join-code-value');
    await reach(host, '#message-input');
    await press(guest, '#disconnect');
    await says(host, '#notice-title', 'The connection to the other device ended');
    await sees(host, 'the other device left', '#guide-title', '#notice-title');

    await press(guest, '#start-qr-camera');
    await sees(guest, 'scanning an invite', '#qr-camera-preview');
    const apart = await open();
    await press(apart, '#offline-show');
    await sees(apart, 'connecting without internet', '#offline-qr-canvas');
    await press(apart, '#offline-pair-scan');
    await sees(apart, 'scanning the answer', '#offline-camera');
    const other = await open();
    await press(other, '#offline-scan');
    await sees(other, 'scanning first', '#offline-camera');

    assert.deepStrictEqual(errors.flat(), [], `${at('steps')}: browser errors`);
    console.log(`PASS every press shows what comes of it, ${width} by ${height}: codes, cameras, Send, messages, calls and what goes wrong`);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
}

async function assertHidden(page, selectors, label) {
  for (const selector of selectors) {
    const element = page.locator(selector).first();
    assert.strictEqual(await element.isVisible(), false, `${label}: ${selector} should not be on screen`);
  }
}

function collectErrors(page) {
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

async function landingVisit(browser, options = {}) {
  const context = await browser.newContext(options);
  await context.addInitScript(watchVisit);
  return { context, page: await context.newPage() };
}

// The intro on a large and on a very small screen.
async function runIntroAtSize(browser, baseUrl, viewport) {
  const { context, page } = await landingVisit(browser, { viewport });
  const errors = collectErrors(page);
  try {
    const releaseLanding = await holdLanding(page);
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await assertPreloader(page, viewport.width, releaseLanding);
    await waitForLanding(page);
    assert.deepStrictEqual(errors, [], `intro ${viewport.width}x${viewport.height}: console errors`);
    console.log(`PASS intro ${viewport.width}x${viewport.height}`);
  } finally {
    await context.close();
  }
}

// With motion switched off the intro has nothing to play: it gives way at once, and the
// example on the landing page is one still moment.
async function runReducedMotion(browser, baseUrl) {
  const { context, page } = await landingVisit(browser, { viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.locator('#atonashi-preloader').waitFor({ state: 'hidden', timeout: 6_000 });
    await waitForLanding(page);
    assert.strictEqual(await page.evaluate(() => document.querySelector('main.app').inert), false, 'reduced motion: the intro did not release the page');
    const visit = await page.evaluate(() => window.__visit);
    assert(visit.doneAt - visit.readyAt < 1_000, `reduced motion: the intro stayed ${Math.round(visit.doneAt - visit.readyAt)} ms after the page was there`);
    const line = () => page.locator(`${COMPUTER} .scene-progress p span`).textContent();
    const before = await line();
    await page.waitForTimeout(900);
    assert.strictEqual(await line(), before, 'reduced motion: the example moves');
    assert(/^4 of 5 files · 45%$/.test(before), `reduced motion: the example is not the still moment, got "${before}"`);
    // Stage 53: with motion off every picture stands finished, so words that a picture would cut
    // off at the end of its movement show here; while it moves they cannot be judged.
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      assertLayout(await readLayout(page, 'landing'), `reduced motion ${width}px`);
    }
    console.log('PASS reduced motion');
  } finally {
    await context.close();
  }
}

// Stage 53: a name of the overview opened in a tab of its own. Once the intro has given way, the
// page stands at its entry in the guide.
async function runGuideLink(browser, baseUrl) {
  for (const viewport of [{ width: 390, height: 664 }, { width: 1366, height: 768 }]) {
    const { context, page } = await landingVisit(browser, { viewport });
    try {
      const errors = collectErrors(page);
      const address = `${baseUrl}#guide-send-scan-a-paper`;
      await page.goto(address, { waitUntil: 'domcontentloaded' });
      await page.locator('#atonashi-preloader').waitFor({ state: 'hidden', timeout: 10_000 });
      await assertShownInGuide(page, 'guide-send-scan-a-paper', `a name opened in its own tab, ${viewport.width}px`);
      assert.strictEqual(page.url(), address, 'the address of a name opened in its own tab');
      assert.deepStrictEqual(errors, [], 'a name opened in its own tab: console errors');
    } finally {
      await context.close();
    }
  }
  console.log('PASS a name of the overview, opened in its own tab');
}

// Nobody clicks and nothing is slow: the intro plays out, then opens by itself.
async function runIntroPlays(browser, baseUrl) {
  const { context, page } = await landingVisit(browser, { viewport: { width: 390, height: 844 } });
  try {
    await page.goto(baseUrl, { waitUntil: 'commit' });
    await page.locator('#atonashi-preloader').waitFor({ state: 'visible', timeout: 10_000 });
    await page.locator('#atonashi-preloader').waitFor({ state: 'hidden', timeout: 10_000 });
    await page.waitForFunction(() => window.__visit.readyAt > 0 && window.__visit.doneAt > 0);
    const visit = await page.evaluate(() => window.__visit);
    assert(visit.doneAt >= 1_700, `the intro was gone after ${Math.round(visit.doneAt)} ms, before it had played`);
    // And it does not linger: gone within its exit of the later of the two things it waits for.
    const waited = visit.doneAt - Math.max(visit.readyAt, 1_700);
    assert(waited < 1_500, `the intro stayed ${Math.round(waited)} ms after it had played and the page was there`);
    assert.strictEqual(await landingWorks(page), true, 'the intro opened onto a landing page that did not work');
    assert.strictEqual(await page.evaluate(() => document.querySelector('#atonashi-preloader-status').textContent), 'Ready', 'intro: status once the page is there');
    console.log('PASS intro plays and opens by itself');
  } finally {
    await context.close();
  }
}

// "Skip intro" skips: the intro goes as soon as the page is there, without playing out.
async function runSkipIntro(browser, baseUrl) {
  const { context, page } = await landingVisit(browser, { viewport: { width: 390, height: 844 } });
  try {
    await page.goto(baseUrl, { waitUntil: 'commit' });
    await page.locator('#atonashi-preloader-skip').click();
    const clickedAt = await page.evaluate(() => performance.now());
    await page.locator('#atonashi-preloader').waitFor({ state: 'hidden', timeout: 8_000 });
    await page.waitForFunction(() => window.__visit.readyAt > 0 && window.__visit.doneAt > 0);
    const visit = await page.evaluate(() => window.__visit);
    // Gone within the time its exit takes, counted from the click or from the page being
    // there, whichever came last. Played out, it would take 1.7 s and the exit on top.
    const waited = visit.doneAt - Math.max(clickedAt, visit.readyAt);
    assert(waited < 1_400, `skipped intro was gone ${Math.round(waited)} ms after it could go (click ${Math.round(clickedAt)}, page ${Math.round(visit.readyAt)}, gone ${Math.round(visit.doneAt)})`);
    assert.strictEqual(await landingWorks(page), true, 'skipped intro: no working landing page behind it');
    console.log('PASS skip intro');
  } finally {
    await context.close();
  }
}

// The landing page's script fails to arrive once. It is fetched again, and the intro waits
// for it. Who fetches it again depends on the browser: one that keeps a failed module as
// failed for the life of the page needs a new address from the app (`?attempt=1`, after
// 1.5 s); a newer one (Chrome 158 does) fetches the same address again by itself.
async function runLandingFetchedAgain(browser, baseUrl) {
  const { context, page } = await landingVisit(browser, { viewport: { width: 390, height: 844 } });
  const requests = watchRequests(page, baseUrl);
  try {
    let failed = 0;
    let releasedAt = 0;
    await page.route(LANDING_SCRIPT, async (route) => {
      if (failed === 0) {
        failed += 1;
        return route.abort();
      }
      // The fetch that succeeds is slow: the intro must still be there when it arrives.
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      releasedAt = Date.now();
      return route.continue();
    });
    await page.goto(baseUrl, { waitUntil: 'commit' });
    // Seen first: an element that is not in the document yet also counts as hidden.
    await page.locator('#atonashi-preloader').waitFor({ state: 'visible', timeout: 10_000 });
    await page.locator('#atonashi-preloader').waitFor({ state: 'hidden', timeout: 12_000 });
    assert.strictEqual(await landingWorks(page), true, 'landing fetched again: the intro opened onto a landing page that did not work');
    // The same clock on both sides: the page's time origin plus its own time.
    const doneAt = await page.evaluate(() => performance.timeOrigin + window.__visit.doneAt);
    assert(releasedAt > 0 && doneAt > releasedAt, `landing fetched again: the intro was gone ${Math.round(releasedAt - doneAt)} ms before the landing page was let through`);
    assert.strictEqual(await page.locator('.app-shell-landing').count(), 1, 'landing fetched again: not on the landing page');
    const fetched = JSON.stringify(requests.paths().filter((entry) => entry.startsWith('/landing-react/landing-react.js')));
    const newAddress = JSON.stringify(['/landing-react/landing-react.js', '/landing-react/landing-react.js?attempt=1']);
    const sameAddress = JSON.stringify(['/landing-react/landing-react.js', '/landing-react/landing-react.js']);
    assert(fetched === newAddress || fetched === sameAddress, `landing fetched again: fetches ${fetched}`);
    console.log(`PASS landing page fetched again after a failure (${fetched === newAddress ? 'under a new address' : 'by the browser itself'})`);
  } finally {
    await context.close();
  }
}

// The landing page never arrives. The intro does not stay for good, and it does not open
// onto an empty page: after its limit it shows the app, which works without the landing page.
async function runLandingNeverArrives(browser, baseUrl) {
  const { context, page } = await landingVisit(browser, { viewport: { width: 390, height: 844 } });
  try {
    await page.route(LANDING_SCRIPT, (route) => route.abort());
    await page.goto(baseUrl, { waitUntil: 'commit' });
    await page.waitForFunction(() => performance.now() > 6_000, null, { timeout: 10_000 });
    assert.strictEqual(await page.locator('#atonashi-preloader').isVisible(), true, 'landing never arrives: the intro gave up early');
    await page.locator('#atonashi-preloader').waitFor({ state: 'hidden', timeout: 12_000 });
    const doneAt = await page.evaluate(() => window.__visit.doneAt);
    assert(doneAt >= 12_000, `landing never arrives: the intro went after ${Math.round(doneAt)} ms`);
    await page.locator('.app-shell-dashboard').waitFor({ state: 'visible', timeout: 10_000 });
    await assertVisible(page, ['#guide', '#launchpad-host', '#join-card'], 'landing never arrives');
    assert.strictEqual(await page.evaluate(() => document.querySelector('main.app').inert), false, 'landing never arrives: the app is not usable');
    console.log('PASS landing page never arrives');
  } finally {
    await context.close();
  }
}

// One part of the app does not arrive, so none of it runs. The page has to say so, in the
// visitor's language and in front of whatever it was showing, and work once loaded again.
async function runPartMissing(browser, baseUrl) {
  for (const [what, address, says, view] of [
    ['a first visit', '', /did not load completely/, '.app-shell-landing'],
    ['a join link in Hindi', '?lang=hi#roomId=part-missing&autojoin=1', /पूरा लोड नहीं हुआ/, '.app-shell-dashboard'],
  ]) {
    const label = `a part of the app missing, ${what}`;
    // eslint-disable-next-line no-await-in-loop
    const context = await browser.newContext({ viewport: { width: 320, height: 568 } });
    try {
      /* eslint-disable no-await-in-loop */
      const page = await context.newPage();
      let missing = true;
      await page.route('**/live-relay.js*', (route) => (missing ? route.abort() : route.continue()));
      await page.goto(`${baseUrl}${address}`, { waitUntil: 'load' });
      const notice = page.locator('.no-app');
      await notice.waitFor({ state: 'visible', timeout: 10_000 });
      assert(says.test(await notice.innerText()), `${label}: the page says "${await notice.innerText()}"`);
      const state = await notice.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return {
          covers: box.left <= 0 && box.top <= 0 && box.right >= window.innerWidth && box.bottom >= window.innerHeight
            && el.contains(document.elementFromPoint(window.innerWidth / 2, window.innerHeight - 20)),
          fits: el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth,
          buttonHeight: Math.round(el.querySelector('button').getBoundingClientRect().height),
          focused: document.activeElement === el.querySelector('button'),
          restOutOfReach: Array.from(document.body.children).every((part) => part === el || part.inert),
        };
      });
      assert.deepStrictEqual(state, { covers: true, fits: true, buttonHeight: 44, focused: true, restOutOfReach: true }, label);
      missing = false;
      await notice.getByRole('button').click();
      await page.locator(view).waitFor({ state: 'visible', timeout: 10_000 });
      assert.strictEqual(await notice.count(), 0, `${label}: the message is still there after loading again`);
      /* eslint-enable no-await-in-loop */
    } finally {
      // eslint-disable-next-line no-await-in-loop
      await context.close();
    }
  }
  console.log('PASS a part of the app that does not arrive');
}

// A link straight to the dashboard, which is what a join link is: no intro, and nothing of
// the landing page is fetched until "About Atonashi" asks for it.
async function runDashboardLink(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 320, height: 900 } });
  const page = await context.newPage();
  const errors = collectErrors(page);
  const requests = watchRequests(page, baseUrl);
  try {
    await page.goto(`${baseUrl}?dashboard=1`, { waitUntil: 'domcontentloaded' });
    assert.strictEqual(await page.locator('#atonashi-preloader').isVisible(), false, 'dashboard link showed the intro');
    await page.locator('.app-shell-dashboard').waitFor({ state: 'visible' });
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    const unneeded = requests.paths().filter((entry) => (
      entry.startsWith('/landing-react/landing-react.js')
      || entry.startsWith('/vendor/')
      || entry.includes('-600-')
    ));
    assert.deepStrictEqual(unneeded, [], 'dashboard link fetched what only the landing page, the intro or a QR code needs');
    // Stage 53: the name and the headings here have the landing page's letters, from one file.
    assert.strictEqual(requests.paths().filter((entry) => entry.includes('sora')).length, 1, 'dashboard link: files of the font of the headings');
    assert.deepStrictEqual(await readFontProblems(page), [], 'dashboard link: fonts');
    // Its HTML is in the page, for anything that reads HTML, but out of sight and not working.
    assert.strictEqual(await page.locator('#landing-shell').isVisible(), false, 'dashboard link: the landing page shows');
    assert.strictEqual(await page.locator(LANDING_READY).count(), 0, 'dashboard link: the landing page was started');
    assertLayout(await readLayout(page, 'dashboard'), 'dashboard link 320px');

    await page.locator('#return-landing').click();
    await page.locator('.app-shell-landing').waitFor({ state: 'visible', timeout: 10_000 });
    await waitForLanding(page);
    await page.evaluate(() => document.fonts.ready);
    assert.deepStrictEqual(
      requests.paths().filter((entry) => entry.startsWith('/landing-react/landing-react.js')),
      ['/landing-react/landing-react.js'],
      'About Atonashi: fetches of the landing page',
    );
    await assertVisible(page, LANDING_SECTIONS, 'About Atonashi 320px');
    assertLayout(await readLayout(page, 'landing'), 'About Atonashi 320px');
    assert.deepStrictEqual(await readFontProblems(page), [], 'About Atonashi: fonts');

    await page.locator('#hero').getByRole('button', { name: 'Start a private room' }).click();
    await page.locator('.app-shell-dashboard').waitFor({ state: 'visible' });
    await page.locator('#return-landing').click();
    await page.locator('.app-shell-landing').waitFor({ state: 'visible' });
    assert.strictEqual(
      requests.paths().filter((entry) => entry.startsWith('/landing-react/landing-react.js')).length,
      1,
      'About Atonashi fetched the landing page a second time',
    );
    assert.deepStrictEqual(requests.outside(), [], 'dashboard link: requests that left the site');
    assert.deepStrictEqual(errors, [], 'dashboard link: console errors');
    console.log('PASS dashboard link and About Atonashi');
  } finally {
    await context.close();
  }
}

// "About Atonashi" when the landing page cannot be fetched: the dashboard stays, says why,
// and pressing again fetches again.
async function runAboutCannotLoad(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const requests = watchRequests(page, baseUrl);
  try {
    let blocked = true;
    await page.route(LANDING_SCRIPT, (route) => (blocked ? route.abort() : route.continue()));
    await page.goto(`${baseUrl}?dashboard=1`, { waitUntil: 'domcontentloaded' });
    await page.locator('.app-shell-dashboard').waitFor({ state: 'visible' });

    await page.locator('#return-landing').click();
    await page.waitForFunction(() => /Could not open the About page/.test(document.querySelector('#status').textContent || ''), null, { timeout: 10_000 });
    assert.strictEqual(await page.locator('.app-shell-dashboard').count(), 1, 'About failed: the dashboard was left');
    assert.strictEqual(await page.locator('#return-landing').isEnabled(), true, 'About failed: the button stayed disabled');
    assert.strictEqual(await page.locator('#return-landing').getAttribute('aria-busy'), null, 'About failed: the button stayed busy');

    blocked = false;
    await page.locator('#return-landing').click();
    await page.locator('.app-shell-landing').waitFor({ state: 'visible', timeout: 10_000 });
    await waitForLanding(page);
    assert.deepStrictEqual(
      requests.paths().filter((entry) => entry.startsWith('/landing-react/landing-react.js')),
      ['/landing-react/landing-react.js', '/landing-react/landing-react.js?attempt=1'],
      'About failed: fetches',
    );
    console.log('PASS About Atonashi when the landing page cannot be fetched');
  } finally {
    await context.close();
  }
}

// JavaScript switched off: nothing here can work, and the page says so and nothing else.
async function runWithoutJavaScript(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, javaScriptEnabled: false });
  const page = await context.newPage();
  try {
    await page.goto(baseUrl, { waitUntil: 'load' });
    const notice = page.locator('.no-app');
    assert.strictEqual(await notice.isVisible(), true, 'without JavaScript: no message');
    const text = (await notice.innerText()).replace(/\s+/g, ' ').trim();
    assert(/Atonashi needs JavaScript\./.test(text) && /reload the page/.test(text), `without JavaScript: message says "${text}"`);
    const covers = await notice.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const top = document.elementFromPoint(window.innerWidth / 2, window.innerHeight - 20);
      return rect.left <= 0 && rect.top <= 0 && rect.right >= window.innerWidth && rect.bottom >= window.innerHeight && el.contains(top);
    });
    assert.strictEqual(covers, true, 'without JavaScript: a dashboard that cannot work shows through');
    console.log('PASS without JavaScript');
  } finally {
    await context.close();
  }
}

// What the page says about itself to browsers, search engines and chat apps, and that every
// file it names for them is really served, as the right kind of file.
async function runPageHead(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  try {
    await page.goto(`${baseUrl}?dashboard=1`, { waitUntil: 'domcontentloaded' });
    const head = await page.evaluate(() => {
      const attr = (selector, name) => {
        const el = document.head.querySelector(selector);
        return el ? el.getAttribute(name) : null;
      };
      return {
        title: document.title,
        description: attr('meta[name="description"]', 'content'),
        canonical: attr('link[rel="canonical"]', 'href'),
        ogTitle: attr('meta[property="og:title"]', 'content'),
        ogDescription: attr('meta[property="og:description"]', 'content'),
        ogImage: attr('meta[property="og:image"]', 'content'),
        ogUrl: attr('meta[property="og:url"]', 'content'),
        card: attr('meta[name="twitter:card"]', 'content'),
        robots: attr('meta[name="robots"]', 'content'),
        googleVerification: [...document.querySelectorAll('meta[name="google-site-verification"]')].map((el) => el.getAttribute('content')),
        structured: [...document.querySelectorAll('script[type="application/ld+json"]')].map((el) => el.textContent),
        icons: [...document.head.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]')].map((el) => el.getAttribute('href')),
        manifest: [...document.head.querySelectorAll('link[rel="manifest"]')].map((el) => el.getAttribute('href')),
        homeScreenName: attr('meta[name="apple-mobile-web-app-title"]', 'content'),
        thirdParty: [...document.querySelectorAll('script[src], link[href], img[src]')]
          .map((el) => el.getAttribute('src') || el.getAttribute('href'))
          .filter((value) => /^(https?:)?\/\//.test(value) && !value.startsWith('https://atonashi.pages.dev/')),
      };
    });
    assert(/^Atonashi · /.test(head.title) && head.title.length <= 60, `page head: title "${head.title}"`);
    assert(head.description && head.description.length >= 70 && head.description.length <= 200, `page head: description "${head.description}"`);
    assert.strictEqual(head.canonical, 'https://atonashi.pages.dev/', 'page head: canonical address');
    assert.strictEqual(head.ogUrl, 'https://atonashi.pages.dev/', 'page head: og:url');
    assert.strictEqual(head.ogTitle, head.title, 'page head: og:title');
    assert(head.ogDescription && head.ogDescription.length >= 50, 'page head: og:description');
    assert.strictEqual(head.ogImage, 'https://atonashi.pages.dev/social.jpg', 'page head: og:image');
    assert.strictEqual(head.card, 'summary_large_image', 'page head: twitter:card');
    assert.deepStrictEqual(head.icons, ['/favicon.ico', '/favicon.svg', '/apple-touch-icon.png'], 'page head: icons, in the order browsers need');
    assert.deepStrictEqual(head.manifest, ['/manifest.webmanifest'], 'page head: the app description');
    assert.strictEqual(head.homeScreenName, 'Atonashi', 'page head: the name under the icon on an iPhone');
    assert.deepStrictEqual(head.thirdParty, [], 'page head: the page points at another site');
    assert.strictEqual(head.robots, 'max-image-preview:large', 'page head: what search engines may show');
    // Google Search Console checks for this tag; without it the site stops being verified.
    // One tag per address the site was verified at: ephera.onrender.com, then ephera.pages.dev.
    assert.deepStrictEqual(head.googleVerification, ['aM9DEHQETxFH7RD9uPDNP0oakVHNk8IzuckNkKEiVzE', 'N0920fkCmr-IQg5Svr-8N5qA8XbKyN0C_lyoJpE2tfo'], 'page head: Google Search Console tags');
    // The site's name for search results, as structured data. Only that: Google expects an
    // app's structured data to carry user ratings or reviews, and Atonashi collects neither.
    assert.strictEqual(head.structured.length, 1, 'page head: structured data blocks');
    const site = JSON.parse(head.structured[0]);
    assert.deepStrictEqual(
      { context: site['@context'], type: site['@type'], name: site.name, url: site.url, description: site.description },
      { context: 'https://schema.org', type: 'WebSite', name: 'Atonashi', url: head.canonical, description: head.description },
      'page head: structured data',
    );

    // What search engines ask the site for by name.
    const robotsFile = await fetch(`${baseUrl}robots.txt`);
    assert.strictEqual(robotsFile.status, 200, 'robots.txt is not served');
    assert.strictEqual(robotsFile.headers.get('content-type'), 'text/plain; charset=utf-8', 'robots.txt: kind of file');
    const robotsText = await robotsFile.text();
    assert(/^User-agent: \*$/m.test(robotsText) && /^Allow: \/$/m.test(robotsText), `robots.txt: ${robotsText}`);
    assert(!/^Disallow:/im.test(robotsText), 'robots.txt keeps search engines out of something');
    assert(/^Sitemap: https:\/\/atonashi\.pages\.dev\/sitemap\.xml$/m.test(robotsText), 'robots.txt: no sitemap');
    const sitemapFile = await fetch(`${baseUrl}sitemap.xml`);
    assert.strictEqual(sitemapFile.status, 200, 'sitemap.xml is not served');
    assert.strictEqual(sitemapFile.headers.get('content-type'), 'application/xml; charset=utf-8', 'sitemap.xml: kind of file');
    const sitemapText = await sitemapFile.text();
    const sitemap = await page.evaluate((text) => {
      const xml = new DOMParser().parseFromString(text, 'application/xml');
      return {
        wellFormed: !xml.querySelector('parsererror'),
        namespace: xml.documentElement.namespaceURI,
        locations: [...xml.getElementsByTagName('loc')].map((el) => el.textContent.trim()),
        lastmod: [...xml.getElementsByTagName('lastmod')].map((el) => el.textContent.trim()),
      };
    }, sitemapText);
    assert.strictEqual(sitemap.wellFormed, true, 'sitemap.xml is not well-formed XML');
    assert.strictEqual(sitemap.namespace, 'http://www.sitemaps.org/schemas/sitemap/0.9', 'sitemap.xml: namespace');
    // The page, and the Privacy and Terms pages (Stage 44).
    assert.deepStrictEqual(sitemap.locations, [head.canonical, `${head.canonical}privacy`, `${head.canonical}terms`], 'sitemap.xml: addresses');
    assert(
      sitemap.lastmod.length === 3 && sitemap.lastmod.every((day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && Date.parse(day) <= Date.now()),
      `sitemap.xml: last changed ${sitemap.lastmod}`,
    );
    const keyFile = await fetch(`${baseUrl}indexnow-key.txt`);
    assert.strictEqual(keyFile.headers.get('content-type'), 'text/plain; charset=utf-8', 'indexnow-key.txt: kind of file');
    assert(/^[a-f0-9]{32}$/.test(await keyFile.text()), 'indexnow-key.txt is not a key');

    const fontsCss = await (await fetch(`${baseUrl}fonts.css`)).text();
    const fontFiles = [...fontsCss.matchAll(/url\("([^"]+)"\)/g)].map((match) => `/${match[1]}`);
    assert.strictEqual(fontFiles.length, 3, `page head: font files named in fonts.css: ${fontFiles.join(', ')}`);
    const kinds = { '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2' };
    for (const file of [...head.icons, '/social.jpg', ...fontFiles]) {
      // eslint-disable-next-line no-await-in-loop
      const response = await fetch(`${baseUrl}${file.slice(1)}`);
      const body = Buffer.from(await response.arrayBuffer());
      assert.strictEqual(response.status, 200, `page head: ${file} is not served`);
      assert.strictEqual(response.headers.get('content-type'), kinds[path.extname(file)], `page head: ${file} is served as the wrong kind of file`);
      assert(body.length > 500, `page head: ${file} is ${body.length} bytes`);
    }

    // The picture chat apps show with the link: 1200 x 630, and small enough to be fetched.
    const picture = await page.evaluate(async () => {
      const image = new Image();
      image.src = '/social.jpg';
      await image.decode();
      return { width: image.naturalWidth, height: image.naturalHeight };
    });
    assert.deepStrictEqual(picture, { width: 1200, height: 630 }, 'page head: the shared picture has the wrong size');
    // And the icon file browsers ask for by name really is an icon they can draw.
    const icon = await page.evaluate(async () => {
      const image = new Image();
      image.src = '/favicon.ico';
      await image.decode();
      return image.naturalWidth > 0 && image.naturalWidth === image.naturalHeight;
    });
    assert.strictEqual(icon, true, 'page head: favicon.ico cannot be drawn');
    console.log('PASS page head');
  } finally {
    await context.close();
  }
}

const GOOGLEBOT_SMARTPHONE = 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

// Stage 44: the Privacy and Terms pages. Each is one column that fits a phone, asks for nothing
// but its own files, and reads in Hindi as a whole, from the address, the device, or its switch. The app's links open them in a tab of their own, in the
// language the app is in.
async function runPrivacyAndTerms(browser, baseUrl) {
  const PAGES = [
    { path: 'privacy', title: 'Privacy · Atonashi', heading: 'Privacy', other: '/terms' },
    { path: 'terms', title: 'Terms of use · Atonashi', heading: 'Terms of use', other: '/privacy' },
  ];
  // Names that read the same in every language.
  const SAME = /Atonashi|Ephera|R Priyadarshi|atonashi\.pages\.dev|Cloudflare|Render|Chrome|Google|Tor Browser|Tor|STUN|TURN|IP/g;
  const read = (page) => page.evaluate(() => {
    const inSentence = (el) => el.closest('.doc-body :is(p, li)');
    const texts = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!node.data.trim() || el.closest('[translate="no"], script, style') || !el.checkVisibility()) continue;
      texts.push(node.data.trim());
    }
    const width = document.documentElement.clientWidth;
    return {
      lang: document.documentElement.lang,
      title: document.title,
      heading: document.querySelector('h1').textContent.trim(),
      canonical: document.querySelector('link[rel="canonical"]').getAttribute('href'),
      links: [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')),
      texts,
      documentWidth: document.documentElement.scrollWidth,
      outside: [...document.querySelectorAll('body *')].filter((el) => el.getBoundingClientRect().right > width + 1).map((el) => el.localName),
      // A link inside a sentence is the size of its words; everything else is a full tap.
      short: [...document.querySelectorAll('a[href], button')]
        .filter((el) => !inSentence(el) && el.getBoundingClientRect().height < 43.5)
        .map((el) => el.textContent.trim()),
      background: getComputedStyle(document.body).backgroundColor,
    };
  });
  const open = async (url, options = {}) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
    const page = await context.newPage();
    const errors = [];
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('pageerror', (error) => errors.push(error.message));
    const requests = watchRequests(page, baseUrl);
    const response = await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => !document.documentElement.classList.contains('translating'));
    return { context, page, errors, requests, response };
  };

  for (const doc of PAGES) {
    for (const width of [320, 1280]) {
      const label = `${doc.path} ${width}px`;
      const { context, page, errors, requests, response } = await open(`${baseUrl}${doc.path}`, { viewport: { width, height: 900 }, locale: 'en-US' });
      try {
        assert.strictEqual(response.status(), 200, `${label}: status`);
        assert.strictEqual(response.headers()['content-type'], 'text/html; charset=utf-8', `${label}: kind of file`);
        assert.match(response.headers()['content-security-policy'] || '', /script-src 'self'/, `${label}: the site's own headers`);
        const now = await read(page);
        assert.strictEqual(now.lang, 'en', `${label}: language`);
        assert.strictEqual(now.title, doc.title, `${label}: title`);
        assert.strictEqual(now.heading, doc.heading, `${label}: heading`);
        assert.strictEqual(now.canonical, `https://atonashi.pages.dev/${doc.path}`, `${label}: canonical address`);
        assert(now.links.includes('/') && now.links.includes(doc.other), `${label}: links home and to the other page: ${now.links}`);
        assert.strictEqual(now.documentWidth, width, `${label}: document is ${now.documentWidth}px wide`);
        assert.deepStrictEqual(now.outside, [], `${label}: elements outside the viewport`);
        assert.deepStrictEqual(now.short, [], `${label}: touch targets below 44px`);
        assert.deepStrictEqual(errors, [], `${label}: console errors`);
        assert.deepStrictEqual(requests.outside(), [], `${label}: asked another site for something`);
        const paths = [...new Set(requests.paths())].sort();
        assert.deepStrictEqual(paths, [`/${doc.path}`, '/app.css', '/favicon.svg', '/fonts.css', '/fonts/sora-latin-wght-normal.woff2', '/i18n.js', '/preloader-boot.js'].sort(), `${label}: what the page asked for`);
        for (const link of now.links.filter((href) => href.startsWith('/'))) {
          assert.strictEqual((await fetch(new URL(link, baseUrl))).status, 200, `${label}: ${link} is not served`);
        }
        if (SCREENSHOTS) await page.screenshot({ path: path.join(ROOT, 'output', 'playwright', `${doc.path}-${width}.png`), fullPage: true });
      } finally {
        await context.close();
      }
    }

    // In Hindi from the device, every word but the names; the switch goes to English and back.
    const label = `${doc.path} in Hindi`;
    const { context, page, errors } = await open(`${baseUrl}${doc.path}`, { locale: 'hi-IN' });
    try {
      let now = await read(page);
      assert.strictEqual(now.lang, 'hi', `${label}: language`);
      assert(DEVANAGARI.test(now.title) && DEVANAGARI.test(now.heading), `${label}: title and heading: ${now.title} / ${now.heading}`);
      const english = [now.title, ...now.texts].filter((text) => /[A-Za-z]{2,}/.test(text.replace(SAME, '')));
      assert.deepStrictEqual(english, [], `${label}: English left`);
      assert.deepStrictEqual(now.short, [], `${label}: touch targets below 44px`);
      await page.locator('#language-switch').click();
      await page.waitForFunction(() => document.documentElement.lang === 'en');
      now = await read(page);
      assert.strictEqual(now.heading, doc.heading, `${label}: back in English`);
      assert.strictEqual((await page.locator('#language-switch').innerText()).trim(), 'हिन्दी', `${label}: the switch`);
      await page.locator('#language-switch').click();
      await page.waitForFunction(() => document.documentElement.lang === 'hi');
      assert(DEVANAGARI.test((await read(page)).heading), `${label}: not in Hindi again`);
      assert.deepStrictEqual(errors, [], `${label}: console errors`);
    } finally {
      await context.close();
    }
  }

  // A link to another of Atonashi's pages takes the language along only where that page would not
  // choose it by itself: on an English device, Hindi is asked for in the address.
  {
    const { context, page } = await open(`${baseUrl}privacy?lang=hi`, { locale: 'en-US', colorScheme: 'light' });
    try {
      assert.strictEqual((await read(page)).lang, 'hi', 'privacy?lang=hi: language');
      const follow = (selector) => page.evaluate((within) => {
        const link = document.querySelector(within);
        link.addEventListener('click', (event) => event.preventDefault(), { once: true });
        link.click();
        return new URL(link.href).search;
      }, selector);
      assert.strictEqual(await follow('.doc-foot a[href^="/terms"]'), '?lang=hi', 'privacy in Hindi: the link to the terms');
      await page.locator('#language-switch').click();
      await page.waitForFunction(() => document.documentElement.lang === 'en');
      assert.strictEqual(await follow('.doc-foot a[href^="/terms"]'), '', 'privacy in English: the link to the terms');
      // The device asks for light: the page is light too.
      assert.strictEqual((await read(page)).background, 'rgb(250, 249, 246)', 'privacy in light: background');
    } finally {
      await context.close();
    }
  }

  // From the app: the footer's links open a tab of their own, in the app's language, and the
  // landing page has them too.
  {
    const { context, page, errors } = await open(`${baseUrl}?dashboard=1`, { locale: 'en-US' });
    try {
      await page.locator('.app-shell-dashboard').waitFor({ state: 'visible' });
      assert.strictEqual(await page.locator('#landing-react-root a[href="/privacy"][target="_blank"], #landing-react-root a[href="/terms"][target="_blank"]').count(), 2, 'landing page: links to the Privacy and Terms pages');
      await page.locator('#language-switch').click();
      await page.waitForFunction(() => document.documentElement.lang === 'hi');
      const [tab] = await Promise.all([
        context.waitForEvent('page'),
        page.locator('.footer-links a[href^="/privacy"]').click(),
      ]);
      await tab.waitForLoadState('load');
      await tab.waitForFunction(() => !document.documentElement.classList.contains('translating'));
      assert.strictEqual(new URL(tab.url()).pathname + new URL(tab.url()).search, '/privacy?lang=hi', 'the app in Hindi: where its Privacy link went');
      assert(DEVANAGARI.test(await tab.locator('h1').innerText()), 'the app in Hindi: the Privacy page is not in Hindi');
      assert.strictEqual(await page.locator('.app-shell-dashboard').count(), 1, 'the app is still there behind the new tab');
      assert.deepStrictEqual(errors, [], 'the app: console errors');
    } finally {
      await context.close();
    }
  }
  console.log('PASS privacy and terms pages: both widths, Hindi, the switch, links that keep the language');
}

// What a search engine reads. One that only reads HTML finds the whole landing page in it, the
// folded guide included. One that runs the page does so in an automated browser: it is shown
// the landing page, as a person is, and the page's script takes that HTML over rather than
// drawing it again (a drawing that did not match would be thrown away and replaced).
async function runSearchEngineView(browser, baseUrl) {
  const response = await fetch(baseUrl);
  assert.strictEqual(response.status, 200, 'search engines: the page is not served');
  const html = await response.text();
  assert(!/noindex/i.test(html), 'search engines: the page asks not to be indexed');
  const root = html.match(/<div id="landing-react-root"[^>]*>(.*)<\/div>[ \t]*$/m);
  assert(root, 'search engines: the landing page is not in the HTML');
  const landing = root[1].replace(/<!-- -->/g, '');
  assert.strictEqual((landing.match(/<h1[\s>]/g) || []).length, 1, 'search engines: headings of the first rank in the landing page');
  for (const words of [
    '>Nobody in\u00a0between.</h1>',
    'Private file transfer, calls and screen sharing',
    'Atonashi cannot read\u00a0it, and keeps none of\u00a0it.',
    'Three steps, no sign-up.',
    'Every promise, and its limits.',
    'What happens when you press Send',
    'The file goes straight across',
    '>Limits</p>',
    'If a tab is closed, an unfinished file has to be sent again from the start.',
    'The complete feature manual.',
    'The only one here without a No.</h2>',
    'Can be downloaded later',
    'Install Atonashi as an app',
    'Two devices are enough.',
  ]) {
    assert(landing.includes(words), `search engines: "${words}" is not in the HTML`);
  }
  // The comparison folds on narrow screens only once the page runs; the HTML shows every row.
  assert(!landing.includes('data-folded'), 'search engines: the comparison is folded in the HTML');
  // "Install app" is drawn only while a browser offers it, never into the HTML.
  assert(!landing.includes('landing-install-app'), 'search engines: an Install app button in the HTML');

  const context = await browser.newContext({ viewport: { width: 412, height: 915 }, userAgent: GOOGLEBOT_SMARTPHONE });
  await context.addInitScript(() => {
    // The landing page's first element as the HTML brings it, to tell whether it is kept.
    const keep = () => {
      const first = document.querySelector('#landing-react-root > *');
      if (first && !window.__landingFromHtml) window.__landingFromHtml = first;
    };
    new MutationObserver(keep).observe(document, { childList: true, subtree: true });
  });
  const page = await context.newPage();
  const errors = collectErrors(page);
  try {
    // Years after the build: nothing in the first drawing may depend on the clock.
    await page.clock.setFixedTime(new Date('2031-06-15T12:00:00Z'));
    await page.goto(baseUrl, { waitUntil: 'load' });
    assert.strictEqual(await page.evaluate(() => navigator.webdriver), true, 'search engines: this browser does not say it is automated');
    assert.strictEqual(await page.evaluate(() => new Date().getFullYear()), 2031, 'search engines: the clock was not moved');
    await page.locator('#atonashi-preloader').waitFor({ state: 'hidden', timeout: 14_000 });
    await waitForLanding(page);
    const view = await page.evaluate(() => ({
      landing: document.querySelector('main.app').classList.contains('app-shell-landing'),
      dashboardHidden: document.getElementById('dashboard-shell').hidden,
      kept: document.querySelector('#landing-react-root > *') === window.__landingFromHtml,
      heading: document.querySelector('#hero h1').textContent,
    }));
    assert.deepStrictEqual(view, {
      landing: true,
      dashboardHidden: true,
      kept: true,
      heading: 'Nobody in\u00a0between.',
    }, 'search engines: what a rendering crawler is shown');
    // The comparison: Atonashi and six others, twelve questions, and every answer a plain word.
    const compare = await page.evaluate(() => ({
      columns: [...document.querySelectorAll('#compare thead th')].map((th) => th.textContent.trim()),
      rows: [...document.querySelectorAll('#compare tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.querySelector('.compare-answer').textContent.trim())),
      name: document.querySelector('#compare table').getAttribute('aria-labelledby'),
    }));
    assert.deepStrictEqual(compare.columns, ['Atonashi', 'LocalSend', 'PairDrop', 'Wormhole', 'WeTransfer', 'AirDrop', 'Quick Share'], 'comparison: columns');
    assert.strictEqual(compare.name, 'compare-title', 'comparison: the table has no name');
    assert(
      compare.rows.length === 12 && compare.rows.every((row) => row.length === 7 && row.every((answer) => /^(Yes|No|Partly)$/.test(answer))),
      `comparison: answers ${JSON.stringify(compare.rows)}`,
    );
    // Its title says that Atonashi is the only one here without a No.
    const noes = compare.columns.map((name, column) => compare.rows.filter((row) => row[column] === 'No').length);
    assert(noes[0] === 0 && noes.slice(1).every((count) => count > 0), `comparison: how often each one says No: ${noes}`);
    // How a file travels: from any device to any device, whichever pair the picture shows.
    assert.strictEqual(await page.locator('.mech-sub').textContent(), 'From any device to any device: phone, tablet or computer.', 'how a file travels: any device');
    // Choosing a step shows it and stops the playing.
    await page.locator('.mech-steps').getByRole('button', { name: 'The file goes straight across' }).click();
    assert.deepStrictEqual(await page.evaluate(() => ({
      step: document.querySelector('.mech-stage').dataset.step,
      current: document.querySelector('.mech-steps [aria-current="step"]').textContent,
      play: document.querySelector('.mech-play').getAttribute('aria-label'),
    })), { step: '2', current: '3The file goes straight across', play: 'Play the steps' }, 'how a file travels: choosing a step');
    // On a phone it opens with three questions, and a button shows the other nine.
    const shownRows = () => page.evaluate(() => [...document.querySelectorAll('#compare tbody tr')].filter((tr) => tr.getClientRects().length > 0).length);
    const fold = page.locator('#compare .compare-toggle');
    assert.strictEqual(await shownRows(), 3, 'comparison: rows before it is opened');
    await page.locator('#compare').getByRole('button', { name: 'Show all 12 questions' }).click();
    assert.strictEqual(await shownRows(), 12, 'comparison: rows once it is opened');
    assert.strictEqual(await fold.getAttribute('aria-expanded'), 'true', 'comparison: the button does not say it is open');
    assert.strictEqual(await fold.textContent(), 'Show fewer questions', 'comparison: the button once it is opened');
    // The page works: the full guide opens.
    await page.locator('#how-to-use').getByRole('button', { name: 'Read the full guide' }).click();
    await page.waitForFunction(() => document.getElementById('how-full-guide').open === true);
    assert.deepStrictEqual(errors, [], 'search engines: console errors');
    console.log('PASS what search engines read');
  } finally {
    await context.close();
  }
}

// A join link from before Stage 56, with its room in the query, is not a page to keep in a search
// index, nor another address for the home page. One of today has the home page's own address.
// And a visit that opens on the dashboard never shows the landing page's HTML, not even before
// the app's script has run: app.js is held back here.
async function runDashboardVisitsBeforeTheApp(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const readHead = () => page.evaluate(() => ({
    robots: document.head.querySelector('meta[name="robots"]').getAttribute('content'),
    canonical: document.head.querySelectorAll('link[rel="canonical"]').length,
  }));
  try {
    await page.route('**/app.js', (route) => route.abort());
    for (const [address, robots, canonical] of [
      ['?roomId=a-room-from-a-search&autojoin=1', 'noindex', 0],
      ['#roomId=a-room-from-a-link&autojoin=1', 'max-image-preview:large', 1],
      ['?dashboard=1', 'max-image-preview:large', 1],
    ]) {
      // eslint-disable-next-line no-await-in-loop
      await page.goto(`${baseUrl}${address}`, { waitUntil: 'load' });
      // eslint-disable-next-line no-await-in-loop
      assert.deepStrictEqual(await readHead(), { robots, canonical }, `${address}: what it tells search engines`);
      // eslint-disable-next-line no-await-in-loop
      assert.strictEqual(await page.locator('#landing-shell').isVisible(), false, `${address}: the landing page shows before the app has started`);
      // eslint-disable-next-line no-await-in-loop
      assert.strictEqual(await page.locator('#guide-title').isVisible(), true, `${address}: no dashboard`);
    }
    console.log('PASS join links and dashboard links before the app starts');
  } finally {
    await context.close();
  }
}

// Stage 31: Atonashi can be installed as an app.

// The pixel size written in a PNG or JPEG file.
function readImageSize(buffer) {
  if (buffer.length > 24 && buffer.toString('ascii', 1, 4) === 'PNG') {
    return { type: 'image/png', width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buffer.length && buffer[offset] === 0xff) {
      const marker = buffer[offset + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: 'image/jpeg', width: buffer.readUInt16BE(offset + 7), height: buffer.readUInt16BE(offset + 5) };
      }
      offset += 2 + buffer.readUInt16BE(offset + 2);
    }
  }
  return null;
}

// What Chrome hands the page when it offers to install it, as much of it as the page uses.
function offerInstall() {
  window.__installPrompts = 0;
  const offer = new Event('beforeinstallprompt', { cancelable: true });
  offer.prompt = () => {
    window.__installPrompts += 1;
    return Promise.resolve({ outcome: 'dismissed' });
  };
  offer.userChoice = Promise.resolve({ outcome: 'dismissed', platform: 'web' });
  window.dispatchEvent(offer);
}

async function runInstallableApp(browser, baseUrl) {
  // The app description, and every picture it names, at the size it names.
  const response = await fetch(new URL('manifest.webmanifest', baseUrl));
  assert.strictEqual(response.status, 200, 'install: the app description');
  assert.strictEqual(response.headers.get('content-type'), 'application/manifest+json; charset=utf-8', 'install: the app description\'s type');
  const manifest = await response.json();
  assert.strictEqual(manifest.id, '/', 'install: id');
  assert.strictEqual(manifest.name, 'Atonashi', 'install: name');
  assert.strictEqual(manifest.short_name, 'Atonashi', 'install: short name');
  assert.strictEqual(manifest.start_url, '/?dashboard=1', 'install: the app opens on the dashboard');
  assert.strictEqual(manifest.scope, '/', 'install: scope');
  assert.strictEqual(manifest.display, 'standalone', 'install: a window of its own');
  for (const picture of [...manifest.icons, ...manifest.screenshots]) {
    // eslint-disable-next-line no-await-in-loop
    const file = await fetch(new URL(picture.src.replace(/^\//, ''), baseUrl));
    assert.strictEqual(file.status, 200, `install: ${picture.src}`);
    assert.strictEqual(file.headers.get('content-type'), picture.type, `install: ${picture.src} type`);
    // eslint-disable-next-line no-await-in-loop
    const size = readImageSize(Buffer.from(await file.arrayBuffer()));
    assert(size && size.type === picture.type, `install: ${picture.src} is not a ${picture.type}`);
    assert.strictEqual(`${size.width}x${size.height}`, picture.sizes, `install: ${picture.src} size`);
  }
  assert.deepStrictEqual(
    manifest.icons.map((icon) => `${icon.sizes} ${icon.purpose}`).sort(),
    ['192x192 any', '512x512 any', '512x512 maskable'],
    'install: icons',
  );
  // Chrome puts screenshots in its install dialog only within these bounds.
  const forms = manifest.screenshots.map((shot) => {
    const [width, height] = shot.sizes.split('x').map(Number);
    const long = Math.max(width, height);
    const short = Math.min(width, height);
    assert(short >= 320 && long <= 3840 && long / short <= 2.3, `install: ${shot.src} proportions`);
    assert.strictEqual(shot.form_factor, width > height ? 'wide' : 'narrow', `install: ${shot.src} form factor`);
    return shot.form_factor;
  });
  assert.deepStrictEqual(forms.sort(), ['narrow', 'wide'], 'install: a screenshot for computers and one for phones');

  // Chrome's own verdict. An incognito profile is never offered an install, so this one is an
  // ordinary profile, thrown away afterwards.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'atonashi-install-'));
  const ordinary = await chromium.launchPersistentContext(profile, { headless: true, executablePath: findChrome() });
  try {
    const page = ordinary.pages()[0] || await ordinary.newPage();
    await page.goto(baseUrl, { waitUntil: 'load' });
    const cdp = await ordinary.newCDPSession(page);
    const parsed = await cdp.send('Page.getAppManifest');
    assert.deepStrictEqual(parsed.errors, [], 'install: Chrome found errors in the app description');
    let verdict = [];
    for (let attempt = 0; attempt < 30; attempt += 1) {
      // eslint-disable-next-line no-await-in-loop
      verdict = (await cdp.send('Page.getInstallabilityErrors')).installabilityErrors;
      if (verdict.length === 0) break;
      // eslint-disable-next-line no-await-in-loop
      await page.waitForTimeout(100);
    }
    assert.deepStrictEqual(verdict, [], 'install: Chrome says Atonashi cannot be installed');
    // Installable with nothing kept in the browser: no service worker.
    const workers = await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
    assert.strictEqual(workers, 0, 'install: a service worker');
  } finally {
    await ordinary.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }

  // The landing page's button: only while the browser offers to install, and only where the bar
  // keeps to one row with it (not on phones, not between 768 and 1023 px).
  for (const [width, shown] of [[390, false], [640, true], [768, false], [1024, true], [1440, true]]) {
    // eslint-disable-next-line no-await-in-loop
    const context = await browser.newContext({ viewport: { width, height: 800 } });
    // eslint-disable-next-line no-await-in-loop
    await context.addInitScript(() => { window.__ATONASHI_TEST_SKIP_PRELOADER__ = true; });
    // eslint-disable-next-line no-await-in-loop
    const page = await context.newPage();
    const errors = collectErrors(page);
    const label = `install, landing page at ${width}px`;
    try {
      /* eslint-disable no-await-in-loop */
      await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
      await waitForLanding(page);
      await page.evaluate(() => document.fonts.ready);
      const button = page.locator('#landing-install-app');
      const bar = page.locator('.landing-nav-surface');
      const barHeight = (await bar.boundingBox()).height;
      assert.strictEqual(await button.count(), 0, `${label}: a button before any offer`);
      await page.evaluate(offerInstall);
      await button.waitFor({ state: 'attached' });
      assert.strictEqual(await button.isVisible(), shown, `${label}: button on screen`);
      const grownTo = (await bar.boundingBox()).height;
      assert(Math.abs(grownTo - barHeight) < 0.5, `${label}: the bar went from ${barHeight} to ${grownTo} px`);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${label}: wider than the screen`);
      if (shown) {
        await button.click();
        assert.strictEqual(await page.evaluate(() => window.__installPrompts), 1, `${label}: the browser's dialog`);
        await button.waitFor({ state: 'detached' });
      }
      assert.deepStrictEqual(errors, [], `${label}: errors`);
      /* eslint-enable no-await-in-loop */
    } finally {
      // eslint-disable-next-line no-await-in-loop
      await context.close();
    }
  }

  // The dashboard's button: not on phones, and never while a room is open.
  for (const [width, shown] of [[390, false], [640, true], [768, true], [1280, true]]) {
    // eslint-disable-next-line no-await-in-loop
    const context = await browser.newContext({ viewport: { width, height: 800 } });
    // eslint-disable-next-line no-await-in-loop
    const page = await context.newPage();
    const errors = collectErrors(page);
    const label = `install, dashboard at ${width}px`;
    try {
      /* eslint-disable no-await-in-loop */
      await page.goto(`${baseUrl}?dashboard=1`, { waitUntil: 'domcontentloaded' });
      await page.locator('#launchpad-host').waitFor({ state: 'visible' });
      await page.evaluate(() => document.fonts.ready);
      const button = page.locator('#install-app');
      const bar = page.locator('.topbar');
      const barHeight = (await bar.boundingBox()).height;
      assert.strictEqual(await button.isVisible(), false, `${label}: a button before any offer`);
      await page.evaluate(offerInstall);
      await page.waitForFunction(() => !document.getElementById('install-app').hidden);
      assert.strictEqual(await button.isVisible(), shown, `${label}: button on screen`);
      const grownTo = (await bar.boundingBox()).height;
      assert(Math.abs(grownTo - barHeight) < 0.5, `${label}: the bar went from ${barHeight} to ${grownTo} px`);
      if (shown) {
        await button.click();
        assert.strictEqual(await page.evaluate(() => window.__installPrompts), 1, `${label}: the browser's dialog`);
        await page.waitForFunction(() => document.getElementById('install-app').hidden);
        // Installed some other way: the offer is gone.
        await page.evaluate(offerInstall);
        await button.waitFor({ state: 'visible' });
        await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
        await page.waitForFunction(() => document.getElementById('install-app').hidden);
        // While a room is open, it is not offered.
        await page.evaluate(offerInstall);
        await button.waitFor({ state: 'visible' });
        await page.locator('#launchpad-host').click();
        await page.locator('#disconnect:not([disabled])').waitFor({ state: 'visible', timeout: 15_000 });
        assert.strictEqual(await button.isVisible(), false, `${label}: offered while a room is open`);
      }
      assert.deepStrictEqual(errors, [], `${label}: errors`);
      /* eslint-enable no-await-in-loop */
    } finally {
      // eslint-disable-next-line no-await-in-loop
      await context.close();
    }
  }
  console.log('PASS installable as an app');
}

// Stage 42: the landing page and the dashboard in Hindi. A browser set to Hindi gets it by
// itself, ?lang=en keeps English, and the switch in the bar changes it either way. Hindi
// lines run longer than English ones, so every layout check is made again.
const HINDI_VIEWPORTS = [320, 390, 1280];
const DEVANAGARI = /[\u0900-\u097F]/;

async function runHindi(browser, baseUrl, width) {
  const hi = (await import(require('url').pathToFileURL(path.join(ROOT, 'client', 'lang', 'hi.js')).href)).default;
  const label = `hindi ${width}px`;
  const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'hi-IN' });
  await context.addInitScript(watchVisit);
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push(error.message));
  const requests = watchRequests(page, baseUrl);
  const language = () => page.evaluate(() => ({
    lang: document.documentElement.lang,
    translating: document.documentElement.classList.contains('translating'),
    hero: document.querySelector('#hero h1').textContent,
  }));
  // Visible lines of plain English, and hints in the fields, outside what is the same in
  // every language.
  const englishLeft = (selector) => page.evaluate((within) => {
    const part = document.querySelector(within);
    const texts = [...part.querySelectorAll('[placeholder]')].filter((el) => el.checkVisibility()).map((el) => el.placeholder);
    const walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      if (!el.closest('[translate="no"], script, style, textarea, svg') && el.checkVisibility()) texts.push(node.data.trim());
    }
    return texts.filter((text) => /\b(?:the|to|and|of|is|are|your|this|with|from|for)\b/.test(text) && !/[\u0900-\u097F]/.test(text));
  }, selector);
  // After a change, the page translates what was added before the next frame is drawn.
  const settled = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))));
  // Hindi's marks stand above and below its letters. Lines closer than this touch.
  const tightLines = () => page.evaluate(() => Array.from(document.querySelectorAll('main.app *')).filter((el) => {
    const { fontSize, lineHeight } = getComputedStyle(el);
    if (!(parseFloat(lineHeight) / parseFloat(fontSize) < 1.3) || !el.checkVisibility()) return false;
    const range = document.createRange();
    return Array.from(el.childNodes).filter((node) => node.nodeType === 3 && /[\u0900-\u097F]/.test(node.data)).some((node) => {
      range.selectNodeContents(node);
      return new Set(Array.from(range.getClientRects()).map((line) => Math.round(line.top))).size > 1;
    });
  }).map((el) => el.textContent.trim().slice(0, 60)));
  const checkLayout = async (what, mode) => {
    const report = await readLayout(page, mode);
    if (width < 900) {
      assertLayout(report, `${label}, ${what}`);
    } else {
      assert.strictEqual(report.documentWidth, report.viewportWidth, `${label}, ${what}: document is ${report.documentWidth}px wide`);
      assert.deepStrictEqual(report.outOfBounds, [], `${label}, ${what}: elements outside viewport`);
      assert.deepStrictEqual(report.overlapPairs, [], `${label}, ${what}: sibling collisions`);
    }
    if (mode === 'landing') assert.deepStrictEqual(await readLandingText(page), [], `${label}, ${what}: text outside its card or squeezed`);
    assert.deepStrictEqual(await tightLines(), [], `${label}, ${what}: lines whose marks run into each other`);
  };

  try {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await waitForLanding(page);
    // The intro ends by flying its mark into the bar: measured before that, the bar has two.
    await page.locator('#atonashi-preloader').waitFor({ state: 'hidden', timeout: 14_000 });
    await page.waitForFunction(() => !document.documentElement.classList.contains('translating'));
    await page.evaluate(() => document.fonts.ready);
    let now = await language();
    assert(now.lang === 'hi' && DEVANAGARI.test(now.hero), `${label}: the page is not in Hindi: ${JSON.stringify(now)}`);
    await checkLayout('landing', 'landing');
    await page.evaluate(() => document.querySelectorAll('#landing-react-root details').forEach((details) => { details.open = true; }));
    await settled();
    await checkLayout('landing, everything open', 'landing');
    await assertLandingBar(page, `${label}, landing`);
    assert.deepStrictEqual(await englishLeft('#landing-react-root'), [], `${label}: English left on the landing page`);
    if (SCREENSHOTS) await page.screenshot({ path: path.join(ROOT, 'output', 'playwright', `hindi-landing-${width}.png`), fullPage: true });

    // The switch in the bar: to English and back, with nothing reloaded.
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    const toggle = page.locator('.landing-nav-shell button[translate="no"]');
    assert.strictEqual((await toggle.innerText()).trim(), 'English', `${label}: the switch`);
    await toggle.click();
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    now = await language();
    assert(!DEVANAGARI.test(now.hero) && (await toggle.innerText()).trim() === 'हिन्दी', `${label}: not back in English: ${JSON.stringify(now)}`);
    await toggle.click();
    await page.waitForFunction(() => document.documentElement.lang === 'hi');
    await settled();
    assert(DEVANAGARI.test((await language()).hero), `${label}: not in Hindi again`);

    await page.locator('#hero').getByRole('button', { name: hi['Start a private room'] }).click();
    await page.locator('.app-shell-dashboard').waitFor({ state: 'visible' });
    await settled();
    await checkLayout('dashboard start', 'dashboard');
    await assertTopBar(page, width, `${label}, dashboard start`);
    await assertCardsLevel(page, `${label}, dashboard start`);
    assert.deepStrictEqual(await englishLeft('main.app'), [], `${label}: English left on the dashboard`);
    // Stage 45: the sealed file's window, in Hindi too.
    await page.locator('#seal-start').click();
    await page.locator('#seal-view').waitFor({ state: 'visible' });
    await page.locator('#seal-input').setInputFiles([{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes') }]);
    await page.waitForFunction(() => !document.querySelector('#seal-words-box').hidden);
    await settled();
    await checkLayout('sealed file', 'dashboard');
    assert.deepStrictEqual(await englishLeft('#seal-view'), [], `${label}: English left in the sealed file's window`);
    // Stage 52: its words split among three people, and one person's words typed in.
    await page.locator('label:has(#seal-split)').click();
    await checkLayout('words split among three', 'dashboard');
    assert.deepStrictEqual(await englishLeft('#seal-view'), [], `${label}: English left beside the words of three people`);
    const oneShare = await page.locator('#seal-shares .seal-words-value').first().textContent();
    await page.locator('#seal-view .segmented label').nth(1).click();
    await page.locator('#seal-open-words').fill(oneShare);
    await checkLayout('one person’s words', 'dashboard');
    assert.deepStrictEqual(await englishLeft('#seal-view'), [], `${label}: English left beside one person's words`);
    await page.locator('#seal-close').click();
    await page.locator('#seal-view').waitFor({ state: 'hidden' });
    // Stage 46: the sealed note's window, in Hindi too.
    await page.locator('#note-start').click();
    await page.locator('#note-view').waitFor({ state: 'visible' });
    await page.locator('#note-text').fill('दरवाज़े का कोड 4071 है, और चाबी नीले गमले के नीचे है।');
    await settled();
    await checkLayout('a note typed', 'dashboard');
    assert.deepStrictEqual(await englishLeft('#note-view'), [], `${label}: English left beside a note`);
    await page.locator('#note-go').click();
    await page.locator('#note-made').waitFor({ state: 'visible', timeout: 20_000 });
    await settled();
    await checkLayout('sealed note', 'dashboard');
    assert.deepStrictEqual(await englishLeft('#note-view'), [], `${label}: English left in the sealed note's window`);
    await page.locator('#note-view .segmented label').nth(1).click();
    await page.locator('#note-paste').fill(await noteFrom(page, baseUrl, 2));
    await settled();
    await checkLayout('an ended note', 'dashboard');
    assert.deepStrictEqual(await englishLeft('#note-view'), [], `${label}: English left where a note has ended`);
    await page.locator('#note-close').click();
    await page.locator('#note-view').waitFor({ state: 'hidden' });
    await page.locator('#launchpad-host').click();
    await page.locator('#invite-card').waitFor({ state: 'visible' });
    await page.waitForFunction(() => document.querySelector('#join-link').value.length > 20);
    await settled();
    await checkLayout('dashboard invite', 'dashboard');
    await assertTopBar(page, width, `${label}, dashboard invite`);
    await assertCardsLevel(page, `${label}, dashboard invite`);
    assert.deepStrictEqual(await englishLeft('main.app'), [], `${label}: English left on the invite`);
    if (SCREENSHOTS) await page.screenshot({ path: path.join(ROOT, 'output', 'playwright', `hindi-dashboard-${width}.png`), fullPage: true });

    // ?lang=en wins over the browser's language.
    const english = await context.newPage();
    await english.goto(`${baseUrl}?lang=en`, { waitUntil: 'domcontentloaded' });
    await waitForLanding(english);
    const plain = await english.evaluate(() => ({ lang: document.documentElement.lang, hero: document.querySelector('#hero h1').textContent }));
    assert(plain.lang === 'en' && !DEVANAGARI.test(plain.hero), `${label}: ?lang=en is not English: ${JSON.stringify(plain)}`);

    assert.deepStrictEqual(await readFontProblems(page), [], `${label}: fonts`);
    assert.deepStrictEqual(requests.outside(), [], `${label}: requests that left the site`);
    assert.deepStrictEqual(consoleErrors, [], `${label}: console errors`);
    console.log(`PASS ${label}: landing and dashboard in Hindi, the switch, ?lang=en`);
  } finally {
    await context.close();
  }
}

// Stage 54. Chrome asks Google what the fields of a page are for, so that it can offer to fill
// them in, unless their form is a search. No page is told of it. It stands in Chrome's own log of
// the network, where whatever it does because of a page carries the page's mark. The same visit
// with ordinary forms asks, or this Chrome never does, as one built without Google's services.
async function runAsksNobody(browser, baseUrl) {
  const { host, protocol, hostname } = new URL(baseUrl);
  const visit = async (change) => {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'atonashi-asks-'));
    const log = path.join(profile, 'network.json');
    try {
      const context = await chromium.launchPersistentContext(profile, {
        headless: true,
        executablePath: findChrome(),
        ignoreDefaultArgs: ['--enable-automation'],
        args: [`--log-net-log=${log}`],
      });
      try {
        const page = await context.newPage();
        if (change) {
          await page.route((url) => url.pathname === '/', async (route) => {
            const answer = await route.fetch();
            await route.fulfill({ response: answer, body: change(await answer.text()) });
          });
        }
        await page.goto(`${baseUrl}?dashboard=1`);
        await page.locator('#join-code-input').click();
        await page.keyboard.type('123 456 789');
        await page.locator('#note-start').click();
        await page.locator('#note-text').click();
        await page.keyboard.type('hello');
        await page.evaluate(() => { for (const part of document.querySelectorAll('details')) part.open = true; });
        await page.waitForTimeout(2000);
      } finally {
        await context.close();
      }
      const { constants, events } = JSON.parse(fs.readFileSync(log, 'utf8'));
      const mark = `${protocol}//${hostname} `;
      return [...new Set(events
        .filter((event) => event.type === constants.logEventTypes.URL_REQUEST_START_JOB && String(event.params?.network_isolation_key).startsWith(mark))
        .map((event) => new URL(event.params.url).host))];
    } finally {
      fs.rmSync(profile, { recursive: true, force: true });
    }
  };
  const [asItIs, ordinary] = await Promise.all([
    visit(null),
    visit((html) => {
      const changed = html.replaceAll(' action="/search" method="dialog"', '');
      assert.notStrictEqual(changed, html, 'asks nobody: the page has no form to change');
      return changed;
    }),
  ]);
  assert.deepStrictEqual(asItIs, [host], 'asks nobody: Chrome spoke to others because of the page');
  const asked = ordinary.filter((other) => other !== host);
  console.log(`PASS the page gives Chrome no reason to speak to anybody else (${asked.length ? `with ordinary forms it asks ${asked.join(', ')}` : 'this one asks nobody about ordinary forms either'})`);
}

// Under a pointer a button lights up, and it gives way to a press. By neither does it leave the
// pointer: it would tremble at its edge, and a press there would do nothing.
async function runUnderAPointer(browser, baseUrl) {
  const PLACES = /^(?:transform|translate|scale|rotate|zoom|gap|font-size|letter-spacing|(?:min-|max-)?(?:width|height)|(?:margin|padding|inset|top|right|bottom|left|border-.*width)(?:-.*)?)$/;
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    await context.addInitScript(() => {
      window.__ATONASHI_TEST_SKIP_PRELOADER__ = true;
      // Heard before the page hears it, and kept from it: nothing opens.
      window.addEventListener('click', (event) => {
        window.__pressed = event.target;
        event.stopImmediatePropagation();
        event.preventDefault();
      }, true);
    });
    const page = await context.newPage();
    let pressed = 0;
    for (const [name, address, buttons, edge] of [['landing page', '', '.landing-button', 'left'], ['dashboard', '?dashboard=1', '.btn', 'top']]) {
      await page.goto(`${baseUrl}${address}`, { waitUntil: 'load' });
      await page.locator(buttons).first().waitFor();
      // From the rules, as some of what they are for shows only later.
      const moving = await page.evaluate((places) => {
        const all = (rules) => [...rules].flatMap((rule) => (rule.selectorText ? [rule] : all(rule.cssRules || [])));
        return [...document.styleSheets].flatMap((sheet) => all(sheet.cssRules))
          .filter((rule) => rule.selectorText.includes(':hover') && [...rule.style].some((property) => new RegExp(places).test(property)))
          .map((rule) => rule.cssText);
      }, PLACES.source);
      assert.deepStrictEqual(moving, [], `${name}: moved by a pointer alone`);
      const deaf = [];
      for (const button of await page.locator(buttons).all()) {
        if (!await button.isVisible() || !await button.isEnabled()) continue;
        const [x, y] = await button.evaluate((el, at) => {
          el.scrollIntoView({ block: 'center', behavior: 'instant' });
          const box = el.getBoundingClientRect();
          return at === 'left' ? [Math.ceil(box.left) + 0.5, box.top + box.height / 2] : [box.left + box.width / 2, Math.ceil(box.top) + 0.5];
        }, edge);
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.waitForTimeout(200);
        await page.mouse.up();
        pressed += 1;
        const heard = await button.evaluate((el) => {
          const target = window.__pressed;
          window.__pressed = null;
          return !!target && el.contains(target);
        });
        if (!heard) deaf.push((await button.textContent()).trim());
      }
      assert.deepStrictEqual(deaf, [], `${name}: pressed at the ${edge} edge, and it did nothing`);
    }
    assert(pressed > 20, `under a pointer: only ${pressed} buttons`);
    console.log(`PASS nothing moves under a pointer, and ${pressed} buttons hear a press on their edge`);
  } finally {
    await context.close();
  }
}

// Stage 54. Each field of one line is alone in its form. Enter would send that, and the browser take
// note of it; and Chrome on Android, which went on to the next field by itself, finds none in there.
// So the key does what a phone's keyboard calls it: it goes on to the next, or puts the keyboard
// away. On a computer the field it is pressed in stays as it is.
async function runEnter(browser, baseUrl, phone) {
  const at = `Enter on a ${phone ? 'phone' : 'computer'}`;
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true } : {});
  try {
    const page = await context.newPage();
    const errors = collectErrors(page);
    await page.goto(`${baseUrl}?dashboard=1`, { waitUntil: 'domcontentloaded' });
    await page.locator('#note-start').click();
    await page.locator('#note-view .segmented label').nth(1).click();
    for (const [what, link, hint, leads] of [
      ['a note’s link', await noteFrom(page, baseUrl, 0), 'next', 'note-open-words'],
      ['a note that has ended', await noteFrom(page, baseUrl, 2), 'done', phone ? '' : 'note-paste'],
      ['no link', 'hello', 'done', phone ? '' : 'note-paste'],
    ]) {
      await page.locator('#note-paste').fill(link);
      assert.strictEqual(await page.locator('#note-paste').getAttribute('enterkeyhint'), hint, `${at}: ${what}: what the keyboard calls the key`);
      await page.locator('#note-paste').press('Enter');
      assert.strictEqual(await page.evaluate(() => document.activeElement.id), leads, `${at}: ${what}: where it leads`);
    }
    await page.locator('#note-paste').fill('');
    await page.locator('#note-close').click();
    // The others are not all on the page at the same time, so it is noted what each would do.
    const keys = await page.evaluate(() => {
      const fields = Array.from(document.querySelectorAll('[type="text"], [type="search"]'));
      let does = '';
      for (const field of fields) {
        field.focus = () => { does = field.id; };
        field.blur = () => { does = 'away'; };
      }
      return fields.map((field) => {
        does = '';
        const sent = field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        return { id: field.id, hint: field.getAttribute('enterkeyhint'), does: sent ? 'sends its form' : does };
      });
    });
    const wrong = keys.filter(({ id, hint, does }) => {
      if (hint === 'go') return does === 'sends its form';
      if (id === 'room-id') return does !== 'room-join-key';
      return does !== (phone ? 'away' : '');
    });
    assert(keys.length > 10, `${at}: only ${keys.length} fields`);
    assert.deepStrictEqual(wrong, [], `${at}: not what the key says`);
    assert.deepStrictEqual(errors, [], `${at}: page errors`);
    console.log(`PASS ${at} does what the key says, in ${keys.length} fields, and sends nothing`);
  } finally {
    await context.close();
  }
}

async function run() {
  const port = await getFreePort();
  const app = spawn(process.execPath, [path.join(ROOT, 'server', 'serve.js')], {
    cwd: ROOT,
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), VERBOSE: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let appErrors = '';
  app.stderr.on('data', (chunk) => { appErrors += String(chunk); });
  let browser;

  try {
    await waitForReady(`http://127.0.0.1:${port}/readyz`);
    browser = atAPersonsPace(await chromium.launch({ headless: true, executablePath: findChrome() }));
    for (const width of VIEWPORTS) {
      // Keep each viewport isolated so generated session credentials cannot leak between cases.
      // eslint-disable-next-line no-await-in-loop
      await runViewport(browser, `http://127.0.0.1:${port}/`, width);
    }
    for (const width of DASHBOARD_WIDE_VIEWPORTS) {
      // eslint-disable-next-line no-await-in-loop
      await runDashboardWide(browser, `http://127.0.0.1:${port}/`, width);
    }
    for (const width of LANDING_WIDE_VIEWPORTS) {
      // eslint-disable-next-line no-await-in-loop
      await runLandingOnly(browser, `http://127.0.0.1:${port}/`, width);
    }

    const base = `http://127.0.0.1:${port}/`;
    for (const width of HINDI_VIEWPORTS) {
      // eslint-disable-next-line no-await-in-loop
      await runHindi(browser, base, width);
    }
    for (const language of ['en', 'hi']) {
      // eslint-disable-next-line no-await-in-loop
      await runEveryWidth(browser, base, language);
    }
    for (const tall of [false, true]) {
      // eslint-disable-next-line no-await-in-loop
      await runSharedPage(browser, base, tall);
    }
    await runWindows(browser, base);
    for (const size of STEP_VIEWPORTS) {
      // eslint-disable-next-line no-await-in-loop
      await runSteps(browser, base, size);
    }
    await runIntroAtSize(browser, base, { width: 1440, height: 900 });
    await runIntroAtSize(browser, base, { width: 320, height: 568 });
    await runReducedMotion(browser, base);
    await runGuideLink(browser, base);
    await runIntroPlays(browser, base);
    await runSkipIntro(browser, base);
    await runLandingFetchedAgain(browser, base);
    await runLandingNeverArrives(browser, base);
    await runPartMissing(browser, base);
    await runDashboardLink(browser, base);
    await runAboutCannotLoad(browser, base);
    await runWithoutJavaScript(browser, base);
    await runPageHead(browser, base);
    await runPrivacyAndTerms(browser, base);
    await runSearchEngineView(browser, base);
    await runDashboardVisitsBeforeTheApp(browser, base);
    await runInstallableApp(browser, base);
    await runAsksNobody(browser, base);
    await runUnderAPointer(browser, base);
    await runEnter(browser, base, true);
    await runEnter(browser, base, false);
    console.log('PASS all mobile landing and dashboard layout gates');
  } finally {
    if (browser) await browser.close();
    app.kill('SIGTERM');
  }

  if (appErrors.trim()) console.error(appErrors.trim());
}

run().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
