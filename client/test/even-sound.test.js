/**
 * ATONASHI — What two devices tell each other about a connection (Stages 49 and 52)
 *
 * GOAL:
 * - it asks for packets of sound of one size, and leaves out the loudness that browsers write
 *   beside each, however they order the lines, so that nobody on the way learns what is said;
 * - it says how much a picture may begin with, for each way to pack one and for nothing else;
 * - nothing else in a description changes, and one without sound and pictures not at all;
 * - a packet filled up for Firefox (client/even-sound.js) has the size asked for, and holds the
 *   sound it had, read by the rules of RFC 6716.
 */

import { agreed, evenSound, inStereo, quickPicture } from '../transport.js';

globalThis.self ??= { postMessage() {} };
const { filled } = await import('../even-sound.js');

function eq(actual, expected, message) {
  if (actual !== expected) throw new Error(`FAIL: ${message}: expected ${expected}, got ${actual}`);
}

const lines = (...all) => all.map((line) => `${line}\r\n`).join('');

const HEAD = lines('v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0');
const DATA = lines('m=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'a=mid:0', 'a=sctp-port:5000');
const PICTURE = lines('m=video 9 UDP/TLS/RTP/SAVPF 96', 'a=mid:2', 'a=extmap:3 urn:ietf:params:rtp-hdrext:sdes:mid', 'a=rtpmap:96 VP8/90000', 'a=fmtp:96 max-fs=12288');

// The order Chrome and Safari write in, and Firefox's.
const chrome = (way, loudness, said) => lines(
  'm=audio 9 UDP/TLS/RTP/SAVPF 111 63 9',
  'a=mid:1',
  ...(loudness ? ['a=extmap:1 urn:ietf:params:rtp-hdrext:ssrc-audio-level'] : []),
  'a=extmap:2 http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time',
  `a=${way}`,
  'a=rtpmap:111 opus/48000/2',
  'a=rtcp-fb:111 transport-cc',
  `a=fmtp:111 ${said}`,
  'a=rtpmap:63 red/48000/2',
  'a=fmtp:63 111/111',
  'a=rtpmap:9 G722/8000',
);
const firefox = (way, loudness, said) => lines(
  'm=audio 9 UDP/TLS/RTP/SAVPF 109 9',
  `a=${way}`,
  ...(loudness ? ['a=extmap:1 urn:ietf:params:rtp-hdrext:ssrc-audio-level', 'a=extmap:2/recvonly urn:ietf:params:rtp-hdrext:csrc-audio-level'] : []),
  'a=extmap:3 urn:ietf:params:rtp-hdrext:sdes:mid',
  `a=fmtp:109 ${said}`,
  'a=mid:1',
  'a=rtpmap:109 opus/48000/2',
  'a=rtpmap:9 G722/8000/1',
);

function testDescriptions() {
  for (const [part, usual] of [[chrome, 'minptime=10;useinbandfec=1'], [firefox, 'maxplaybackrate=48000;stereo=1;useinbandfec=1']]) {
    const even = HEAD + DATA + part('sendrecv', false, `${usual};cbr=1`) + PICTURE;
    eq(evenSound(HEAD + DATA + part('sendrecv', true, usual) + PICTURE), even, 'one size, and no loudness');
    eq(evenSound(even), even, 'the same once more');
    eq(evenSound(HEAD + part('sendrecv', true, `cbr=0;${usual}`)), HEAD + part('sendrecv', false, `${usual};cbr=1`), 'whatever it said before');

    // Two channels for what is only received (a screen's sound), never for a call.
    const bare = usual.replace('stereo=1;', '');
    eq(inStereo(HEAD + part('recvonly', true, bare) + part('sendrecv', true, bare)), HEAD + part('recvonly', true, `${bare};stereo=1`) + part('sendrecv', true, bare), 'two channels where only received');
  }
  const silent = HEAD + DATA + PICTURE;
  eq(evenSound(silent), silent, 'a description without sound');
  eq(inStereo(silent), silent, 'nor is it in two channels');
}

function testPictures() {
  const quick = 'x-google-start-bitrate=800';
  // As Chrome writes it, with some ways described and some not, and as Firefox does, the other way round.
  const chromes = (now) => lines(
    'm=video 9 UDP/TLS/RTP/SAVPF 96 97 102 116',
    'a=mid:2',
    'a=rtpmap:96 VP8/90000',
    ...(now ? [`a=fmtp:96 ${quick}`] : []),
    'a=rtcp-fb:96 nack',
    'a=rtpmap:97 rtx/90000',
    'a=fmtp:97 apt=96',
    'a=rtpmap:102 H264/90000',
    `a=fmtp:102 packetization-mode=1;profile-level-id=42001f${now ? `;${quick}` : ''}`,
    'a=rtpmap:116 red/90000',
  );
  const firefoxes = (now) => lines(
    'm=video 9 UDP/TLS/RTP/SAVPF 120 124',
    `a=fmtp:120 max-fs=12288;max-fr=60${now ? `;${quick}` : ''}`,
    'a=fmtp:124 apt=120',
    'a=mid:2',
    'a=rtpmap:120 VP8/90000',
    'a=rtpmap:124 rtx/90000',
  );
  const sound = chrome('sendrecv', false, 'minptime=10;useinbandfec=1;cbr=1');
  for (const picture of [chromes, firefoxes]) {
    const whole = HEAD + DATA + sound + picture(true);
    eq(quickPicture(HEAD + DATA + sound + picture(false)), whole, 'how much a picture may begin with');
    eq(quickPicture(whole), whole, 'the same once more');
    eq(agreed(HEAD + DATA + chrome('sendrecv', true, 'minptime=10;useinbandfec=1') + picture(false)), whole, 'both, as it goes to the other device');
  }
  eq(quickPicture(HEAD + DATA + sound), HEAD + DATA + sound, 'a description without a picture');
}

// What a packet holds, room aside (RFC 6716, 3.2): what it is, how many frames, and their bytes.
function held(packet) {
  const kind = packet[0] & 3;
  let head = 1;
  let frames = [0x01, 0x02, 0x82][kind];
  let room = 0;
  if (kind === 3) {
    frames = packet[1];
    head = 2;
    for (let more = frames & 0x40; more;) {
      const byte = packet[head];
      head += 1;
      room += byte === 255 ? 254 : byte;
      more = byte === 255;
    }
  }
  return [packet[0] >> 2, frames & 0xbf, packet.subarray(head, packet.length - room).join()].join('/');
}

function testFilled() {
  for (const kind of [0, 1, 2, 3]) {
    for (const length of [kind === 3 ? 2 : 1, 3, 81, 158, 300]) {
      const packet = Uint8Array.from({ length }, (_, i) => (i * 37 + 11) & 0xff);
      packet[0] = 0xf8 | kind;
      if (kind === 3) packet[1] = 0x82;
      // From no room at all to more than two bytes can say.
      for (const more of [2, 3, 4, 77, 255, 256, 257, 258, 510, 511, 512, 513, 800]) {
        const full = filled(packet, length + more);
        eq(full.length, length + more, `the size of a packet of kind ${kind} with ${length} bytes`);
        eq(held(full), held(packet), `what a packet of kind ${kind} with ${length} bytes holds at ${length + more}`);
      }
    }
  }
}

export async function runEvenSoundTest() {
  testDescriptions();
  testPictures();
  testFilled();
  console.log('PASS: sound goes in packets of one size, with its loudness left out, and a picture begins whole');
}
