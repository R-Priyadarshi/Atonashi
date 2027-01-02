/**
 * The first message
 *
 * The device that was called says nothing before it has heard the other one: Chrome can say that its
 * channel is open too early, and loses what is sent then. Without a word from there it goes on after a
 * second. The device that calls speaks at once. A channel that is closed again before its first word was
 * open all the same, for the device that was called.
 */

import { AtonashiTransport } from '../transport.js';

class FakePeerConnection {
  createDataChannel() { return { readyState: 'open', close() {} }; }
  async createOffer() { return { type: 'offer', sdp: 'offer' }; }
  async createAnswer() { return { type: 'answer', sdp: 'answer' }; }
  async setLocalDescription() {}
  async setRemoteDescription() {}
  close() {}
}

// A connection whose browser says that its channel is open, and everything the app hears of it.
async function opened({ called, open = true }) {
  const transport = new AtonashiTransport(null, []);
  const heard = [];
  for (const type of ['open', 'close', 'error']) transport.addEventListener(type, () => heard.push(type));
  transport.addEventListener('chunk', (frame) => heard.push(frame[0]));
  if (called) {
    await transport.handleOffer({ type: 'offer', sdp: 'offer' });
    transport.pc.ondatachannel({ channel: { readyState: 'open', close() {} } });
  } else {
    await transport.createOffer();
  }
  const { channel } = transport;
  if (open) channel.onopen();
  return { transport, heard, arrives: (byte) => channel.onmessage({ data: Uint8Array.of(byte).buffer }) };
}

function eq(actual, expected, message) {
  if (actual.join() !== expected.join()) throw new Error(`FAIL: ${message}: ${actual.join() || 'nothing'}, wanted ${expected.join() || 'nothing'}`);
}

export async function runTransportFirstMessageTest() {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'RTCPeerConnection');
  globalThis.RTCPeerConnection = FakePeerConnection;
  try {
    const calls = await opened({ called: false });
    eq(calls.heard, ['open'], 'the device that calls waits for nothing');

    const answers = await opened({ called: true });
    const silent = await opened({ called: true });
    const moved = await opened({ called: true });
    eq(answers.heard, [], 'the browser’s word alone is not enough');
    answers.arrives(7);
    answers.arrives(8);
    eq(answers.heard, ['open', 7, 8], 'open at the first message, which is not lost');
    // To the relay, before anything came.
    moved.transport.awaitRelay();

    // The other device starts over before it said a word. Chrome and Safari say so with an error, Firefox
    // with a close.
    const closed = await opened({ called: true });
    const failed = await opened({ called: true });
    const never = await opened({ called: false, open: false });
    closed.transport.channel.onclose();
    failed.transport.channel.onerror();
    never.transport.channel.onclose();
    eq(closed.heard, ['open', 'close'], 'open all the same, and then closed');
    eq(failed.heard, ['open', 'error'], 'open all the same, and then broken');
    eq(never.heard, ['close'], 'what the calling device never saw open was not open');

    await new Promise((resolve) => { setTimeout(resolve, 1_100); });
    eq(answers.heard, ['open', 7, 8], 'open once');
    eq(closed.heard, ['open', 'close'], 'nothing more after its end');
    eq(silent.heard, ['open'], 'open after a second without a word');
    eq(moved.heard, [], 'a channel given up is not open later');
    for (const { transport } of [calls, answers, silent, moved]) transport.destroy();
  } finally {
    if (had) Object.defineProperty(globalThis, 'RTCPeerConnection', had);
    else delete globalThis.RTCPeerConnection;
  }
  console.log('PASS: transport (the device that was called speaks once it has heard the other one)');
}
