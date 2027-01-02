/**
 * Encryption with a passphrase
 *
 * A stream is sealed piece by piece, goes through the transport, the receiver and its session, and
 * is opened piece by piece by whoever reads it. What comes out is what went in.
 */

import { AtonashiTransport } from '../transport.js';
import { AtonashiSender } from '../sender.js';
import { AtonashiReceiver } from '../receiver.js';
import { SessionManager } from '../session/SessionManager.js';
import { decryptChunk } from '../crypto.js';
import { linkKeys } from './link-keys.js';

function createPatternStream(totalBytes, chunkBytes = 8192) {
  let offset = 0;

  return new ReadableStream({
    pull(controller) {
      if (offset >= totalBytes) {
        controller.close();
        return;
      }

      const size = Math.min(chunkBytes, totalBytes - offset);
      const u8 = new Uint8Array(size);
      for (let i = 0; i < size; i++) {
        u8[i] = (offset + i) & 0xff;
      }

      offset += size;
      controller.enqueue(u8);
    },
  });
}

async function drainDecryptAndVerify(session, keys, totalBytes) {
  const stream = session.getStream();
  if (!stream) throw new Error('Missing session stream');

  const key = await keys.inbound(session.transferId);
  const reader = stream.getReader();

  let chunkIndex = 0;
  let offset = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      const ct = value instanceof Uint8Array ? value : new Uint8Array(value);
      const pt = await decryptChunk(key, session.transferId, chunkIndex, ct);
      chunkIndex++;

      for (let i = 0; i < pt.length; i++) {
        const expected = offset & 0xff;
        if (pt[i] !== expected) {
          throw new Error(`FAIL: plaintext mismatch at offset ${offset} (got ${pt[i]}, expected ${expected})`);
        }
        offset++;
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (offset !== totalBytes) {
    throw new Error(`FAIL: plaintext length mismatch (got ${offset}, expected ${totalBytes})`);
  }
}

export async function runPassphraseEncryptionTest() {
  console.log('--- STARTING ENCRYPTION TEST (PASSPHRASE) ---');

  const link = await linkKeys('correct horse battery staple');
  const totalBytes = 256 * 1024 + 123;

  const transportA = new AtonashiTransport();
  const transportB = new AtonashiTransport();

  transportA.onSend = (data) => transportB._handleIncoming(data);
  transportB.onSend = (data) => transportA._handleIncoming(data);

  await transportA.open();
  await transportB.open();

  const receiver = new AtonashiReceiver(transportB);
  const sessionManager = new SessionManager();

  receiver.onSessionEvent = (event) => sessionManager.handleEvent(event);
  receiver.start();

  const drains = [];
  sessionManager.onSession = (session) => {
    drains.push(drainDecryptAndVerify(session, link.b, totalBytes));
  };

  const sender = new AtonashiSender(transportA, { deriveKey: link.a.outbound });
  const stream = createPatternStream(totalBytes);

  await sender.start(stream);
  await Promise.all(drains);

  if (sessionManager.getSessionCount() !== 0) {
    throw new Error(`FAIL: SessionManager not empty (${sessionManager.getSessionCount()})`);
  }

  receiver.destroy();
  sessionManager.destroy();
  transportA.destroy();
  transportB.destroy();

  console.log('--- ENCRYPTION TEST (PASSPHRASE) PASSED ---');
}

