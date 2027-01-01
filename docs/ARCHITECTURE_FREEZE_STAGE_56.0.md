# ARCHITECTURE FREEZE: STAGE 56.0

Stage 56.0 is declared frozen.

## What Stage 56 Changes

Whoever delivers a site can write down every address it is asked for. Cloudflare, which delivers this one, does. Atonashi
wrote down nothing and said so, and had not looked at what its host records.

- **No address names a room or a connection.** An invite link had its room in the query, and a device on the relay its
  session. Both are gone from there.
- **The Privacy page said what Cloudflare records,** for how long it can be looked up, and what for. The owner had that
  taken out again on the same day (see "What the Privacy Page Says").

The files and the Worker both change. Nothing between the devices does, and nothing new is stored anywhere.

## What Cloudflare Records

- Read on 1 January 2027 through Cloudflare's own interface for the owner of the account (`httpRequestsAdaptive`), with
  requests that were made for it and marked. Nobody else's were looked at.
- For each request: the IP address, country and network, the time, the method, the host, the path, **the query**, the
  status, the kind of device and the browser as it names itself. Of the other headers, such as the protocols of a
  socket, there is nothing, and nothing of what follows the `#`, which no browser sends.
- A second record, of requests that Cloudflare's own protection looked at, has the same, and the address a visitor came
  from. This page tells that to no site (`Referrer-Policy: no-referrer`).
- It can be looked up for 31 days. Workers Logs, traces and Logpush, which would record more, are off (Stage 35).
- So a line for `/?roomId=…&autojoin=1` had the IP address of a device that came by a link, and the two lines for
  `/relay?s=…&t=…` those of the two ends of a connection, with the same session in both. The keys, the passphrase and
  the link's secret were never in it: they have been behind the `#` since Stage 16. Nor was anything that was sent.

## Nothing of a Room in an Address

- **An invite link says everything behind the `#`** (`buildJoinLink` in `client/app.js`, `client/invite-qr.js`): the room
  and `autojoin`, and a signaling address of one's own, where the keys already were. The QR code holds the same link.
- **A link from before still opens its room.** The query is read as it always was, by the page and by whatever reads an
  invite that is pasted or scanned.
- **The relay's ticket goes among the protocols of the socket** (`relaySocket` in `client/relay.js`): the name
  `atonashi-relay`, the session and the token. A page cannot give a socket headers of its own, and this is the one it
  can fill. `relayTicket` in `server/relay-desk.js` reads it for both servers, and the answer names `atonashi-relay` and
  nothing else: a browser takes no answer without one of the protocols it asked for. A page that was opened before this
  stage shows its ticket in the address, and is let in.
- **Nobody else on the way reads the room either.** A chat that fetches a preview of a link, and a browser that asks its
  maker whether an address is safe, both leave out what is behind the `#`. Whoever is given the whole link has all of it,
  as before.
- **For a search engine** an invite link is the home page now, since nobody else sees what is behind the `#`. The mark
  that keeps a page out of an index is still put on one with its room in the query.

## An Invite Followed on a Page That Is Open

A link that differs from the page's address only behind the `#` loads nothing: for the browser it is the same page. So
far that was so for a sealed note (Stage 46).

- The page begins anew, from its top, and joins as it does in a tab of its own.
- If something would be lost by it, such as a file on its way or a call, the page stays as it is. It says that the invite
  was not opened, and why. What would be lost is decided in one place (`leavingLoses`), which also decides whether the
  browser asks before the page is closed.
- If the page is in that room already, nothing happens.
- In every case the keys are out of the address bar as soon as they have been read.

## What the Privacy Page Says

- "No logs" is now said of Atonashi's servers, and "no analytics" of the page.
- That Cloudflare hosts the site and, like any host, handles IP addresses to deliver it, with a link to its privacy
  policy. That was there before.
- For the first hours it also had a chapter on what Cloudflare records of each visit and for how long that can be looked
  up, and said that this record could be handed over. The owner decided that visitors do not need to know this, and had it
  taken out. So that nothing untrue is left, the page does not promise any more to say exactly who takes part for how
  long, nor that there is nothing to hand over: it says that nothing is kept on Atonashi's servers.

## Known Limits Left Open

- **That an IP address was here, and when, is recorded.** No page can keep that from whoever delivers it. In Tor Browser
  the address is one of Tor's.
- **The times remain.** Two devices that meet open the page and their sockets at about the same time. Where few people use
  the site, whoever reads the record could guess from that who met whom.
- What was recorded before this stage names rooms until it can no longer be looked up, 31 days after it went live. A room
  that has closed cannot be opened by its name.
- Cloudflare also counts what each Durable Object does. The object of a relay session has that session for a name, a
  random number. No address of anybody stands there.
- The browser's own history has the link as it was opened, as the Privacy page says (Stage 53).

## What Is Checked

- `e2e/webrtc-app.e2e.cjs`, `nothing-in-an-address`: two pages as people have them, one that hides its address, so that
  they meet on the relay. Of every address they ask for, pages, files and sockets, none has a query but the one the test
  opened by itself, and none the room, a key, the link's secret or the passphrase. The guest follows the link on a page
  that is open. The same invite once more changes nothing, a link as it was made before joins as well, and an invite
  followed while a file is on its way is not opened, which is said, and the file arrives.
- In every scenario no socket may have a query; the run fails if one had. Most rooms are opened by the new kind of link
  there, and the rest by the old.
- `client/test/invite-qr.test.js`, `client/test/invite-package.test.js`: the link and the code without a query, and both
  kinds read.
- `client/test/relay.test.js`, `server/test/relay.test.js`, `cloudflare/test/worker.test.cjs`: a ticket among the
  protocols and one in the address, each good once and a wrong one refused; the answer's protocol; a page of each kind on
  one session.
- `scripts/zero-memory-scan.cjs`: fails on a page that puts anything into an address but a language or the number of an
  attempt.
- `e2e/mobile-layout.e2e.cjs`: both kinds of link open on the dashboard before the app has started, and what each tells a
  search engine. Its call that waits for a connection (Stage 55) waits for as long as it is looked at now: after ten
  seconds it had gone on over the relay, which a busy computer did not always get ahead of.
- `e2e/cross-browser.e2e.cjs` and `e2e/staging-smoke.cjs` open the new kind of link in every pairing, and on the site. The
  first also says what each side has when a step on the shared page fails.
