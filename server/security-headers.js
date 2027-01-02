/**
 * The headers every response carries
 *
 * The app server sends them (server/serve.js), and the Cloudflare copy does: its `_headers` file is
 * written from this one (scripts/build-cloudflare.cjs). Strict, as far as WebRTC allows, and none
 * that tells what the server is.
 */

// Narrow, and still allows ws/wss signaling and module scripts.
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  // A video or a voice note made in the page (client/capture.js), played back from memory.
  "media-src 'self' blob:",
  // A PDF sent to be printed and not kept, in the browser's own reader (client/print-only.js).
  "frame-src blob:",
  "connect-src 'self' ws: wss:",
].join('; ');

// Nothing is cached, on the device or on the way: every visit gets the files as published.
const SECURITY_HEADERS = Object.freeze({
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  // Whoever carries the page may ask a browser to report every connection to this site that
  // fails, to an address of their own, and to remember that: Cloudflare asks it for a week. An
  // answer that carries these two itself is left as it is, and nought days take back what a
  // browser was asked before.
  'Report-To': '{"max_age":0}',
  NEL: '{"max_age":0}',
});

// Sent only over HTTPS on a real host name (serve.js wantsStrictTransport).
const STRICT_TRANSPORT_SECURITY = 'max-age=31536000';

module.exports = {
  SECURITY_HEADERS,
  STRICT_TRANSPORT_SECURITY,
};
