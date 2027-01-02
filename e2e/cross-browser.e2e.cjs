/**
 * A different browser on each side
 *
 * Every other E2E suite drives Chrome on both ends. This one puts a different
 * engine on each side (Chromium, Firefox, WebKit) and drives the real UI the
 * way a person does: create a room, open the invite link on the other device
 * (or, in every other pairing, type the join code it shows), wait until both
 * sides say "Verified", pick "Download when finished", send
 * files in both directions, and compare the SHA-256 of what the browser
 * downloaded with what was sent.
 *
 * It exists because "works in every browser" is only true if the passphrase
 * proof, flow control, receipts and download mode interoperate between
 * engines, not just between two copies of the same one.
 *
 * Then each pairing shows a screen both ways: the description that asks for the
 * picture goes over the connection itself, and two engines have to agree on it. The browser's
 * own screen picker cannot be answered in a test, so the screen is a moving canvas, whose
 * picture has to move on the other side, and Chromium's has a sound, another in each ear, as
 * only Chrome and Edge take it. WebKit's test build sends no frames of a canvas over
 * a direct connection, so where it shows its screen the check ends at the picture being sent.
 *
 * Then each pairing talks live both ways: one rings, the other answers, each hears
 * the other, whose microphone is a tone of its own, and sees its camera, a canvas; both are off
 * once the call ends. Every packet of its sound is of one size. Then each shows its
 * screen once more: a second picture on a connection can stay blank where the first did not,
 * and a screen after a call must not take the call's place on it.
 *
 * Before that screen come the two other ways to call. With a walkie-talkie each hears
 * the other while that one holds the button, and only then. The room that one of them is in is seen
 * and heard by the other, which is heard there while it holds the button. The connection breaks under
 * that room, and under a call after it: both go on by themselves and are heard, a direct
 * call also where only the relay is left, and directly again.
 *
 * Then both have one page open: each draws and writes on it, one puts a picture there
 * and saves it, the other points. It is the same in both, and gone once it is closed.
 *
 * Then each engine connects once more as the host with its address hidden, so through
 * Atonashi's relay, to the next engine: the same files, screens and calls both ways,
 * packed, sealed and played by the page itself, and WebKit's pictures among them.
 * There the two also call each other in one room: what the other engine plays of the
 * voice comes round again, which it notices, turns down and says; and apart it is loud again. Then
 * each engine calls one whose page cannot turn anything down, as on an iPhone, and does it itself.
 *
 * Then a Firefox set up as Tor Browser is at its Safer level (WebRTC, the camera and the
 * microphone off; fingerprinting resisted, which gives pages blank pictures; no JIT) connects
 * to each engine through Atonashi's relay, as the host and as the device that joins, and the
 * same files go both ways. It watches the other's screen, and hears it.
 *
 * Then each engine hosts a call of three, with one device connected directly and one
 * that hides its address: each hears the other two and not itself, and sees them. After the call,
 * and in a room where nobody hides anything, the two guests are connected with each other:
 * through the one in the middle and directly, with one security code of the two and a file
 * both ways.
 *
 * And a note sealed in each engine, the Tor-like Firefox among them, opens in every other.
 *
 * Before the pairings, each engine walks through the front door on its own:
 * the landing page behind the intro that opens by itself, the landing page
 * fetched only when a visit needs it, and the QR code drawn by a library that
 * is fetched on first use. Those depend on how an engine loads scripts and
 * fonts, which is exactly where engines differ. A window stays where it is as
 * its buttons take the focus, and nothing that was ticked, chosen or typed
 * comes back with Back.
 *
 * Needs the Firefox and WebKit builds that match the installed `playwright`
 * package:   npx playwright install firefox webkit
 * An engine that is not installed, or that has no WebRTC in its Playwright
 * build on this platform, is reported as SKIPPED rather than failed.
 *
 * Env:
 * - CROSS_BROWSER_ENGINES   comma list, default "chromium,firefox,webkit"
 * - CROSS_BROWSER_REQUIRE   comma list of engines that must not be skipped
 * - CROSS_BROWSER_LARGE_MB  size of the larger payload, default 8
 * - CHROME_PATH             Chrome/Chromium executable for the chromium engine
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
  atAPersonsPace,
  comesIn,
  hears,
  inOneRoom,
  launchEngines,
  letWorkletsRun,
  parseList,
  photoOfPaper,
  playsOn,
  press,
  sendAndVerify,
  settled,
  sha256,
  snapshot,
  speaksEvenly,
  startAppServer,
  stopProcess,
  talksInARoom,
  watchErrors,
  watchRequests,
} = require('./browsers.cjs');

const ENGINES = parseList(process.env.CROSS_BROWSER_ENGINES, ['chromium', 'firefox', 'webkit']);
const REQUIRED = new Set(parseList(process.env.CROSS_BROWSER_REQUIRE, []));
const LARGE_BYTES = (() => {
  const mb = Number(process.env.CROSS_BROWSER_LARGE_MB || 8);
  const safe = Number.isFinite(mb) && mb > 0 ? Math.min(40, mb) : 8;
  return Math.floor(safe * 1024 * 1024);
})();

const CONNECT_TIMEOUT_MS = 45_000;

const LANDING_SCRIPT = '**/landing-react/landing-react.js*';

// The landing page's HTML is in index.html from the start; it works once its script has taken
// it over and marked the root. The browsers here stay automated, as a search engine's are, and
// are shown what a person is shown.
const LANDING_READY = '#landing-react-root[data-ready]';

// Keeps the landing page's first element as the HTML brings it, to tell later whether the
// script took it over (as it should) or threw it away and drew a new one (a mismatch).
function keepLandingFromHtml() {
  const keep = () => {
    const first = document.querySelector('#landing-react-root > *');
    if (first && !window.__landingFromHtml) window.__landingFromHtml = first;
  };
  new MutationObserver(keep).observe(document, { childList: true, subtree: true });
}

async function runFrontDoor({ baseUrl, engine }) {
  const label = `front door ${engine.name}`;

  // 1. A first visit: the intro, which opens by itself onto the landing page.
  {
    const context = await engine.browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.addInitScript(keepLandingFromHtml);
    const page = await context.newPage();
    const errors = [];
    watchErrors(page, errors);
    const requests = watchRequests(page, baseUrl);
    try {
      await page.goto(`${baseUrl}/`, { waitUntil: 'commit' });
      await page.locator('#atonashi-preloader').waitFor({ state: 'visible', timeout: 10_000 });
      await page.locator('#atonashi-preloader').waitFor({ state: 'hidden', timeout: 20_000 });
      await page.locator(LANDING_READY).waitFor({ state: 'attached', timeout: 5_000 });
      await page.locator('#hero h1').waitFor({ state: 'visible', timeout: 5_000 });
      await page.evaluate(() => document.fonts.ready);
      const state = await page.evaluate(() => ({
        automated: navigator.webdriver === true,
        kept: document.querySelector('#landing-react-root > *') === window.__landingFromHtml,
        inert: document.querySelector('main.app').inert,
        headline: getComputedStyle(document.querySelector('#hero h1')).fontFamily.split(',')[0].replace(/["']/g, ''),
        sora: document.fonts.check('700 32px "Sora"'),
        steps: document.querySelectorAll('.how-steps-three .how-step-card').length,
        guideOpen: document.querySelector('#how-full-guide').open,
        qrLibraries: `${typeof window.qrcode}/${typeof window.jsQR}`,
      }));
      assert.deepStrictEqual(state, {
        automated: true,
        kept: true,
        inert: false,
        headline: 'Sora',
        sora: true,
        steps: 3,
        guideOpen: false,
        qrLibraries: 'undefined/undefined',
      }, `${label}: landing page`);
      assert.deepStrictEqual(requests.landing(), ['/landing-react/landing-react.js'], `${label}: the landing page is fetched once`);
      assert.deepStrictEqual(
        [...new Set(requests.fonts())].sort(),
        ['/fonts/ibm-plex-mono-latin-400-normal.woff2', '/fonts/sora-latin-wght-normal.woff2'],
        `${label}: fonts a first visit fetched`,
      );
      assert.deepStrictEqual(requests.vendor(), [], `${label}: QR libraries in the page load`);
      assert.deepStrictEqual(requests.outside(), [], `${label}: requests that left the site`);

      // The second device's way in: straight to the box for the code, which stays in view.
      await press(page.locator('#hero').getByRole('button', { name: 'Join with a code' }));
      await page.locator('.app-shell-dashboard').waitFor({ state: 'visible', timeout: 5_000 });
      await page.waitForTimeout(900);
      const box = await page.evaluate(() => {
        const { top, bottom } = document.querySelector('#join-code-input').getBoundingClientRect();
        return { typing: document.activeElement.id, inView: top > document.querySelector('.topbar').getBoundingClientRect().bottom && bottom < window.innerHeight };
      });
      assert.deepStrictEqual(box, { typing: 'join-code-input', inView: true }, `${label}: Join with a code`);
      assert.deepStrictEqual(errors, [], `${label}: errors on a first visit`);
    } finally {
      await context.close();
    }
  }

  // 2. A dashboard link, which is what a join link is: the landing page is not fetched until
  //    "About Atonashi" asks for it. Its first fetch fails here; pressing again fetches again.
  {
    const context = await engine.browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    watchErrors(page, errors);
    const requests = watchRequests(page, baseUrl);
    try {
      let blocked = true;
      await page.route(LANDING_SCRIPT, (route) => (blocked ? route.abort() : route.continue()));
      await page.goto(`${baseUrl}/?dashboard=1`, { waitUntil: 'load' });
      assert.strictEqual(await page.locator('#atonashi-preloader').isVisible(), false, `${label}: a dashboard link showed the intro`);
      await page.locator('.app-shell-dashboard').waitFor({ state: 'visible', timeout: 5_000 });
      assert.deepStrictEqual(requests.landing(), [], `${label}: a dashboard link fetched the landing page`);

      await press(page.locator('#return-landing'));
      await page.waitForFunction(() => /Could not open the About page/.test(document.querySelector('#status').textContent || ''), null, { timeout: 10_000 });
      assert.strictEqual(await page.locator('.app-shell-dashboard').count(), 1, `${label}: the dashboard was left for a page that did not load`);

      blocked = false;
      await press(page.locator('#return-landing'));
      await page.locator('.app-shell-landing').waitFor({ state: 'visible', timeout: 15_000 });
      await page.locator(LANDING_READY).waitFor({ state: 'attached', timeout: 5_000 });
      await page.locator('#hero h1').waitFor({ state: 'visible', timeout: 5_000 });
      assert.deepStrictEqual(
        requests.landing(),
        ['/landing-react/landing-react.js', '/landing-react/landing-react.js?attempt=1'],
        `${label}: fetches of the landing page`,
      );

      // 3. Back on the dashboard. What draws and reads QR codes is fetched once the connect
      //    screen is up, since connecting without internet has no way to fetch it
      //    later, and once only; the invite's code is drawn with it.
      await press(page.locator('#hero').getByRole('button', { name: 'Start a private room' }));
      await page.locator('.app-shell-dashboard').waitFor({ state: 'visible', timeout: 5_000 });
      const detector = await page.evaluate(() => typeof BarcodeDetector === 'function');
      await page.waitForFunction((d) => typeof window.qrcode === 'function' && (d || typeof window.jsQR === 'function'), detector, { timeout: 10_000 });
      await press(page.locator('#launchpad-host'));
      await page.locator('#invite-card').waitFor({ state: 'visible', timeout: 15_000 });
      await press(page.locator('#show-invite-qr'));
      await page.locator('#invite-qr-canvas').waitFor({ state: 'visible', timeout: 10_000 });
      const drawn = await page.evaluate(() => {
        const canvas = document.querySelector('#invite-qr-canvas');
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
        let dark = 0;
        for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 128) dark += 1;
        return { side: canvas.width, dark: dark / (pixels.length / 4) };
      });
      assert(drawn.side >= 200 && drawn.dark > 0.15 && drawn.dark < 0.7, `${label}: the invite QR code is not a code: ${JSON.stringify(drawn)}`);
      assert.deepStrictEqual(
        requests.vendor().sort(),
        detector ? ['/vendor/qrcode-generator.js'] : ['/vendor/jsQR.js', '/vendor/qrcode-generator.js'],
        `${label}: what the dashboard fetched for QR codes`,
      );
      await press(page.locator('#disconnect'));
      assert.deepStrictEqual(requests.outside(), [], `${label}: requests that left the site`);
      // The fetch that was made to fail is reported by the browser itself; nothing else is.
      const unexpected = errors.filter((entry) => !/landing-react\.js|Failed to load resource|ERR_FAILED|NS_ERROR|Load failed|Importing a module script failed/i.test(entry));
      assert.deepStrictEqual(unexpected, [], `${label}: errors on a dashboard link`);
    } finally {
      await context.close();
    }
  }

  // 4. Hindi, asked for in the address: fetched as a module of its own, translated before the
  //    dashboard is shown, and back to English with the switch.
  {
    const context = await engine.browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors = [];
    watchErrors(page, errors);
    const requests = watchRequests(page, baseUrl);
    try {
      await page.goto(`${baseUrl}/?dashboard=1&lang=hi`, { waitUntil: 'load' });
      await page.locator('.app-shell-dashboard').waitFor({ state: 'visible', timeout: 5_000 });
      await page.waitForFunction(() => !document.documentElement.classList.contains('translating'), null, { timeout: 5_000 });
      const read = () => page.evaluate(() => ({
        lang: document.documentElement.lang,
        start: document.querySelector('#launchpad-host').textContent.trim(),
        title: document.title,
      }));
      const hindi = await read();
      assert(hindi.lang === 'hi' && /[\u0900-\u097F]/.test(hindi.start) && /[\u0900-\u097F]/.test(hindi.title), `${label}: not in Hindi: ${JSON.stringify(hindi)}`);
      await press(page.locator('#language-switch'));
      await page.waitForFunction(() => document.documentElement.lang === 'en', null, { timeout: 5_000 });
      const english = await read();
      assert(!/[\u0900-\u097F]/.test(english.start + english.title), `${label}: not back in English: ${JSON.stringify(english)}`);
      assert.deepStrictEqual(requests.outside(), [], `${label}: requests that left the site`);
      assert.deepStrictEqual(errors, [], `${label}: errors in Hindi`);
    } finally {
      await context.close();
    }
  }

  // 5. The Hindi file is lost on its way: the page asks for it once more by itself, and again
  //    each time Hindi is chosen.
  {
    const context = await engine.browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    try {
      let lost = (url) => !url.includes('?attempt=');
      await page.route('**/lang/hi.js*', (route) => (lost(route.request().url()) ? route.abort() : route.continue()));
      const reads = (code) => page.waitForFunction((lang) => {
        const root = document.documentElement;
        return root.lang === lang && !root.classList.contains('translating')
          && /[\u0900-\u097F]/.test(document.querySelector('#launchpad-host').textContent) === (lang === 'hi');
      }, code, { timeout: 5_000 }).catch(() => { throw new Error(`${label}: the Hindi file lost: the page is not in "${code}"`); });
      await page.goto(`${baseUrl}/?dashboard=1&lang=hi`, { waitUntil: 'load' });
      await reads('hi');
      lost = () => true;
      await page.reload({ waitUntil: 'load' });
      await reads('en');
      lost = () => false;
      await press(page.locator('#language-switch'));
      await reads('hi');
    } finally {
      await context.close();
    }
  }

  // 6. A part of the app that does not arrive: none of it runs, and the page says so and works
  //    once loaded again. Firefox may never say then that the page has loaded.
  {
    const context = await engine.browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    try {
      let missing = true;
      await page.route('**/live-relay.js*', (route) => (missing ? route.fulfill({ status: 503, body: '' }) : route.continue()));
      await page.goto(`${baseUrl}/?dashboard=1`, { waitUntil: 'commit' });
      const notice = page.locator('.no-app');
      await notice.waitFor({ state: 'visible', timeout: 5_000 });
      assert.match(await notice.innerText(), /did not load completely/, `${label}: a part of the app missing`);
      missing = false;
      await press(notice.getByRole('button'));
      await page.locator('.app-shell-dashboard').waitFor({ state: 'visible', timeout: 10_000 });
      assert.strictEqual(await notice.count(), 0, `${label}: the message is still there after loading again`);
    } finally {
      await context.close();
    }
  }

  console.log(`PASS ${label}: intro opens by itself, landing page and QR code are fetched when needed, Hindi on request and after its file was lost, a missing part is said`);
}

// What each device is heard by (Hz), and each ear of a screen's sound. They are far apart: WebKit's test
// build now and then loses or repeats a few samples of a stream that a page made itself, as the microphone
// below is, and what comes through the relay. The pieces of a tone also sound a few hundred hertz beside
// it, where they would be taken for the tone of another.
const TONES = [500, 2300, 4100];
const EARS = TONES.slice(0, 2);

// In place of the screen picker, the camera and the microphone: canvases that keep changing
// colour, 640 by 360 for a screen and 640 by 480 for a camera, and a steady tone. Where the
// browser takes a screen's sound, that is a tone in each ear; elsewhere asking for it is refused,
// and the picture has to be asked for alone. What is taken is kept, to see that it is let go. They
// go on the prototype: WebKit forgets a property set on navigator.mediaDevices itself once it
// cleans up memory, and the page then asks for the real screen or microphone, which a test browser
// refuses.
function fakeDevices({ tone, ears }) {
  if (!navigator.mediaDevices || window.__taken) return;
  window.__taken = [];
  const keep = (stream) => {
    window.__taken.push(...stream.getTracks());
    return stream;
  };
  const moving = (width, height) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    let n = 0;
    const draw = () => {
      ctx.fillStyle = `hsl(${(n += 9) % 360} 70% 45%)`;
      ctx.fillRect(0, 0, width, height);
    };
    draw();
    const stream = canvas.captureStream(15);
    const [track] = stream.getVideoTracks();
    const timer = setInterval(() => {
      if (track.readyState === 'ended') clearInterval(timer);
      else draw();
    }, 66);
    return stream;
  };
  const sounding = (left, right) => {
    const ctx = new AudioContext({ sinkId: { type: 'none' } });
    const both = ctx.createChannelMerger(2);
    for (const [side, hz] of [left, right].entries()) {
      const source = ctx.createOscillator();
      const quieter = ctx.createGain();
      source.frequency.value = hz;
      quieter.gain.value = 0.25;
      source.connect(quieter).connect(both, 0, side);
      source.start();
    }
    const sink = ctx.createMediaStreamDestination();
    both.connect(sink);
    // Let go with its track, as a device is: a browser plays only so many sounds at once.
    const [track] = sink.stream.getAudioTracks();
    const stop = track.stop.bind(track);
    track.stop = () => {
      stop();
      ctx.close().catch(() => {});
    };
    return sink.stream;
  };
  const devices = Object.getPrototypeOf(navigator.mediaDevices);
  devices.getDisplayMedia = async (options) => {
    if (options.audio && !ears) throw new TypeError('No sound of a screen here');
    const stream = moving(640, 360);
    if (options.audio) stream.addTrack(sounding(...ears).getAudioTracks()[0]);
    return keep(stream);
  };
  devices.getUserMedia = async (constraints) => keep(constraints.video ? moving(640, 480) : sounding(tone, tone));
}

// Counts the sound a page sends in a call, from outside, for speaksEvenly: over a direct connection
// by the browser's own statistics, and through the relay by the size of each sealed message, which
// is what the relay sees. While only a voice goes, a message is 25 bytes (its kind, its time, the
// heading of the piece in it and the seal) and 89 for every 20 ms of the voice: 80, and 9 that say
// when. It is 25 more where it tells the other device how late that one's messages come. One of any
// other size counts as a byte, which no whole number of packets is.
function countSound() {
  if (window.__soundSent) return;
  const connections = new Set();
  let relayed = 0;
  if (typeof RTCPeerConnection === 'function') {
    for (const name of ['setLocalDescription', 'setRemoteDescription']) {
      const native = RTCPeerConnection.prototype[name];
      RTCPeerConnection.prototype[name] = function keep(...args) {
        connections.add(this);
        return native.apply(this, args);
      };
    }
  }
  const { send } = WebSocket.prototype;
  WebSocket.prototype.send = function count(data) {
    const blocks = [25, 50].map((rest) => (data.byteLength - rest) / 89).find(Number.isInteger);
    if (typeof data !== 'string') relayed += blocks ? blocks * 80 : 1;
    return send.call(this, data);
  };
  window.__soundSent = async () => {
    const out = { audioOut: relayed, soundPackets: 0, loudness: false };
    for (const pc of connections) {
      if (pc.connectionState === 'closed') continue;
      (await pc.getStats()).forEach((stat) => {
        if (stat.type !== 'outbound-rtp' || stat.kind !== 'audio') return;
        out.audioOut += stat.bytesSent;
        out.soundPackets += stat.packetsSent;
      });
      out.loudness ||= pc.remoteDescription.sdp.includes('audio-level');
    }
    return out;
  };
}

/**
 * The buttons at the foot of a window stay in reach and take the focus step by step. The
 * window itself does not move for that, which Safari's engine does when room for them is asked of
 * the window, so its title stays where it is. On the low screen of a phone, where it could move.
 */
async function windowStays({ baseUrl, engine }) {
  const context = await engine.browser.newContext({ viewport: { width: 390, height: 664 } });
  const page = await context.newPage();
  const errors = [];
  watchErrors(page, errors);
  const click = (selector) => page.locator(selector).evaluate((el) => el.click());
  const stands = async (step, button) => {
    await page.waitForTimeout(300);
    assert.deepStrictEqual(await page.evaluate((selector) => {
      const sheet = document.querySelector('#scan-view');
      const { top, bottom } = document.querySelector(selector).getBoundingClientRect();
      return { step: sheet.dataset.step, moved: sheet.scrollTop, couldMove: sheet.scrollHeight > sheet.clientHeight, inSight: top > 0 && bottom <= window.innerHeight };
    }, button), { step, moved: 0, couldMove: true, inSight: true }, `a window's steps ${engine.name}: ${button}`);
  };
  try {
    await page.goto(`${baseUrl}/?dashboard=1&e2e=1`, { waitUntil: 'domcontentloaded' });
    await click('#open-scan');
    await page.locator('#scan-photos').setInputFiles([await photoOfPaper(page)]);
    await page.waitForFunction(() => window.__atonashiE2E.scan === 'shown', null, { timeout: 15_000 });
    await stands('review', '#scan-use');
    await click('#scan-fit');
    await page.waitForFunction(() => window.__atonashiE2E.scan === 'fit', null, { timeout: 15_000 });
    await stands('fit', '#scan-fit-done');
    assert.deepStrictEqual(errors, [], `a window's steps ${engine.name}: errors`);
    console.log(`PASS a window's steps ${engine.name}: it stays where it is`);
  } finally {
    await context.close();
  }
}

/**
 * A page opened again with Back starts afresh. Browsers bring back what was ticked, chosen
 * or typed, from what they keep on the disk, and the tick for "Hide my address" then stood on a page
 * that did not hide it.
 */
async function startsAfresh({ baseUrl, engine }) {
  const context = await engine.browser.newContext();
  const page = await context.newPage();
  const controls = () => page.locator('input:not([type="file"]), select, textarea')
    .evaluateAll((all) => all.map((el) => `${el.id || `${el.name} ${el.value}`}: ${/checkbox|radio/.test(el.type) ? el.checked : el.value}`));
  try {
    await page.goto(`${baseUrl}/?dashboard=1`);
    const before = await controls();
    await page.locator('input:not([type="file"]), select, textarea').evaluateAll((all) => {
      for (const el of all) {
        if (/checkbox|radio/.test(el.type)) el.checked = !el.checked;
        else if (el.options) el.selectedIndex = el.options.length - 1;
        else el.value = el.max || 'typed';
      }
    });
    assert.notDeepStrictEqual(await controls(), before);
    await page.goto('about:blank');
    await page.goBack();
    const after = await controls();
    assert.deepStrictEqual(after.filter((control, i) => control !== before[i]), [], `starts afresh ${engine.name}: brought back by the browser`);
    console.log(`PASS starts afresh ${engine.name}: ${after.length} controls, and nothing comes back with Back`);
  } finally {
    await context.close();
  }
}

// What a device takes stops once nothing wants it.
async function letGoOf(what, { page, engine }) {
  const left = await page.evaluate(() => (window.__taken || []).filter((track) => track.readyState !== 'ended').map((track) => track.kind).join());
  assert.strictEqual(left, '', `${what}: left on in ${engine.name}`);
}

// One side sees the other's picture move. The shape of the canvas, at whatever size the sender
// chose to start with: Firefox starts a canvas small, as it would a camera, where a real screen
// keeps its size. Then its colours as drawn here, left and right, as two may be side by side, which
// change as the picture moves: a browser can give the size of a picture that stays black. A browser
// that gives pages blank pictures is asked for what is on its screen instead.
async function seesItMove(what, { page, engine }, selector, shape) {
  try {
    await page.waitForFunction(([picture, wanted]) => {
      const el = document.querySelector(picture);
      if (!el || el.closest('[hidden]')) return false;
      const [width, height] = [el.videoWidth ?? el.width, el.videoHeight ?? el.height];
      return height > 0 && Math.abs(width / height - wanted) < 0.02;
    }, [selector, shape], { timeout: 20_000 });
  } catch (err) {
    throw new Error(`${what}: no picture (${String(err && err.message ? err.message : err).split('\n')[0]})`);
  }
  // In eighths of its width; as high as a picture beside another is.
  const places = [2, 5];
  const look = async () => {
    if (engine.caps.red !== false) {
      return page.evaluate(([picture, across]) => {
        const canvas = document.createElement('canvas');
        canvas.width = 8;
        canvas.height = 8;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(document.querySelector(picture), 0, 0, 8, 8);
        return across.map((x) => ctx.getImageData(x, 2, 1, 1).data.slice(0, 3).join());
      }, [selector, places]);
    }
    const box = await page.locator(selector).boundingBox();
    const shots = [];
    for (const x of places) {
      const clip = { x: box.x + (box.width * (x + 0.5)) / 8, y: box.y + (box.height * 2.5) / 8, width: 2, height: 2 };
      shots.push(sha256(await page.screenshot({ clip })));
    }
    return shots;
  };
  const seen = places.map(() => new Set());
  for (let i = 0; i < 12 && seen.some((colours) => colours.size < 3); i++) {
    if (i) await page.waitForTimeout(300);
    (await look()).forEach((colour, place) => seen[place].add(colour));
  }
  assert.ok(seen.every((colours) => colours.size >= 3), `${what}: the picture does not move (${seen.map((colours) => [...colours].join(' | ')).join(' and ')})`);
}

const CAMERA = '#call-faces .call-remote:not([hidden])';
const SCREEN = '#screen-view .screen-video:not([hidden])';

// Over a direct connection WebKit's test build sends no frames of a canvas, and a tone broken up
// into noise: there only that some sound comes is checked. Through the relay the page sends both.
const sendsWell = ({ engine }, relayed) => relayed || engine.name !== 'webkit';

function ring({ page }, way = '#talk-live') {
  return page.waitForFunction(() => {
    const button = document.getElementById('talk-live');
    return !button.hidden && !button.disabled && button.textContent === 'Talk live';
  }, null, { timeout: 10_000 }).then(() => press(page.locator(way)));
}

async function answer(what, { page, engine }) {
  await page.locator('#call-answer').waitFor({ state: 'visible', timeout: 10_000 });
  await press(page.locator('#call-answer'));
  await page.waitForFunction(() => !document.getElementById('call-clock').hidden, null, { timeout: 20_000 })
    .catch((err) => { throw new Error(`${what}: not live on ${engine.name} (${String(err && err.message ? err.message : err).split('\n')[0]})`); });
}

// Nothing of the call is left on any of them.
async function over(what, sides) {
  for (const side of sides) {
    await side.page.waitForFunction(() => document.getElementById('call-view').hidden && document.getElementById('room-view').hidden, null, { timeout: 10_000 });
    await letGoOf(`${what}, after the call`, side);
  }
}

// What can be pressed: nothing lies over it.
async function inReach(what, { page, engine }, buttons) {
  await page.waitForFunction((all) => all.every((button) => {
    const el = document.querySelector(button);
    const { left, top, width, height } = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  }), buttons, { timeout: 5_000 }).catch(() => { throw new Error(`${what}: ${buttons.join(', ')} not all in reach on ${engine.name}`); });
}

// One side calls and the other answers, each hears the other, never itself, and sees its camera;
// then the one called hangs up, and nothing is left on. Then the other way, on what the first call
// made: it rings over an open window, goes on beside it, and on the page once that is closed. The
// one calling hangs up, and the other is told.
async function callBothWays(label, a, b, relayed) {
  for (const [caller, callee, ender] of [[a, b, b], [b, a, b]]) {
    const what = `${label}: ${caller.engine.name} calls ${callee.engine.name}`;
    const inWindow = caller === ender;
    if (inWindow) await callee.page.locator('#note-start').evaluate((el) => el.click());
    await ring(caller);
    if (inWindow) await inReach(`${what}, over a window`, callee, ['#call-answer', '#call-decline']);
    await answer(what, callee);
    for (const [side, other] of [[callee, caller], [caller, callee]]) {
      const heard = `${what}, heard by ${side.engine.name}`;
      if (sendsWell(other, relayed)) await hears(heard, side.page, [other.tone], { without: [side.tone] });
      else await hears(heard, side.page, null);
      await speaksEvenly(`${what}, said by ${side.engine.name}`, side.page);
    }
    for (const [side, other] of [[caller, callee], [callee, caller]]) {
      if (!sendsWell(side, relayed)) continue;
      await press(side.page.locator('#call-camera'));
      await seesItMove(`${what}, the camera of the ${side === caller ? 'caller' : 'one called'} seen by ${other.engine.name}`, other, CAMERA, 4 / 3);
    }
    if (inWindow) {
      await inReach(`${what}, beside a window`, callee, ['#call-mute', '#call-end', '#note-close']);
      await press(callee.page.locator('#note-close'));
      await inReach(`${what}, the window closed`, callee, ['#call-mute', '#call-end']);
      if (sendsWell(caller, relayed)) {
        await seesItMove(`${what}, the camera of the caller, the window closed`, callee, CAMERA, 4 / 3);
        await hears(`${what}, the window closed, heard by ${callee.engine.name}`, callee.page, [caller.tone]);
      }
    }
    await press(ender.page.locator('#call-end'));
    await over(what, [caller, callee]);
    if (inWindow) await callee.page.waitForFunction(() => /ended the call after/.test(document.querySelector('#call-over:not([hidden])')?.textContent), null, { timeout: 5_000 });
  }
}

// One is heard by the other while it holds the button, and only then.
async function heardWhileHeld(what, talker, listener, relayed) {
  const heard = `${what}, ${talker.engine.name} heard by ${listener.engine.name}`;
  const clear = sendsWell(talker, relayed);
  const silent = { without: [clear ? talker.tone : 0] };
  await hears(`${heard} before it holds the button`, listener.page, [], silent);
  await talker.page.locator('#call-hold').hover();
  await talker.page.mouse.down();
  await hears(`${heard} while it holds the button`, listener.page, clear ? [talker.tone] : null);
  await talker.page.mouse.up();
  await hears(`${heard} once it let go`, listener.page, [], silent);
}

// The connection of a room breaks, which goes on by itself and is heard at once, long after the
// last press on the page that watches it: Safari's engine starts no sound without one. Each question of a
// test lends the page a press, so nothing is asked from well before the break until the room is back.
async function roomGoesOn(what, room, watcher, relayed) {
  await watcher.page.evaluate(() => {
    window.__broke = false;
    setTimeout(() => window.__line.close(), 6000);
  });
  await watcher.page.waitForFunction(() => {
    const gone = document.getElementById('call-clock').hidden;
    window.__broke ||= gone;
    return window.__broke && !gone;
  }, null, { timeout: 40_000 });
  const says = await watcher.page.locator('#call-notice').textContent();
  assert.ok(!/holds their voice back/.test(says), `${what}, back after a break: ${says}`);
  await hears(`${what}, back after a break`, watcher.page, sendsWell(room, relayed) ? [room.tone] : null);
}

// The two other ways to call: a walkie-talkie, and a device left in a room, which the
// other one sees and hears.
async function heldCalls(label, a, b, relayed) {
  const talkie = `${label}: a walkie-talkie`;
  await ring(a, '#hold-talk');
  await answer(talkie, b);
  await heardWhileHeld(talkie, a, b, relayed);
  await heardWhileHeld(talkie, b, a, relayed);
  await press(b.page.locator('#call-end'));
  await over(talkie, [a, b]);

  const [room, watcher] = [b, a];
  const watched = `${label}: the room ${room.engine.name} is in, watched by ${watcher.engine.name}`;
  await ring(room, '#watch-room');
  await press(room.page.locator('#room-start'));
  await answer(watched, watcher);
  await hears(watched, watcher.page, sendsWell(room, relayed) ? [room.tone] : null);
  if (sendsWell(room, relayed)) await seesItMove(watched, watcher, CAMERA, 4 / 3);
  await roomGoesOn(watched, room, watcher, relayed);
  await heardWhileHeld(watched, watcher, room, relayed);
  await press(watcher.page.locator('#call-end'));
  await over(watched, [room, watcher]);
}

// What a page sends goes by here, so that its connection can be broken, and the next answer to a call
// (`__lateAnswer`) be held up on its way. With `__apart` on both the two find no direct way to each
// other, as from two networks that let nobody in.
function tapConnection() {
  const tap = (Line, ours) => {
    const { send } = Line.prototype;
    Line.prototype.send = function tapped(data) {
      if (ours(this)) window.__line = this;
      const late = window.__lateAnswer === 'next' && ArrayBuffer.isView(data) && new TextDecoder('latin1').decode(data).includes('"t":"pickup"');
      if (!late) return send.call(this, data);
      window.__lateAnswer = 'held up';
      setTimeout(() => {
        send.call(this, data);
        window.__lateAnswer = 'gone';
      }, 600);
      return undefined;
    };
  };
  if (window.RTCDataChannel) tap(RTCDataChannel, () => true);
  tap(WebSocket, ({ url }) => url.includes('/relay'));
  if (!window.RTCPeerConnection) return;
  const { addIceCandidate } = RTCPeerConnection.prototype;
  RTCPeerConnection.prototype.addIceCandidate = function add(...args) {
    return window.__apart ? Promise.resolve() : addIceCandidate.apply(this, args);
  };
}

// The connection breaks in the middle of a call, which goes on by itself once it is back, from a
// direct one also where only the relay is left, and back again. Before that one is ended in the very moment
// it is answered, as the first thing asked for on a connection: what that leaves behind stands in the way of
// nothing.
async function callGoesOn(label, caller, callee, relayed) {
  const what = `${label}: ${caller.engine.name} calls ${callee.engine.name}, and the connection breaks`;
  const sides = [caller, callee];
  const both = (check, arg = null) => Promise.all(sides.map(({ page }) => page.waitForFunction(check, arg, { timeout: 40_000 })));
  const breakIt = async (seen) => {
    const broken = both(seen);
    await callee.page.evaluate(() => window.__line.close());
    await broken;
  };
  const late = (state) => callee.page.waitForFunction((wanted) => window.__lateAnswer === wanted, state, { timeout: 10_000 });

  await breakIt(() => document.getElementById('talk-live').disabled);
  if (!relayed) {
    await callee.page.evaluate(() => { window.__lateAnswer = 'next'; });
    await ring(caller);
    await callee.page.locator('#call-answer').waitFor({ state: 'visible', timeout: 10_000 });
    await press(callee.page.locator('#call-answer'));
    await late('held up');
    await press(caller.page.locator('#call-end'));
    await over(`${what}, ended as it was answered`, sides);
    await late('gone');
  }
  await ring(caller);
  await answer(what, callee);
  for (const way of relayed ? [''] : ['directly', 'through a relay', 'directly once more']) {
    const byRelay = relayed || way.endsWith('relay');
    for (const { page } of sides) await page.evaluate((apart) => { window.__apart = apart; }, byRelay);
    await breakIt(() => /^Reconnecting to /.test(document.getElementById('call-title').textContent));
    // Firefox cannot always tell that a connection is direct, and then the page does not say so.
    await both((relay) => /^Talking live with /.test(document.getElementById('call-title').textContent)
      && !document.getElementById('call-clock').hidden
      && (relay === null || (document.getElementById('product-signal-label').textContent === 'Connected through a relay') === relay), relayed ? null : byRelay);
    for (const [side, other] of [[callee, caller], [caller, callee]]) {
      const heard = `${what}, heard by ${side.engine.name} once it is back${way && `, connected ${way}`}`;
      if (sendsWell(other, byRelay)) await hears(heard, side.page, [other.tone], { without: [side.tone] });
      else await hears(heard, side.page, null);
    }
  }
  await press(caller.page.locator('#call-end'));
  await over(what, sides);
}

// One side calls the other in the same room, where its microphone hears what that one plays of it.
// The side that `acts` turns that down, and says so for as long as it does.
async function oneRoom(what, talker, player, acts) {
  await talksInARoom(talker.page);
  await ring(talker);
  await answer(what, player);
  const says = ({ page }) => page.evaluate(() => /hear each other/.test(document.querySelector('#call-notice:not([hidden])')?.textContent));
  // Where pieces of the sound are lost, as in WebKit's test build or on a busy computer, it takes longer.
  const until = async (near) => {
    for (const end = Date.now() + 60_000; (await says(acts)) !== near; await acts.page.waitForTimeout(100)) {
      if (Date.now() > end) throw new Error(`${what}: ${near ? 'nothing' : 'still'} said of it on ${acts.engine.name}`);
    }
  };
  const loud = () => (acts === player ? player.page.evaluate(() => document.querySelector('#call-speakers audio').volume) : comesIn(player.page));
  // What is said is not always as loud; and what was turned down goes up again bit by bit, until it comes
  // round once more. So it is listened to until it is as it should be.
  const loudOnce = async (right) => {
    let now = await loud();
    for (const end = Date.now() + 25_000; !right(now) && Date.now() < end; await acts.page.waitForTimeout(100)) now = await loud();
    return now;
  };
  await loudOnce((now) => now > 0.02); // it has begun
  const before = await loud();
  const apart = inOneRoom(talker.page, player.page);
  await until(true);
  assert.ok(!(await says(acts === player ? talker : player)), `${what}: both sides turn it down`);
  const near = await loudOnce((now) => now < before * 0.6);
  await apart();
  await until(false);
  const far = await loudOnce((now) => near < now * 0.6);
  assert.ok(near < before * 0.6 && near < far * 0.6 && (acts !== player || far === 1), `${what}: ${near} times as loud then, ${before} before and ${far} after`);
  await press(talker.page.locator('#call-end'));
  await player.page.waitForFunction(() => document.getElementById('call-view').hidden, null, { timeout: 10_000 });
}

// One side shows its screen and the other watches it move, and hears it where the browser takes
// its sound, then stops. Then the other way, from a side that can show one.
async function screenBothWays(label, a, b, relayed) {
  for (const [sharer, viewer] of [[a, b], [b, a]]) {
    if (sharer.engine.caps.media === false) continue;
    const what = `${label}: ${sharer.engine.name} shows its screen to ${viewer.engine.name}`;
    await sharer.page.waitForFunction(() => {
      const button = document.getElementById('show-screen');
      return !button.hidden && !button.disabled && button.textContent === 'Show my screen';
    }, null, { timeout: 10_000 });
    await press(sharer.page.locator('#show-screen'));
    const watch = viewer.page.locator('#transfers .transfer-action', { hasText: /^Watch$/ }).last();
    await watch.waitFor({ state: 'visible', timeout: 10_000 });
    await press(watch);
    if (sendsWell(sharer, relayed)) await seesItMove(what, viewer, SCREEN, 16 / 9);
    else {
      // Checked up to the picture going: it answered, and the other side took the answer and is
      // waiting for the picture.
      await sharer.page.waitForFunction(() => document.getElementById('transfers').textContent.includes('They see your screen now'), null, { timeout: 10_000 });
      await viewer.page.waitForTimeout(1500);
      assert.ok(await viewer.page.evaluate(() => !document.getElementById('screen-view').hidden), `${what}: the answer was refused`);
    }
    if (sharer.ears) {
      for (const [channel, hz] of EARS.entries()) {
        await hears(`${what}, ear ${channel}`, viewer.page, [hz], { without: [EARS[1 - channel]], channel });
      }
    }
    assert.strictEqual(await viewer.page.locator('#screen-sound').isVisible(), !!sharer.ears, `${what}: the button for its sound`);
    await press(viewer.page.locator('#screen-stop-watching'));
    await viewer.page.waitForFunction(() => document.getElementById('screen-view').hidden, null, { timeout: 5_000 });
    await sharer.page.waitForFunction(() => document.getElementById('show-screen').textContent === 'Show my screen', null, { timeout: 10_000 });
    await letGoOf(`${what}, after it`, sharer);
  }
}

// A browser with no camera, microphone or screen to give is offered neither, and offers a
// recording in place of a screen; one that calls it is told so.
async function cannotTalk(label, { page, engine }, other) {
  const offered = await page.evaluate(() => ({
    shown: ['talk-live', 'show-screen', 'send-recording'].filter((id) => !document.getElementById(id).hidden).join(),
    why: document.getElementById('live-why').textContent,
  }));
  assert.deepStrictEqual(offered, {
    shown: 'send-recording',
    why: 'This browser cannot show its screen live: record it with the device’s own screen recorder, then send the recording. They see it once and get no copy.',
  }, `${label}: what ${engine.name} is offered`);
  await ring(other);
  await other.page.waitForFunction(() => document.getElementById('transfers').textContent.includes('The other device cannot talk live from the browser it uses. Nothing was sent.'), null, { timeout: 10_000 });
  await letGoOf(`${label}, a call it cannot take`, other);
}

// One opens the page and the other is asked. Both draw at once and each writes, one points, and one
// whose browser gives back what it draws puts a picture on it and saves it all. Both show the same,
// and once it is closed neither has any of it.
async function onePage(label, a, b) {
  const what = `${label}, the shared page`;
  const sides = [a, b];
  // What a side has of it when a step fails: its tool, where anybody points, and the pictures it draws
  // in half a second.
  const seen = ({ page, engine }) => page.evaluate(async () => {
    const box = document.getElementById('board-page').getBoundingClientRect();
    const points = Array.from(document.querySelectorAll('.board-trails .board-dot'), (dot) => {
      const { left, top, width, height } = dot.getBoundingClientRect();
      return [(left + width / 2 - box.left) / box.width, (top + height / 2 - box.top) / box.height].map((part) => Number(part.toFixed(3)));
    });
    let drawn = 0;
    let going = true;
    const count = () => { drawn += 1; if (going) requestAnimationFrame(count); };
    requestAnimationFrame(count);
    await new Promise((done) => { setTimeout(done, 500); });
    going = false;
    return { state: document.getElementById('board-state').textContent, tool: document.querySelector('.board-tools input:checked')?.value, points, drawn };
  }).then(JSON.stringify, String).then((view) => `${engine.name} has ${view}`);
  const until = (which, { page, engine }, test, arg = null) => page.waitForFunction(test, arg, { timeout: 10_000 }).catch(async (err) => {
    const first = String(err && err.message ? err.message : err).split('\n')[0];
    throw new Error(`${what}: ${which} in ${engine.name} (${first}); ${(await Promise.all(sides.map(seen))).join(', ')}`);
  });
  const at = ({ page }, place) => page.evaluate(([x, y]) => {
    const box = document.getElementById('board-page').getBoundingClientRect();
    return [box.left + box.width * x, box.top + box.height * y];
  }, place);
  const choose = ({ page }, tool) => press(page.locator(`.board-tools label:has(input[value="${tool}"])`));
  const draw = async (side, places) => {
    const [first, ...rest] = await Promise.all(places.map((place) => at(side, place)));
    await side.page.mouse.move(...first);
    await side.page.mouse.down();
    for (const place of rest) await side.page.mouse.move(...place, { steps: 6 });
    await side.page.mouse.up();
  };
  const write = async (side, place, words) => {
    await choose(side, 'write');
    await side.page.mouse.click(...await at(side, place));
    await side.page.keyboard.type(words);
    await side.page.keyboard.press('Control+Enter');
  };
  // What is drawn, in the order it lies in, and what is written.
  const read = ({ page }) => page.evaluate(() => [
    Array.from(document.querySelectorAll('#board-lines > *'), (line) => `${line.getAttribute('class')} ${line.getAttribute('d')}`),
    Array.from(document.querySelectorAll('#board-texts > *'), (text) => [text.className, text.style.left, text.style.top, text.textContent].join(' ')).sort(),
  ]);
  const same = async (which, lines, texts) => {
    for (const from = Date.now(); ;) {
      const [one, other] = await Promise.all(sides.map(read));
      if (JSON.stringify(one) === JSON.stringify(other) && one[0].length === lines && one[1].length === texts) return;
      if (Date.now() - from > 10_000) throw new Error(`${what}: ${which}: ${JSON.stringify(one).slice(0, 700)}\nand in ${b.engine.name} ${JSON.stringify(other).slice(0, 700)}`);
      await a.page.waitForTimeout(50);
    }
  };
  const alone = (side) => until('it was closed by the other, and not said', side, () => document.getElementById('board-state').textContent === 'Nobody else has this page open');

  await until('it cannot be opened', a, () => document.getElementById('write-draw').disabled === false);
  await press(a.page.locator('#write-draw'));
  await press(b.page.locator('#transfers .transfer-action', { hasText: 'Open it' }));
  await until('not open on both', a, () => /^With /.test(document.getElementById('board-state').textContent));
  await Promise.all([draw(a, [[0.1, 0.2], [0.25, 0.5], [0.4, 0.2]]), draw(b, [[0.6, 0.2], [0.75, 0.5], [0.9, 0.2]])]);
  await Promise.all([write(a, [0.1, 0.65], 'Platform 9, 10:45'), write(b, [0.6, 0.65], 'ठीक है ✓')]);
  await same('drawn and written by both', 2, 2);

  const [able, other] = a.engine.caps.red === false ? [b, a] : [a, b];
  for (const side of sides) {
    const offered = await side.page.locator('#board-save').isVisible();
    assert.strictEqual(offered, side.engine.caps.red !== false, `${what}: saving it is ${offered ? '' : 'not '}offered in ${side.engine.name}`);
  }
  await able.page.locator('#board-picture').setInputFiles(path.join(__dirname, '../client/icon-192.png'));
  await until('the picture did not come', other, async () => {
    const href = document.querySelector('.board-picture').getAttribute('href');
    if (!href) return false;
    const image = new Image();
    image.src = href;
    await image.decode();
    return image.naturalWidth === 192 && image.naturalHeight === 192;
  });
  const [download] = await Promise.all([able.page.waitForEvent('download', { timeout: 10_000 }), press(able.page.locator('#board-save'))]);
  const saved = fs.readFileSync(await download.path());
  assert.ok(saved.toString('latin1', 1, 4) === 'PNG' && saved.readUInt32BE(16) === 1600 && saved.readUInt32BE(20) === 1200 && saved.length > 10_000,
    `${what}: saved from ${able.engine.name} it is ${saved.length} bytes beginning ${saved.toString('hex', 0, 24)}`);

  await choose(b, 'point');
  // Compared with where the mouse arrived: on a busy computer that is not always where it was sent.
  await b.page.evaluate(() => {
    const page = document.getElementById('board-page');
    page.parentElement.addEventListener('pointermove', ({ clientX, clientY }) => {
      const box = page.getBoundingClientRect();
      window.__pointed = [(clientX - box.left) / box.width, (clientY - box.top) / box.height];
    });
  });
  await b.page.mouse.move(...await at(b, [0.4, 0.4]));
  await b.page.mouse.move(...await at(b, [0.5, 0.8]), { steps: 6 });
  await until('the mouse did not get onto the page', b, () => window.__pointed && window.__pointed[0] > 0.49 && window.__pointed[1] > 0.5);
  const pointed = await b.page.evaluate(() => window.__pointed);
  if (Math.abs(pointed[1] - 0.8) > 0.01) console.log(`${what}: in ${b.engine.name} the mouse arrived at ${pointed.map((part) => part.toFixed(3))}`);
  await until('where the other points does not show', a, ([x, y]) => {
    const dot = document.querySelector('.board-trails .board-dot');
    if (!dot) return false;
    const [d, page] = [dot.getBoundingClientRect(), document.getElementById('board-page').getBoundingClientRect()];
    return Math.abs((d.left + d.width / 2 - page.left) / page.width - x) < 0.01 && Math.abs((d.top + d.height / 2 - page.top) / page.height - y) < 0.01;
  }, pointed);
  await same('after pointing', 2, 2);

  await press(a.page.locator('#board-close'));
  await alone(b);
  // The last to have it is asked once more, unless it has just been saved there.
  await press(b.page.locator('#board-close'));
  if (b !== able) {
    assert.strictEqual(await b.page.locator('#board-close').textContent(), 'Close anyway', `${what}: the last of it was closed at once in ${b.engine.name}`);
    await press(b.page.locator('#board-close'));
  }
  for (const side of sides) {
    await until('something of it was left', side, () => document.getElementById('board-view').hidden
      && !document.querySelector('#board-lines > *, #board-texts > *, .board-picture[href]'));
  }
}

async function openSide(engine, tone, errors, script = null) {
  const context = await engine.browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 900 } });
  if (script) await context.addInitScript(script);
  const page = await context.newPage();
  watchErrors(page, errors);
  await letWorkletsRun(page);
  return { context, page, engine, tone, ears: engine.name === 'chromium' ? EARS : null };
}

async function makeRoom(baseUrl, { page }, hideAddress) {
  await page.goto(`${baseUrl}/?dashboard=1`, { waitUntil: 'domcontentloaded' });
  if (hideAddress) await hideItsAddress(page);
  await press(page.locator('#launchpad-host'));
  await page.locator('#invite-card').waitFor({ state: 'visible', timeout: 15_000 });
}

function hideItsAddress(page) {
  return page.evaluate(() => {
    const box = document.getElementById('hide-address');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
  });
}

// The other device types the join code: two engines' X25519 and connection certificates have to
// agree, and the passphrase comes across with the code.
async function joinByCode(baseUrl, host, { page }, hideAddress) {
  await host.page.waitForFunction(() => /^[0-9]{3} [0-9]{3} [0-9]{3}$/.test(document.querySelector('#join-code-value').textContent), null, { timeout: 10_000 });
  const code = await host.page.locator('#join-code-value').textContent();
  await page.goto(`${baseUrl}/?dashboard=1`, { waitUntil: 'domcontentloaded' });
  if (hideAddress) await hideItsAddress(page);
  await page.locator('#join-code-input').fill(code);
  await press(page.locator('#join-with-code'));
}

function untilVerified({ page }) {
  return page.waitForFunction(() => document.querySelector('#security-chip').textContent.includes('Verified'), null, { timeout: CONNECT_TIMEOUT_MS });
}

async function explained(err, sides) {
  const views = await Promise.all(sides.map(({ page }) => snapshot(page)));
  return new Error([
    String(err && err.message ? err.message : err),
    ...sides.map(({ engine }, i) => `${i ? 'joiner' : 'host'} (${engine.name}): ${JSON.stringify(views[i])}`),
  ].join('\n'));
}

async function runPair({ baseUrl, host, joiner, byCode, hideAddress = false }) {
  const label = `${host.name} -> ${joiner.name} ${byCode ? 'by code' : 'by link'}${hideAddress ? ', address hidden, through Atonashi’s relay' : ''}`;
  const hostErrors = [];
  const joinErrors = [];
  const hostSide = await openSide(host, TONES[0], hostErrors);
  const joinSide = await openSide(joiner, TONES[1], joinErrors);
  const { page: hostPage } = hostSide;
  const { page: joinPage } = joinSide;

  try {
    // 1. Host creates a room, with its address hidden when asked: with no TURN server that
    //    goes through Atonashi's relay, whose sealing two engines have to agree on.
    await makeRoom(baseUrl, hostSide, hideAddress);

    if (byCode) await joinByCode(baseUrl, hostSide, joinSide);
    else {
      // 2. The link alone is enough: the other device opens it and types nothing.
      const box = hostPage.locator('#include-passphrase-link');
      await press(box);
      await hostPage.waitForFunction(() => /passphrase=/.test(document.querySelector('#join-link').value), null, { timeout: 10_000 }).catch(async () => {
        throw new Error(`${label}: the passphrase never came into the link, the box is ${await box.isChecked() ? 'ticked' : 'not ticked'}`);
      });
      await joinPage.goto(await hostPage.locator('#join-link').inputValue(), { waitUntil: 'domcontentloaded' });
    }
    await Promise.all([untilVerified(hostSide), untilVerified(joinSide)]).catch(async (err) => {
      throw await explained(`${label}: the two browsers never reached "Verified" (${String(err && err.message ? err.message : err).split('\n')[0]})`, [hostSide, joinSide]);
    });

    // Through Atonashi's relay, each says so: a device that hides its address, or has no WebRTC,
    // that its address is hidden, and the other that it goes through a relay.
    const relayed = hideAddress || !host.caps.webrtc || !joiner.caps.webrtc;
    if (relayed) {
      for (const [page, engine] of [[hostPage, host], [joinPage, joiner]]) {
        const own = (engine === host && hideAddress) || !engine.caps.webrtc;
        await page.waitForFunction(
          (text) => document.getElementById('product-signal-label').textContent === text,
          own ? 'Connected, your address hidden' : 'Connected through a relay',
          { timeout: 15_000 },
        );
      }
    }

    // The folder choice must only be offered where the browser can honour it.
    for (const side of [hostSide, joinSide]) {
      const folderOffered = await side.page.locator('#pick-receive-folder').isVisible();
      assert.strictEqual(
        folderOffered,
        side.engine.caps.folderPicker,
        `${label}: "Save to a folder" visible=${folderOffered} on ${side.engine.name}, whose folder picker support is ${side.engine.caps.folderPicker}`,
      );
      assert.strictEqual(await side.page.locator('#ready-download').isVisible(), true, `${label}: download mode is not offered on ${side.engine.name}`);
    }

    // 3. Host -> joiner: a larger random file (exercises flow control and
    //    per-chunk encryption) plus a small one with a non-ASCII name.
    const forwardFiles = [
      { name: `cross-${host.name}-to-${joiner.name}.bin`, mimeType: 'application/octet-stream', buffer: crypto.randomBytes(LARGE_BYTES) },
      { name: 'résumé – 測試 file.txt', mimeType: 'text/plain', buffer: Buffer.from('Atonashi cross-browser check.\n'.repeat(257), 'utf8') },
    ];
    let forward;
    let backward;
    let live;
    try {
      forward = await sendAndVerify({ label: `${label} (host sends)`, from: hostPage, to: joinPage, files: forwardFiles });

      // 4. Joiner -> host on the same session.
      const backwardFiles = [
        { name: `cross-${joiner.name}-to-${host.name}.bin`, mimeType: 'application/octet-stream', buffer: crypto.randomBytes(Math.max(1024 * 1024, Math.floor(LARGE_BYTES / 2))) },
      ];
      backward = await sendAndVerify({ label: `${label} (joiner sends)`, from: joinPage, to: hostPage, files: backwardFiles });

      // 5. A screen and a call, both ways, a screen once more, and a page. The stand-ins are put
      //    in place on the pages themselves: WebKit under Playwright skips init scripts on a page
      //    opened by a link that ends in a fragment.
      const sides = [hostSide, joinSide];
      for (const { page, tone, ears } of sides) {
        await page.evaluate(fakeDevices, { tone, ears });
        await page.evaluate(countSound);
        await page.evaluate(tapConnection);
      }
      const unable = sides.find((side) => side.engine.caps.media === false);
      await screenBothWays(label, ...sides, relayed);
      if (unable) await cannotTalk(label, unable, sides.find((side) => side !== unable));
      else {
        await callBothWays(label, ...sides, relayed);
        await heldCalls(label, ...sides, relayed);
        await callGoesOn(label, ...sides, relayed);
      }
      if (hideAddress) await oneRoom(`${label}: in one room`, ...sides, joinSide);
      await screenBothWays(`${label}, after a call`, ...sides, relayed);
      await onePage(label, ...sides);
      live = `${unable ? `its screen watched in ${unable.engine.name}` : 'screens and calls both ways, one that goes on after a break, a walkie-talkie, and a room that does too'}, one page for both`;
    } catch (err) {
      throw await explained(err, [hostSide, joinSide]);
    }

    // 6. Leaving is explained on the other side.
    await press(hostPage.locator('#disconnect'));
    await hostPage.locator('#room-controls').waitFor({ state: 'visible', timeout: 10_000 });
    await joinPage.locator('#notice').waitFor({ state: 'visible', timeout: 20_000 });

    assert.deepStrictEqual(hostErrors, [], `${label}: errors in the ${host.name} console`);
    assert.deepStrictEqual(joinErrors, [], `${label}: errors in the ${joiner.name} console`);

    const rate = (r) => `${(r.bytes / (1024 * 1024)).toFixed(1)} MiB in ${(r.ms / 1000).toFixed(1)}s`;
    console.log(`PASS ${label}: host sent ${rate(forward)}, joiner sent ${rate(backward)}, all hashes match, ${live}`);
  } finally {
    await hostSide.context.close().catch(() => {});
    await joinSide.context.close().catch(() => {});
  }
}

// Through Atonashi's relay, a device calls one in the same room whose page cannot turn down what it
// plays: it sends its own voice softer.
async function runOneRoom({ baseUrl, talker, player }) {
  const label = `in one room: ${talker.name}, and ${player.name} as on an iPhone`;
  const errors = [[], []];
  const sides = [];
  try {
    sides.push(await openSide(talker, TONES[0], errors[0]), await openSide(player, TONES[1], errors[1], playsOn));
    await makeRoom(baseUrl, sides[0], true);
    await joinByCode(baseUrl, ...sides);
    await Promise.all(sides.map(untilVerified));
    for (const { page, tone, ears } of sides) await page.evaluate(fakeDevices, { tone, ears });
    await oneRoom(label, ...sides, sides[0]);
    for (const [i, side] of sides.entries()) assert.deepStrictEqual(errors[i], [], `${label}: errors in the ${side.engine.name} console`);
    console.log(`PASS ${label}`);
  } catch (err) {
    throw await explained(err, sides);
  } finally {
    for (const { context } of sides) await context.close().catch(() => {});
  }
}

// Everyone sends to everyone: turned on by the device that made the room, joined by both
// guests. Each has the other as its second device, with one security code of the two, and a file
// goes to that one alone, both ways.
async function sendToEachOther(label, middle, guests) {
  await press(middle.page.locator('#circle-on'));
  for (const { page } of guests) await press(page.locator('#transfers .transfer-action', { hasText: 'Join in' }));
  const codes = [];
  for (const { page } of guests) {
    const digits = page.locator('#device-list .device:nth-child(2) .device-code:not([hidden]) b');
    await digits.waitFor({ state: 'visible', timeout: CONNECT_TIMEOUT_MS });
    codes.push(await digits.textContent());
  }
  assert.ok(codes[0] && codes[0] === codes[1], `${label}: the two guests have the codes ${codes.join(' and ')}`);
  for (const [from, to] of [guests, [...guests].reverse()]) {
    const boxes = from.page.locator('#device-list input[type="checkbox"]');
    // The other guest has only just come into the list.
    await settled(from.page);
    await boxes.nth(0).setChecked(false);
    await boxes.nth(1).setChecked(true);
    await sendAndVerify({
      label: `${label}: ${from.engine.name} sends to ${to.engine.name}`,
      from: from.page,
      to: to.page,
      files: [{ name: `between-guests-from-${from.engine.name}.bin`, mimeType: 'application/octet-stream', buffer: crypto.randomBytes(1024 * 1024) }],
    });
  }
}

// One makes a room and two join it, the second with its address hidden where one `hides`.
async function roomOfThree({ baseUrl, label, engines, hides }, act) {
  const errors = engines.map(() => []);
  const sides = [];
  try {
    for (const [i, engine] of engines.entries()) sides.push(await openSide(engine, TONES[i], errors[i]));
    const [middle, ...others] = sides;
    await makeRoom(baseUrl, middle, false);
    for (const [i, side] of others.entries()) {
      if (i) {
        await press(middle.page.locator('#add-device'));
        await middle.page.locator('#invite-card').waitFor({ state: 'visible', timeout: 10_000 });
      }
      await joinByCode(baseUrl, middle, side, hides && i === 1);
      await untilVerified(side);
      await middle.page.waitForFunction((n) => document.querySelectorAll('#device-list .device').length === n && document.getElementById('invite-card').hidden, i + 1, { timeout: 15_000 });
    }
    await act(...sides);
    for (const [i, side] of sides.entries()) assert.deepStrictEqual(errors[i], [], `${label}: errors in the ${side.engine.name} console`);
    console.log(`PASS ${label}`);
  } catch (err) {
    throw await explained(err, sides);
  } finally {
    for (const { context } of sides) await context.close().catch(() => {});
  }
}

// A call of three: the device that made the room rings both, one connected directly and one that
// hides its address and so comes through Atonashi's relay. Each is told before it answers that one
// more will hear it. Each hears the other two, never itself, and sees their cameras: the one in the
// middle each apart, the others in one picture. Taken out by one press, a device leaves the other
// two talking; ended by the one that made the room, the call is over for all. Then the two guests
// send to each other: through the one in the middle, as one of them hides its address.
async function runGroup({ baseUrl, host, direct, relayed }) {
  const label = `a call of three: ${host.name} with ${direct.name}, and ${relayed.name} through Atonashi’s relay`;
  await roomOfThree({ baseUrl, label, engines: [host, direct, relayed], hides: true }, async (...sides) => {
    const [middle, ...others] = sides;
    for (const { page, tone, ears } of sides) await page.evaluate(fakeDevices, { tone, ears });
    await ring(middle);
    for (const side of others) {
      await side.page.waitForFunction(() => document.getElementById('call-state').textContent.startsWith('With 1 more device, which will hear you too. '), null, { timeout: 10_000 });
    }
    for (const side of others) await answer(label, side);
    // The voice of the first is noise to all where its browser sends it so, and to the first all
    // that the one in the middle sends.
    const [first, second] = others;
    const clear = sendsWell(first, false);
    for (const side of sides) {
      const heard = `${label}, heard by ${side.engine.name}`;
      const tones = sides.filter((one) => one !== side && (clear || one !== first)).map(({ tone }) => tone);
      if (side === first && !sendsWell(middle, false)) await hears(heard, side.page, null);
      else await hears(heard, side.page, tones, clear || side === first ? { without: [side.tone] } : {});
    }
    for (const side of sides) await press(side.page.locator('#call-camera'));
    if (clear) await seesItMove(`${label}, the first seen in the middle`, middle, 'video.call-remote:not([hidden])', 4 / 3);
    await seesItMove(`${label}, the second seen in the middle`, middle, 'canvas.call-remote:not([hidden])', 4 / 3);
    if (sendsWell(middle, false)) await seesItMove(`${label}, the two others seen by the first`, first, CAMERA, 4 / 3);
    await seesItMove(`${label}, the two others seen by the second`, second, CAMERA, 4 / 3);
    // One is taken out, and the two left hear each other alone.
    await press(middle.page.locator('.call-person button').first());
    await first.page.waitForFunction(() => document.getElementById('call-view').hidden, null, { timeout: 10_000 });
    await letGoOf(`${label}, taken out`, first);
    for (const [side, other] of [[middle, second], [second, middle]]) {
      await hears(`${label}, once one was taken out, heard by ${side.engine.name}`, side.page, [other.tone], { without: [first.tone, side.tone] });
    }
    await press(middle.page.locator('#call-end'));
    await over(label, [middle, second]);
    await sendToEachOther(`${label}, the two guests through ${middle.engine.name}`, middle, others);
  });
}

// The two guests of a room send to each other over a connection of their own.
async function runCircle({ baseUrl, host, guests }) {
  const label = `everyone to everyone: ${guests.map(({ name }) => name).join(' and ')}, brought together by ${host.name}`;
  await roomOfThree({ baseUrl, label, engines: [host, ...guests], hides: false }, (middle, ...others) => sendToEachOther(label, middle, others));
}

// A Firefox set up as Tor Browser 16 is at its Safer level, from Tor Browser's own settings:
// WebRTC, the camera and the microphone off, and fingerprinting resisted, which among much else
// gives pages a blank picture for what they draw (000-tor-browser.js); and no JIT, MathML,
// Graphite or SVG fonts (SecurityLevel.sys.mjs), nor, as NoScript does, WebAssembly or fonts
// from the site. Safer is Standard and more, so what works here works at Standard too.
const TOR_BROWSER_SAFER = {
  'media.peerconnection.enabled': false,
  'media.navigator.enabled': false,
  'privacy.resistFingerprinting': true,
  'javascript.options.ion': false,
  'javascript.options.baselinejit': false,
  'javascript.options.native_regexp': false,
  'javascript.options.asmjs': false,
  'javascript.options.wasm': false,
  'mathml.disabled': true,
  'gfx.font_rendering.graphite.enabled': false,
  'gfx.font_rendering.opentype_svg.enabled': false,
  'gfx.downloadable_fonts.enabled': false,
};

// What a page in this browser is offered, read in a page of its own.
async function readCaps(browser, baseUrl) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(`${baseUrl}/healthz`, { waitUntil: 'domcontentloaded' });
    return await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ff0000';
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return {
        webrtc: typeof RTCPeerConnection === 'function',
        media: !!navigator.mediaDevices,
        wasm: typeof WebAssembly === 'object',
        folderPicker: typeof window.showDirectoryPicker === 'function',
        subtle: !!(window.crypto && window.crypto.subtle),
        red: r > 200 && g < 60 && b < 60,
      };
    });
  } finally {
    await context.close();
  }
}

async function launchTorLike(playwright, baseUrl) {
  const browser = atAPersonsPace(await playwright.firefox.launch({ headless: true, firefoxUserPrefs: TOR_BROWSER_SAFER }));
  try {
    // Now and then Firefox lets a page read back what it drew all the same, about one read in
    // a hundred here, so up to three pages are read: one blank picture shows the protection on.
    let caps = await readCaps(browser, baseUrl);
    for (let tries = 1; caps.red && tries < 3; tries++) caps = await readCaps(browser, baseUrl);
    assert.strictEqual(caps.webrtc, false, 'WebRTC is still on in the Firefox set up as Tor Browser');
    assert.strictEqual(caps.media, false, 'The camera and microphone are still offered in the Firefox set up as Tor Browser');
    assert.strictEqual(caps.wasm, false, 'WebAssembly is still on in the Firefox set up as Tor Browser');
    assert.strictEqual(caps.red, false, 'The Firefox set up as Tor Browser reads back what it draws');
    console.log('engine tor-safer: Firefox as Tor Browser at Safer: WebRTC, camera and microphone off, blank pictures, no JIT');
    return { name: 'tor-safer', browser, caps };
  } catch (err) {
    // Not handed back, so closed here: left open, it would keep the run from ending.
    await browser.close().catch(() => {});
    throw err;
  }
}

// A note sealed in one engine opens in every other: the same words, the same bytes, and any two
// people's words where its seven were split among three. And in its own from a pasted link, with
// nothing pressed but Enter.
async function sealedNotesAcross(baseUrl, engines) {
  const NOTE = 'Account 0123 4567 8901, IFSC SBIN0000001\nखाता — 🔐 and a second line';
  const pages = new Map();
  try {
    for (const engine of engines) {
      const context = await engine.browser.newContext({ viewport: { width: 1280, height: 900 } });
      pages.set(engine, { context, errors: [] });
    }
    for (const sealer of engines) {
      const page = await pages.get(sealer).context.newPage();
      watchErrors(page, pages.get(sealer).errors);
      await page.goto(`${baseUrl}/?dashboard=1`, { waitUntil: 'domcontentloaded' });
      await press(page.locator('#note-start'));
      await page.locator('#note-text').fill(NOTE);
      await press(page.locator('#note-go'));
      await page.locator('#note-made').waitFor({ state: 'visible', timeout: 20_000 });
      const link = await page.locator('#note-link').textContent();
      const words = await page.locator('#note-words').textContent();
      await press(page.locator('#note-split'));
      const shares = await page.locator('#note-shares .seal-words-value').allTextContents();
      await press(page.locator('#note-view .segmented label').nth(1));
      await page.locator('#note-paste').fill(link);
      await page.locator('#note-paste').press('Enter');
      await page.keyboard.type(words);
      await page.keyboard.press('Enter');
      await page.locator('#note-shown-box').waitFor({ state: 'visible', timeout: 20_000 })
        .catch(async () => { throw new Error(`a note pasted in ${sealer.name}: not opened (${await page.evaluate(() => `${document.activeElement.id}: ${document.getElementById('note-state').textContent}`)})`); });
      assert.strictEqual(await page.locator('#note-shown').textContent(), NOTE, `a note pasted in ${sealer.name}: it changed`);
      await page.close();
      for (const opener of engines) {
        if (opener === sealer) continue;
        const what = `a note sealed in ${sealer.name}, opened in ${opener.name}`;
        const reader = await pages.get(opener).context.newPage();
        watchErrors(reader, pages.get(opener).errors);
        await reader.goto(link, { waitUntil: 'domcontentloaded' });
        await reader.locator('#note-open-words').waitFor({ state: 'visible', timeout: 15_000 });
        assert.ok(!/note=/.test(await reader.evaluate(() => location.href)), `${what}: the note stayed in the address bar`);
        for (const [who, first, second] of [['with its seven words', words], ['by two of three people', shares[2], shares[0]]]) {
          await reader.locator('#note-open-words').fill(first);
          if (second) await reader.locator('#note-open-second').fill(second);
          assert.ok(!await reader.locator('#note-shown-box').isVisible(), `${what}: shown before it was opened ${who}`);
          await press(reader.locator('#note-open-go'));
          await reader.locator('#note-shown-box').waitFor({ state: 'visible', timeout: 20_000 })
            .catch(async () => { throw new Error(`${what} ${who}: not opened (${await reader.locator('#note-state').textContent()})`); });
          assert.strictEqual(await reader.locator('#note-shown').textContent(), NOTE, `${what} ${who}: the note changed`);
        }
        await reader.close();
      }
    }
    for (const [engine, { errors }] of pages) assert.deepStrictEqual(errors, [], `sealed notes: errors in the ${engine.name} console`);
    console.log(`PASS sealed notes: each sealed in ${engines.map((e) => e.name).join(', ')} and opened in every other, whole and by two of three people, and pasted, with Enter alone`);
  } finally {
    for (const { context } of pages.values()) await context.close().catch(() => {});
  }
}

async function main() {
  let playwright;
  try {
    // The full `playwright` package: its Firefox and WebKit drivers are the
    // ones `npx playwright install` fetches builds for.
    playwright = require('playwright');
  } catch (err) {
    throw new Error(`The "playwright" package is not installed (${err && err.message ? err.message : err}). Run npm install.`);
  }

  const app = await startAppServer();
  const baseUrl = `http://127.0.0.1:${app.port}`;
  let engines = [];
  let skipped = [];
  let torBrowser = null;

  try {
    ({ engines, skipped } = await launchEngines(playwright, { names: ENGINES, required: REQUIRED, baseUrl }));
    if (engines.length < 2) {
      throw new Error(`Need at least two usable engines, have ${engines.length} (${engines.map((e) => e.name).join(', ') || 'none'}). Run: npx playwright install firefox webkit`);
    }

    for (const engine of engines) {
      await runFrontDoor({ baseUrl, engine });
      await windowStays({ baseUrl, engine });
      await startsAfresh({ baseUrl, engine });
    }

    const torLike = engines.some((e) => e.name === 'firefox') ? await launchTorLike(playwright, baseUrl) : null;
    if (torLike) torBrowser = torLike.browser;
    await sealedNotesAcross(baseUrl, torLike ? [...engines, torLike] : engines);

    // Every ordered pair of different engines, so each one is exercised both
    // as the device that creates the room and as the one that joins it.
    // The second pairing of two engines joins by code, so each engine does both.
    let ran = 0;
    for (const [hostIndex, host] of engines.entries()) {
      for (const [joinerIndex, joiner] of engines.entries()) {
        if (host === joiner) continue;
        await runPair({ baseUrl, host, joiner, byCode: hostIndex > joinerIndex });
        ran += 1;
      }
    }
    // Through Atonashi's relay, each engine once as the host and once as the other device.
    for (const [index, host] of engines.entries()) {
      const joiner = engines[(index + 1) % engines.length];
      if (joiner === host) continue;
      await runPair({ baseUrl, host, joiner, byCode: false, hideAddress: true });
      ran += 1;
    }
    // Without WebRTC, as in Tor Browser: as the host by link, and joining by code.
    if (torLike) {
      for (const other of engines) {
        await runPair({ baseUrl, host: torLike, joiner: other, byCode: false });
        await runPair({ baseUrl, host: other, joiner: torLike, byCode: true });
        ran += 2;
      }
    }
    // Each engine in the middle of a call of three, once more as the one that brings the two others
    // together, and in one room with one that cannot turn down what it plays.
    for (const [index, host] of engines.entries()) {
      const others = [1, 2].map((step) => engines[(index + step) % engines.length]);
      await runOneRoom({ baseUrl, talker: host, player: others[0] });
      await runGroup({ baseUrl, host, direct: others[0], relayed: others[1] });
      await runCircle({ baseUrl, host, guests: others });
    }

    console.log(`PASS cross-browser gate: ${ran} pairing(s), and ${engines.length} calls of three and rooms in which everyone sends to everyone, across ${engines.map((e) => e.name).join(', ')}${skipped.length ? `; skipped ${skipped.map((s) => s.name).join(', ')}` : ''}`);
  } finally {
    for (const engine of engines) await engine.browser.close().catch(() => {});
    if (torBrowser) await torBrowser.close().catch(() => {});
    await stopProcess(app.proc);
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
