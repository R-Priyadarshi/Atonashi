/**
 * The line is full
 *
 * `AtonashiTransport.send()` waits while the browser's buffer is above its mark, goes on once it has
 * drained, ends with an error when the connection is taken down, and waits sooner while a call or a
 * screen shares the line. One thing goes out after another.
 */

import { AtonashiTransport } from '../transport.js';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function runTransportBackpressureTest() {
  console.log('--- STARTING TRANSPORT BACKPRESSURE TEST ---');

  const transport = new AtonashiTransport(null, []);

  const sent = [];

  // Fake RTCDataChannel surface used by transport.js.
  transport.channel = {
    readyState: 'open',
    bufferedAmount: 1024 * 1024 * 1024, // force "buffer full"
    bufferedAmountLowThreshold: 0,
    binaryType: 'arraybuffer',
    onopen: null,
    onclose: null,
    onerror: null,
    onmessage: null,
    onbufferedamountlow: null,
    close: () => {
      transport.channel.readyState = 'closed';
    },
    send: (frame) => {
      sent.push(frame);
    },
  };

  // Bind the channel callbacks (including onbufferedamountlow -> resume).
  transport._bindChannel();

  const frame = new Uint8Array([1, 2, 3]);
  const p = transport.send(frame);

  // It waits, and has sent nothing.
  await sleep(50);
  if (sent.length !== 0) {
    throw new Error(`FAIL: expected 0 sends while backpressured, got ${sent.length}`);
  }

  // The buffer drains, and the browser says so.
  transport.channel.bufferedAmount = 0;
  if (typeof transport.channel.onbufferedamountlow === 'function') {
    transport.channel.onbufferedamountlow();
  } else {
    throw new Error('FAIL: onbufferedamountlow not bound');
  }

  await p;

  if (sent.length !== 1) {
    throw new Error(`FAIL: expected 1 send after resume, got ${sent.length}`);
  }

  // Half a megabyte waiting is little, and too much beside a call.
  transport.channel.bufferedAmount = 512 * 1024;
  await transport.send(frame);
  if (sent.length !== 2) throw new Error('FAIL: a send waited with little ahead of it');
  transport.channel.live = true;
  const beside = transport.send(frame);
  await sleep(20);
  if (sent.length !== 2) throw new Error('FAIL: a file went on beside a call with 512 KB waiting');
  transport.channel.bufferedAmount = 0;
  transport.channel.onbufferedamountlow();
  await beside;
  transport.channel.live = false;

  // Taking the connection down ends a send that waits.
  transport.channel.bufferedAmount = 1024 * 1024 * 1024;
  const p2 = transport.send(new Uint8Array([9]));
  await sleep(20);
  transport.destroy();

  let ok = false;
  try {
    await p2;
  } catch {
    ok = true;
  }

  if (!ok) {
    throw new Error('FAIL: expected send to reject after destroy() while waiting');
  }

  console.log('--- TRANSPORT BACKPRESSURE TEST PASSED ---');
}

if (typeof window !== 'undefined') {
  runTransportBackpressureTest().catch(console.error);
}

