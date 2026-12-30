/**
 * ATONASHI — Print it, but keep nothing (Stage 53, client/print-only.js)
 *
 * COVERS (what is laid out and printed is tried in the browsers themselves, e2e/):
 * 1. Which browsers say that they print any PDF from a hidden frame: Chrome, Edge and Firefox on a
 *    computer. Not a phone, not Safari, and not one whose own reader is turned off.
 * 2. One that cannot print at all says neither.
 */

function assert(condition, message) {
  if (!condition) throw new Error(`FAIL: ${message}`);
}

const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36';
const BROWSERS = [
  ['Chrome', WINDOWS, true, [true, true]],
  ['Edge', `${WINDOWS} Edg/149.0.0.0`, true, [true, true]],
  ['Firefox', 'Mozilla/5.0 (X11; Linux x86_64; rv:153.0) Gecko/20100101 Firefox/153.0', true, [true, true]],
  ['Chrome with its reader turned off', WINDOWS, false, [true, false]],
  ['Safari on a Mac', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15', true, [true, false]],
  ['Chrome on Android', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Mobile Safari/537.36', true, [true, false]],
  ['Chrome on a tablet', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36', true, [true, false]],
  ['Firefox on Android', 'Mozilla/5.0 (Android 15; Mobile; rv:153.0) Gecko/153.0 Firefox/153.0', true, [true, false]],
  ['an iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1', true, [true, false]],
  ['one that cannot print', WINDOWS, true, [false, false], undefined],
];

export async function runPrintOnlyTest() {
  const kept = ['navigator', 'print'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  try {
    for (const [name, userAgent, pdfViewerEnabled, says, ...print] of BROWSERS) {
      for (const [what, value] of [['navigator', { userAgent, pdfViewerEnabled }], ['print', print.length ? print[0] : () => {}]]) {
        Object.defineProperty(globalThis, what, { value, configurable: true });
      }
      const { PRINTS, PRINTS_ANY_PDF } = await import(`../print-only.js?as=${encodeURIComponent(name)}`);
      assert(PRINTS === says[0] && PRINTS_ANY_PDF === says[1], `${name}: ${PRINTS}, ${PRINTS_ANY_PDF}`);
    }
  } finally {
    for (const [name, was] of kept) {
      delete globalThis[name];
      if (was) Object.defineProperty(globalThis, name, was);
    }
  }
  console.log('PASS: printing without keeping (which browsers print what)');
}
