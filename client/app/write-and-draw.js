/**
 * Write and draw
 *
 * One page that this device and those it is connected to write and draw on together, beside a call
 * or without one, and point at things on: a picture, or what the other device's screen shows. A
 * device is asked first, and nothing is sent until it opens the page. board-session.js knows who
 * has it open and what they are told, board-view.js shows it. It is in the memory of the devices
 * that have it open and nowhere else: closing it wipes it, and so does the end of the session,
 * unless somebody is looking at it, who may still save it.
 */

import { peerSupportsFeature, FEATURE_BOARD } from '../capabilities.js';
import { canvasReadsBack } from '../photo-edit.js';
import { BoardSession } from '../board-session.js';
import { BoardView } from '../board-view.js';
import { localCapabilities } from './abilities.js';
import { page } from './state.js';
import { E2E_STATE } from './test-state.js';
import {
  noticeEl, screenViewEl, screenVideoEl, callViewEl, callOverEl, boardBtn, idleWarningEl,
} from './elements.js';
import { addActivity } from './activity.js';
import { awaited, lookAgain, goThere } from './into-view.js';
import { triggerBrowserDownload } from './receiving.js';
import { tellArrival } from './arrivals.js';
import { anyLinkOpen, deviceLabel, sendTargets } from './devices.js';
import { givesWay } from './live-line.js';
import { screenLinks, renderLiveCard, screenRow } from './screen.js';
import { syncCallRoom } from './call.js';
import { markUse } from './idle.js';
import { getSendGateState, getSecurityState } from '../link/ready.js';
import { sendBoard, setPageBeside, boardRoom, takeEarlyBoardFrames } from '../link/board-frames.js';

const boardViewEl = document.getElementById('board-view');
const screenPointBtn = document.getElementById('screen-point');

const boardRows = new Map(); // link -> { row, state }
export const board = new BoardSession({
  send: (l, bytes) => sendBoard(l, bytes),
  room: (l, size) => boardRoom(l, size),
  maker: () => !givesWay(),
  token: (l) => l.peerSessionToken,
  relayed: (l) => !!l.transport && !!l.transport.relay,
  asked: boardAsked,
  opened: boardOpened,
  ended: boardEnded,
  paint: (change) => {
    markUse();
    shownBoard().paint(change);
  },
  render: renderBoard,
});

const BOARD_WHY = 'To write and draw together, both devices need an up-to-date browser and Atonashi';
const BOARD_STATES = Object.freeze({
  asked: ['Asked to open it', 'Nothing is sent until they open it.'],
  in: ['Has it open', 'What is written and drawn on it shows on every device that has it open, live. Nothing of it is kept.'],
  away: ['Reconnecting…', 'The page goes on where it was once the connection is back.'],
  held: ['Waiting', 'The page goes on where it was once the passphrases match.'],
});

const BOARD_ENDED = Object.freeze({
  no: 'They chose not to open it. Nothing was sent.',
  left: 'They closed it.',
  gone: 'The connection to this device ended.',
  closed: 'You closed it. Nothing of it was kept.',
});

// The ink a device begins with, by how many have joined the one that made the room before it.
const BOARD_INKS = Object.freeze([2, 1, 3, 4]);

// Whether what is on a page can go to this device now: over a connection that is checked. The
// device that made the room holds the page together, so guests share one through it.
export function canShareBoard(l) {
  return !l.side && !!l.peerSessionToken && getSendGateState(l, { text: true }).enabled
    && peerSupportsFeature(l.peerCapabilities, FEATURE_BOARD) && peerSupportsFeature(localCapabilities(), FEATURE_BOARD);
}

// The connection is there, and the passphrase was changed on one of the two devices.
const passphrasesDiffer = (l) => ['peer-missing', 'mismatch', 'needed'].includes(getSecurityState(l).key);

// Each connection that is ready for the page, or no longer is: a page both still have goes on.
export function followBoardLinks() {
  for (const l of page.links) {
    if (canShareBoard(l)) {
      takeEarlyBoardFrames(l);
      board.linkReady(l);
    } else {
      board.linkGone(l);
    }
  }
  renderBoard();
}

// Whether this browser gives back what is drawn, as pictures need (Tor Browser does not).
let picturesRead = null;
function readsPictures() {
  picturesRead ??= canvasReadsBack();
  return picturesRead;
}

export const isPicture = (file) => file.type.startsWith('image/');

function shownBoard() {
  page.boardView ||= new BoardView(boardViewEl, board, {
    // A call, and the warning before the page forgets, stay in reach.
    apart: [callViewEl, callOverEl, idleWarningEl],
    pictures: readsPictures(),
    save: (blob) => {
      const url = URL.createObjectURL(blob);
      triggerBrowserDownload(url, 'page.png');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    },
    onShown: () => {
      renderBoard();
      syncCallRoom();
      lookAgain();
    },
  });
  return page.boardView;
}

function boardTargets() {
  return page.isInitiator ? sendTargets() : [page.link];
}

function writeAndDraw() {
  const [asking] = board.asks.keys();
  if (board.board) {
    shownBoard().show(boardBtn);
  } else if (asking) {
    answerBoard(asking, true);
  } else {
    const able = boardTargets().filter(canShareBoard);
    if (able.length) openBoard(window.matchMedia('(max-width: 760px) and (orientation: portrait)').matches, able, boardBtn);
  }
}

function openBoard(tall, asked, opener) {
  board.open(tall);
  shownBoard().chooseInk(givesWay() ? BOARD_INKS[0] : 0);
  for (const l of asked) askToBoard(l);
  shownBoard().show(opener);
  addActivity('transfer', 'Opened a page to write and draw on');
}

function askToBoard(l) {
  boardRows.set(l, { row: screenRow(l, 'out', 'Shared page'), state: '' });
  board.ask(l);
}

// Whoever is asked to a page is told first who else sees it.
function seenToo({ others }) {
  if (!others) return '';
  return others === 1 ? '1 more device sees it too. ' : `${others} more devices see it too. `;
}

// Another device asks this one to open its page; `ask` is null once it no longer does.
function boardAsked(l, ask) {
  if (!ask) {
    endBoardRow(l, 'Ended', 'The other device no longer asks. Nothing was sent.');
    return;
  }
  const it = boardRows.get(l);
  const outcome = `The other device wants to write and draw with you on one page. ${seenToo(ask)}Nothing is sent until you open it, and nothing of it is kept.`;
  // Asked again: to a page that has replaced the one before, or that more or fewer see by now.
  if (it && !it.state) {
    it.row.setOutcome(outcome);
    return;
  }
  // Asked from here before, it answers with a question of its own: to a page that others see.
  const row = it ? it.row : screenRow(l, 'in', 'A page to write and draw on');
  boardRows.set(l, { row, state: '' });
  row.setStatus('Waiting for you');
  row.setOutcome(outcome);
  row.setActions([
    { label: 'Open it', title: 'Open the page: both of you can write and draw on it', primary: true, onClick: () => { answerBoard(l, true); } },
    { label: 'No thanks', title: 'Do not open the page', onClick: () => { answerBoard(l, false); } },
  ]);
  row.setAwaited('A page to write and draw on', { answer: true });
  tellArrival('board');
}

function answerBoard(l, yes) {
  const ask = board.asks.get(l);
  if (!ask) return;
  const { row } = boardRows.get(l);
  row.setActions([]);
  row.setAwaited();
  if (!yes) endBoardRow(l, 'Declined', 'Not opened. Nothing was sent.');
  board.answer(l, yes);
  if (!yes) return;
  shownBoard().chooseInk(givesWay() ? BOARD_INKS[ask.others % BOARD_INKS.length] : 0);
  shownBoard().show(boardBtn);
}

function boardOpened(l) {
  addActivity('transfer', `${deviceLabel(l)} has the shared page open`);
}

function boardEnded(l, why) {
  endBoardRow(l, 'Ended', BOARD_ENDED[why]);
}

function endBoardRow(l, status, outcome) {
  const { row } = boardRows.get(l) || {};
  boardRows.delete(l);
  if (!row) return;
  row.setActions([]);
  row.setAwaited();
  row.setStatus(status);
  row.setOutcome(outcome);
}

function boardWho() {
  const here = board.with('in');
  const [asked, away] = [board.with('asked'), board.with('away')];
  if (here.some((l) => board.peers.get(l).coming)) return 'A picture is coming…';
  const name = deviceLabel(here[0] || away[0] || asked[0], 'the other device');
  if (here.length) return board.others > 1 ? `With ${board.others} devices` : `With ${name}`;
  if (away.length) return passphrasesDiffer(away[0]) ? 'The passphrases do not match' : `Connecting to ${name} again…`;
  if (asked.length) return asked.length > 1 ? `Waiting for ${asked.length} devices to open it` : `Waiting for ${name} to open it`;
  return 'Nobody else has this page open';
}

// Over the page: a device that asks to share one, or else whatever arrived under it.
function boardQuestion() {
  const [[l, ask] = []] = board.asks;
  if (l) {
    // The device comes onto this page, or this one goes along to the other's (BoardSession.answer).
    const stays = !board.met || (!givesWay() && board.others > 0);
    const name = deviceLabel(l);
    return {
      text: (stays ? `${name} wants to write and draw with you. ${seenToo(ask)}` : `${name} asks you to a new page. ${seenToo(ask)}Opening it closes this one.`).trim(),
      yes: 'Open it',
      no: 'No thanks',
      onYes: () => answerBoard(l, true),
      onNo: () => answerBoard(l, false),
    };
  }
  // A notice waits until the page is hidden: what concerns the page stands in its own line.
  const there = [...awaited].filter(([one, it]) => !it.later && one !== noticeEl);
  const [el, it] = there.find(([, one]) => one.answer) || there[0] || [];
  if (!el) return null;
  return {
    text: it.words,
    yes: 'Go there',
    no: 'Later',
    onYes: () => {
      shownBoard().hide();
      goThere(el);
    },
    onNo: () => {
      it.later = true;
      renderBoard();
    },
  };
}

export function renderBoard() {
  for (const l of page.links) setPageBeside(l, board.peers.get(l)?.state === 'in');
  for (const [l, peer] of board.peers) {
    const state = peer.state === 'away' && passphrasesDiffer(l) ? 'held' : peer.state;
    const it = boardRows.get(l);
    if (!it || it.state === state) continue;
    it.state = state;
    const [status, outcome] = BOARD_STATES[state];
    it.row.setStatus(status);
    it.row.setOutcome(outcome, { ok: state === 'in' });
  }
  const able = page.links.filter((l) => canShareBoard(l) && !board.asks.has(l));
  if (boardBtn) {
    const ready = !!board.board || board.asks.size > 0 || boardTargets().some((l) => able.includes(l));
    boardBtn.hidden = !board.board && !anyLinkOpen();
    boardBtn.disabled = !ready;
    boardBtn.textContent = board.board ? 'Back to the page' : 'Write and draw';
    boardBtn.title = ready ? 'One page for all of you, live: nothing is sent until they open it' : boardWhyNot();
    renderLiveCard();
  }
  renderScreenPoint();
  if (!page.boardView) return;
  const left = able.find((l) => !board.peers.has(l));
  page.boardView.render({
    who: boardWho(),
    question: boardQuestion(),
    bring: left ? { text: `Bring in ${deviceLabel(left, 'the other device')}`, onClick: () => askToBoard(left) } : null,
  });
}

function boardWhyNot() {
  const open = boardTargets().filter((l) => l.transportOpen && l.peerCapabilities);
  const cannot = open.length && open.every((l) => ![l.peerCapabilities, localCapabilities()].every((caps) => peerSupportsFeature(caps, FEATURE_BOARD)));
  return cannot ? BOARD_WHY : 'Once the two devices are connected and checked';
}

// What a screen shows just now is taken onto the page, to be pointed at and drawn on there: only
// when nobody but the device whose screen it is sees the page.
export function renderScreenPoint() {
  if (!screenPointBtn) return;
  const l = page.screenViewLink;
  screenPointBtn.hidden = !l || !canShareBoard(l) || !readsPictures();
  screenPointBtn.disabled = !screenViewEl.classList.contains('has-picture')
    || board.others > 1 || board.with('in').some((other) => other !== l) || board.with('asked').some((other) => other !== l);
}

function pointAtScreen() {
  const l = page.screenViewLink;
  const st = screenLinks.get(l);
  if (!st || !st.picture) return;
  const picture = st.picture.receiver.canvas || screenVideoEl;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (!board.board) openBoard((picture.videoHeight || picture.height) > (picture.videoWidth || picture.width), [l], screenPointBtn);
  else if (!board.peers.has(l)) askToBoard(l);
  shownBoard().show(screenPointBtn);
  shownBoard().addPicture(picture, { anew: true });
  shownBoard().choose('point');
}

export function startWriteAndDraw() {
  if (boardBtn) boardBtn.onclick = writeAndDraw;
  if (screenPointBtn) screenPointBtn.onclick = pointAtScreen;
  // Tests compare the page of one device with another's.
  if (E2E_STATE) {
    E2E_STATE.board = () => {
      const page = board.board;
      return page && {
        id: page.id,
        items: [...page.items.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).map(({ id, i, n, p, x, y, s }) => ({ id, i, n, p, x, y, s })),
        picture: page.picture && [page.picture.at, page.picture.id, page.picture.bytes ? page.picture.bytes.length : 0],
        others: board.others,
        visible: shownBoard().visible,
      };
    };
  }
}
