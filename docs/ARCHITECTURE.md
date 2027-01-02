# Architecture

Atonashi is a web page and a small server. The page is plain JavaScript modules: what is in `client/` is what a browser gets, file by file, so anyone can compare the two. The server introduces two pages to each other and then steps aside.

## How two devices connect

```mermaid
sequenceDiagram
    participant A as Device A
    participant S as Server
    participant B as Device B
    A->>S: create a room
    S-->>A: room number, join key
    Note over A,B: the invite reaches B some other way:<br/>link, QR code, or a code read out
    B->>S: join, with the key or the room number
    S-->>A: somebody has joined
    A->>S: how I can be reached
    S->>B: passed on, and B's answer back
    A->>B: WebRTC connection opens
    A->>B: a fresh nonce each, then ML-KEM-768 and X25519
    A->>B: check of the code, the link's secret, the passphrase
    Note over A,B: only now can anything be sent
```

Where no direct connection opens within eight seconds, A asks the server for a relay session and both devices connect to `/relay` instead. Everything after that is the same, sealed by the page itself in place of WebRTC.

In a room of several, each guest has a connection of its own to the device that made the room. In the code a connection is a plain object, made by `createPeerLink()` in `link/state.js`, and everything done with it is a function that is handed it.

## How a file travels

1. The list under **Send** cleans the file (`hidden-details.js`) and offers the batch (`link/offering.js`). The other side accepts.
2. `link/outbound.js` sends it: `sender.js` reads the file as a stream, seals each chunk (`crypto.js`) and hands it to `transport.js` as a frame: START, a description, chunks, END.
3. `transport.js` shares the line between transfers, and `flow.js` decides how much may be on its way at once: enough to fill a long line, never so much that packets are lost.
4. On the other side `link/inbound.js` takes it in: `receiver.js` takes the frames apart, `session/` puts each chunk in its place, and it is opened and written: to a folder, to a download held in memory (`download-sink.js`), or nowhere.
5. As chunks come in, the receiver confirms them. That moves the window, feeds the progress bar and is where a transfer starts again after a break (`resume.js`).
6. Both devices show the SHA-256 (`sha256.js`), and a sealed receipt turns the row to *Delivered*.

Messages, things to be seen once and things to be printed take the same way, marked as what they are. Calls and screens are WebRTC media on the same connection, or go through `live-relay.js`.

## Where things are

Everything below is in `client/` unless it says otherwise.

| Part | Files |
|---|---|
| **The page** | `index.html`, `app.css` · `app.js` starts it · `app/` what it shows and what its buttons do, a file for each part · `fetched-later.js` what follows once the page has started · `helper.js` heavy work beside the page |
| **One connection** | `link/` from its first step to its last receipt: `connecting.js`, `recovery.js` · `keys.js`, `code-check.js`, `passphrase-proof.js` · `offering.js`, `outbound*.js`, `inbound*.js`, `receipts.js`, `resuming.js` |
| **What carries it** | `transport.js` WebRTC or the relay, one channel either way · `relay.js` the relay's channel · `capabilities.js` what each side can do · `route.js` direct or not · `nearby.js` · `circle.js` guests among each other · `offline-code.js` by QR code, without a server |
| **Keys** | `crypto.js` · `pq-link.js`, `mlkem.js`, `sha3.js` quantum-safe · `cpace.js`, `join-code.js` codes and links · `spoken-code.js` four words · `invite-package.js`, `invite-qr.js` |
| **Sending and receiving** | `sender.js`, `receiver.js`, `session/`, `flow.js`, `pace.js`, `resume.js`, `offer.js`, `tally.js` progress, `download-sink.js`, `zip.js`, `sha256.js`, `fingerprint-worker.js`, `wake-lock.js` |
| **Before a file goes** | `hidden-details.js` and its `media-`, `pdf-` and `office-details.js` · `file-check.js` · `photo-edit.js` · `capture.js` camera and voice · `scan*.js` a paper into a PDF |
| **Live** | `group-call.js`, `live-relay.js`, `live-ear.js`, `live-clock.js`, `microphone.js`, `howl.js`, `even-sound.js`, `disguise*.js`, `fourier.js`, `subtitles.js`, `small-window.js`, `hold-button.js`, `room-watch.js` |
| **The shared page** | `board.js` what is on it · `board-session.js` who has it open · `board-view.js` on the screen |
| **For later, or without a network** | `sealed.js`, `sealed-note.js`, `split-words.js`, `words-box.js` and their sheets · `light*.js` · `print-only.js` |
| **How it looks and speaks** | `marks.js`, `thread.js`, `button-answer.js`, `alerts.js`, `preloader*.js` · `i18n.js` and `lang/hi.js` |
| **Written by others** | `vendor/` draws and reads QR codes · `fonts/` |
| **Landing page** | `landing/` the source, in React · `landing-react/` what is built from it |
| **Server** | `server/serve.js` page and rooms at one address · `signaling-core.js` the rooms' rules, `signaling.js` the same on Node, `index.js` rooms without the page · `rooms.js`, `nearby.js`, `relay-desk.js`, `relay.js` · `static.js`, `security-headers.js`, `runtime-config.js` |
| **Public site** | `cloudflare/pages/` the files · `cloudflare/worker/` rooms and relay |
| **Checks** | `client/test/`, `server/test/`, `cloudflare/test/`, `e2e/`, `scripts/` ([TESTING.md](TESTING.md)) |

Near its top, each file says what it does and why it is there.

## The server

`signaling-core.js` holds the rules of the rooms and knows nothing of the kind of server under it. On Node it runs on `ws`. On Cloudflare the same file runs in a Worker with one Durable Object, `Signaling`, which holds all rooms in memory; each relay session has a small object of its own, `RelayPipe`, which sleeps between messages. Cloudflare Pages delivers the files. A test compares the two servers answer by answer.

## The landing page

It is the only part with a framework and a build. `npm run build` in `client/landing/` writes the script and styles to `client/landing-react/`, and draws the page into `client/index.html` as HTML. Search engines and visitors without JavaScript read that; React then takes it over as it stands. Both results are committed, and `npm run check:prerender` says whether they are up to date.

## Languages

English sentences are the keys. `i18n.js` translates each text where it meets the screen, and `lang/hi.js` has the Hindi for every one. A new sentence without Hindi fails the language check. Names of files and everything people write are never looked up.

## Why it is built like this

- **No bundler and no framework in the app.** The live site can be compared with this repository byte for byte, and there is nothing between the code one reads and the code that runs.
- **Many small files, named in one place.** A browser learns what a file imports only once it has the file. `app.js` names them all, so they are fetched side by side, and a unit test says when one is missing. Three large parts follow once the page has started: scanning a paper, sending by light, and looking for hidden details.
- **Own ML-KEM-768, SHA-3, CPace and streaming SHA-256.** Browsers do not offer them yet. They follow the published standards and are tested with their vectors.
- **Two kinds of window.** Each transfer has one of 48 chunks, so that a slow reader never overflows. All of a connection share another that follows what the line carries, so that a fast one is filled.
- **The relay counts messages.** The public site runs on a free plan. 50,000 relayed messages a day, about 2.7 GB, always leave the rooms their share.
