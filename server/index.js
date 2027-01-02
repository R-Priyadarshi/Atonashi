/**
 * The rooms on their own, without the page (server/serve.js has both)
 *
 * Everything is in memory and gone with the process. It writes nothing and says nothing, not even
 * that it has started.
 */

const { createSignalingServer } = require('./signaling');

const rawPort = Number(process.env.PORT || 8080);
const port = Number.isFinite(rawPort) ? rawPort : 8080;
const host = (typeof process.env.HOST === 'string' && process.env.HOST.trim())
  ? process.env.HOST.trim()
  : '0.0.0.0';

const server = createSignalingServer({ port, host });

// A port that is taken, and the like.
server.wss.on('error', () => {
  process.exit(1);
});

const shutdown = async () => {
  try { await server.close(); } catch {}
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
