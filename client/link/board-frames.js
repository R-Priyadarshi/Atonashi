/**
 * What the shared page sends over a connection, sealed (board-session.js).
 */

import { deriveBoardKey, sealBoardMessage, openBoardMessage } from '../crypto.js';
import { relayPace } from '../app/live-line.js';
import { board, canShareBoard } from '../app/write-and-draw.js';
import {
  BOARD_FRAME, BOARD_EARLY_MOST, encodeMetaFrame, makeHandshakeTransferId,
} from './frames.js';
import { directionKey } from './keys.js';

export function sendBoard(link, bytes) {
  const greeting = link.localLinkNonce;
  const number = link.boardSent;
  link.boardSent += 1;
  const sealed = directionKey(link, deriveBoardKey, 'out').then((key) => sealBoardMessage(key, number, bytes));
  link.boardOutbox = Promise.all([sealed, link.boardOutbox]).then(([payload]) => {
    if (link.localLinkNonce === greeting && link.transport) link.transport.sendAtOnce(encodeMetaFrame(makeHandshakeTransferId(), BOARD_FRAME, payload));
  }).catch(() => {});
}

// What is drawn does not wait behind files. Through the relay they keep to what the road carries
// while a page is open (client/flow.js), and what came in is confirmed at once: the other device
// may be waiting for that already.
export function setPageBeside(link, open) {
  if (link.pageBeside === open) return;
  link.pageBeside = open;
  if (link.transport) link.flow.through(link.transport.relay, open);
  for (const confirm of link.confirming) confirm();
}

// Beside a call through the relay a picture keeps to the pace that files do.
export async function boardRoom(link, size) {
  const wait = link.transport && relayPace(link.transport)?.delay(size);
  if (wait) await new Promise((resolve) => { setTimeout(resolve, wait); });
}

export function takeBoardFrame(link, payload) {
  // The other device had checked the connection first: this waits until it is checked here.
  if (!canShareBoard(link)) {
    if (link.boardEarly.length < BOARD_EARLY_MOST) link.boardEarly.push(payload);
    return;
  }
  const greeting = link.peerLinkNonce;
  link.boardInbox = link.boardInbox.then(async () => {
    if (link.peerLinkNonce !== greeting) return;
    const { number, bytes } = await openBoardMessage(await directionKey(link, deriveBoardKey, 'in'), payload);
    if (link.peerLinkNonce !== greeting || number < link.boardTaken) return;
    link.boardTaken = number + 1;
    board.take(link, bytes);
  }).catch(() => {});
}

export function takeEarlyBoardFrames(link) {
  for (const payload of link.boardEarly.splice(0)) takeBoardFrame(link, payload);
}
