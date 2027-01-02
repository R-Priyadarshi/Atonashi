/**
 * Nothing is left of a transfer that is over
 *
 * After a thousand transfers none of their sessions can be reached any more, as WeakRefs tell. What
 * leaks inside a browser shows in a heap snapshot only.
 */

import { AtonashiReceiver } from '../receiver.js';
import { SessionManager } from '../session/SessionManager.js';

class MockTransport {
  constructor() { this.onChunk = null; }
  receive(data) { if (this.onChunk) this.onChunk(data); }
}

async function runMemoryTest() {
  console.log('--- STARTING MEMORY SAFETY TEST ---');

  const transport = new MockTransport();
  const receiver = new AtonashiReceiver(transport);
  const sessionManager = new SessionManager();

  receiver.onSessionEvent = (event) => sessionManager.handleEvent(event);
  receiver.start();

  const ITERATIONS = 1000;
  console.log(`[Test] Running ${ITERATIONS} sequential transfers...`);

  // The sessions are made in a scope of their own: V8 may keep what a frame has touched alive for
  // as long as that frame runs.
  const refs = (() => {
    const refs = []; // Array of WeakRefs to sessions

    for (let i = 0; i < ITERATIONS; i++) {
      const id = new Uint8Array(8);
      crypto.getRandomValues(id);
      id[0] &= 0x7f; // Regular transfer domain only.

      // Held weakly, and by nothing else.
      sessionManager.onSession = (s) => {
        if (typeof WeakRef !== 'undefined') {
          refs.push(new WeakRef(s));
        }
      };

      // START -> CHUNK -> END
      transport.receive(new Uint8Array([0x01, ...id]));
      transport.receive(new Uint8Array([0x02, ...id, 0, 0, 0, 0, 0xAA])); // 1-byte payload
      transport.receive(new Uint8Array([0x03, ...id, 0, 0, 0, 1])); // END total=1

      if (sessionManager.getSessionCount() !== 0) {
        throw new Error(`FAIL: Session leaked in Map at iteration ${i}`);
      }
    }

    return refs;
  })();

  // The last callback lets go of what it had, too.
  sessionManager.onSession = null;

  console.log(`[Test] Completed ${ITERATIONS} transfers. Map size is 0.`);

  if (typeof WeakRef !== 'undefined') {
    console.log('[Test] WeakRef support detected. Checking for collection...');

    const canForceGc = typeof globalThis.gc === 'function';
    if (!canForceGc) {
      console.log('[Manual Step] Run this test with Node flag: --expose-gc');
      console.log('[Manual Step] Or verify in Chrome DevTools -> Memory -> Heap Snapshot (TransferSession count returns to 0).');
    } else {
      const deadlineMs = 5000;
      const deadline = Date.now() + deadlineMs;

      // Not right after the WeakRefs were looked at: what deref() gave stays alive until the next
      // turn of the event loop.
      const gcCyclesPerRound = 20;

      let alive = refs.filter(r => r.deref() !== undefined).length;
      while (alive !== 0 && Date.now() < deadline) {
        for (let i = 0; i < gcCyclesPerRound; i++) {
          globalThis.gc();
          await new Promise((r) => setTimeout(r, 0));
        }

        alive = refs.filter(r => r.deref() !== undefined).length;
        await new Promise((r) => setTimeout(r, 0));
      }

      if (alive !== 0) {
        throw new Error(`FAIL: ${alive} / ${ITERATIONS} sessions still reachable after forced GC`);
      }
      console.log('--- MEMORY SAFETY TEST PASSED (GC) ---');
    }
  }

  console.log('--- MEMORY SAFETY TEST FINISHED ---');
}

export { runMemoryTest };
if (typeof window !== 'undefined') {
  runMemoryTest().catch(console.error);
}
