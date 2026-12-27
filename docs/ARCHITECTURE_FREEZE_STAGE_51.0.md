# ARCHITECTURE FREEZE: STAGE 51.0

Stage 51.0 is declared frozen.

## What Stage 51 Changes

- The app's name, from Ephera to Atonashi, and its address, from https://ephera.pages.dev to
  https://atonashi.pages.dev.
- How much a device has on its way to another at once: what the connection has been seen to carry,
  in place of 3 MiB for each file. The first file on a fresh connection no longer stands still.
- What a sending row counts: what the other device has confirmed, in place of what was handed to
  the browser.
- When a busy page sends a picture through Atonashi's relay: by the clock, in place of by the beats
  it had time in.
- What becomes of a passphrase that is taken out again while two devices are connected: both now say
  what is so in about a second.
- How a device gets back from another network: at once, as the device it was, in place of after most
  of a minute, and in a room of several not at all.
- What a message can cost that makes the server fail: the connection it came from, in place of the
  whole server where that runs with Node.

The relay, the encryption and every frame between devices are those of Stage 49, byte for byte, and
the rooms take and send the same messages. What is new between devices is when some of them are
sent: a confirmation, and a few of the beats of Stage 33 after a chunk, towards a device that offers
`flow-v2`; two beats in place of one, also in answer to the last word of an exchange, towards every
device that takes beats; a device's proof of its keys, which it now also gives when its passphrase
has been taken out; and the relay's question for a word, when a device was gone from the server.

## The Name

- *Ato* (跡) means “trace” and *nashi* (無し) means “without”. It is written “Atonashi” in every
  language, in Latin letters.
- The opening screen draws the name as outlines, in the lettering it had before: Sora at weight 650
  with letters 3 % closer. The drawing is 1.32 times as wide, so its letters keep their size, and
  the last two rise 35 ms after each other like the first six.

## What Keeps The First Name

What people read has the new name. What devices, files and servers already agree on keeps the old
one: with a new label, a page still open from before could not agree on a key with a new page, and
a sealed file from before would not open.

| Where | What |
|---|---|
| `client/crypto.js` | `ephera/link/v1`, `ephera/link-pq/v1`, `ephera/key/v1`, `ephera/fingerprint/v1` |
| `client/pq-link.js` | `ephera/pq/v1` |
| `client/relay.js` | `ephera/relay/v1`; `ephera-relay <hash>`, the certificate of a connection through the relay, which goes into its security code, its keys and the check by spoken code |
| `client/join-code.js` | `ephera join code v1`, `ephera invite link v1` |
| `client/app.js` | `ephera-security-code-v1`; `ephera-check:`, the start of the security code's QR code |
| `client/offline-code.js` | `EPHERA1`, the start of a QR code that connects without internet |
| `client/sealed.js` | `EPHERA SEALED 1`, the first line of a sealed file |
| `cloudflare/` | `Ephera-Tor`, the header in which the site's front tells the rooms that a visit came through Tor; the Workers `ephera` and `ephera-preview`; `ephera`, the object that holds the rooms |

A sealed file is saved as `sealed.atonashi`, and one that ends in `.ephera` can be chosen as well:
what a file is, its first line says, not its name.

## The Old Addresses

- `https://ephera.pages.dev` is a Pages project of its own, `ephera`, deployed one last time: the
  files of Stage 50 (`ffa011b`), since a page left open there may still ask for one, with a
  `_redirects` file that sends `/`, `/privacy` and `/terms` on with 301. Its front goes on passing
  `/signal`, `/relay` and `/runtime-config` to the same Worker, so rooms made there hold, and a
  device there can be in a room with one at the new address. See `docs/DEPLOYMENT.md`.
- `https://ephera.onrender.com` sends every request on to the same path at the new address
  (`server/serve.js`), and so does the Worker's own `workers.dev` address.

## What Is On Its Way

A browser sends what a page hands it as fast as it dares, and does not say when that was too much.
Until Stage 50 a page handed over 48 chunks (3 MiB) of a file before it waited for a confirmation
(Stage 22), to keep the receiver's queue from overflowing. A connection that has only just opened
cannot carry that. A router drops what its queue cannot hold, Chrome throws away what exceeds some
790 KB before it has left the computer, and a browser's inbox holds fewer than a hundred packets.
After each loss the browser waits longer before it tries again, so the first file stood still for
seconds, and in some runs for as long as they were watched.

`client/flow.js` keeps one window for each connection, on top of the 48 chunks of each file:

- **Every chunk is confirmed**, so the sender knows what each one took. The best speed of the last
  ten round trips, a second at least, is what the connection carries. A break and messages say
  nothing about it.
- **The way is timed** by the answer to the frame that announces a transfer: the receiver confirms
  no chunks at once. Both pages are busy just then, so a late answer says nothing. A first version
  believed it, and Safari's engine then lost some 800 to 1,200 packets of a second file on a way of
  80 ms. While a transfer goes on the way is timed again every hundred round trips (5 to 30
  seconds), by a chunk sent with half as much on its way, since a queue would count as way. In
  front of a slow line there is a queue even then, and a page may be busy. So the way counts as
  longer only when a chunk found the line idle, and the next one sent after it says so too. A
  version that did not ask that much took the way of a 4 Mbit/s line for more than twice as long
  within a minute, had more on it than its router held, and a message then waited up to 18 seconds.
- **On its way** is what goes at that speed in one round trip and 12 ms more, and 128 KiB: enough
  that neither page runs out of work, and that a line which can do better is noticed. From 50 ms
  on the 12 ms count for more, up to 128 KiB, for a long way takes many round trips to find out.
  It is at least 128 KiB, and at most 384 KiB or 32 KiB for each millisecond of the round trip.
- **An empty way is filled in one round trip.** After a break, after a page was busy for longer
  than everything on its way needs, and once the way was timed, chunks keep to the best speed seen,
  two of them ahead at most, until as much is on its way as it holds. A burst would wait in a
  router's queue, or be lost there.
- **Chunks that fill it are pushed.** Chrome sends no more than four packets each time it is handed
  something, and the rest as the other browser confirms them, so a chunk of 57 packets alone on its
  way took four round trips. Until the first is confirmed, each is followed by up to 14 of the
  nine-byte beats of Stage 33, which a receiver takes in any number and ignores, and each beat lets
  four packets more go. Below 20 ms there are none.
- **Files share it** by their weight, and whoever has least on its way goes first. A message or an
  offer does not wait for room, so it is behind no more than that window.
- **After a loss nothing is taken back here.** The browser halves its own window then, and what this
  one lets through beyond that waits inside the browser, where nothing is lost. A rule that took
  some back as well could not tell a loss from a page that was busy for half a second, and that half
  second then cost several.

Towards a device from before this stage, and through Atonashi's relay, where every confirmation
counts as a message and no packet is lost on the way, a file keeps to its 48 chunks alone.

## No Packet Waits Alone

A browser confirms every second packet the moment it arrives, and whatever has arrived as soon as
its own page sends something. A packet that comes by itself it confirms up to 200 ms later. The
browser that sent it waits for the round trip and about 110 ms more, 400 ms at least. Then it takes
the packet for lost and goes on with one packet at a time, and one more with each round trip. So
where a round trip takes some 190 ms or more, between continents, the single beat of Stage 33 or the
last frame of a greeting was taken for lost, and the next file began with one packet in place of
ten. Stage 50 had this as well.

Now beats go in twos. Two also answer the last word of an exchange: the end or the abort of a
transfer, a message about one, and the confirmation that leaves nothing of one on its way. No beat
is answered. Through Atonashi's relay, where a beat would count as a message, there are none, as
before. On a line of 100 Mbit/s with a round trip of 280 ms, the second file of 16 MB took 7.5 and
7.7 seconds in two runs of three before this, and 2.2 to 2.4 in all six since.

Firefox before version 146 goes on sending one beat a second and answers nothing. It has code of its
own for all this (usrsctp; since 146 it uses the code Chrome has), which looks once a second for what
has been on its way for longer than confirmations took of late, and takes that for lost. When its
beats and answers were confirmed at once, that was any chunk whose confirmation waited a little: on a
way of 200 ms the first file crawled in seven runs of eleven.

Two Chrome 149 on one computer, each in a network of its own, with the kernel's `netem` as the line
between them and its router's queue: how long the first file of a connection took and the one after
it, the middle of three runs (five without a line), Stage 50 and this stage in turns:

| Line (towards the receiver, round trip) | File | Stage 50 | Stage 51 |
|---|---|---|---|
| None, one computer | 48 MB | 1.2 s, then 1.1 s | 1.2 s, then 1.2 s |
| Cable, 900 Mbit/s, under 1 ms | 48 MB | 4.7 s, then 1.4 s | 1.4 s, then 1.5 s |
| Wi-Fi, 300 Mbit/s, 4 ms | 32 MB | 6.2 s, then 1.1 s | 1.2 s, then 1.2 s |
| Crowded Wi-Fi, 40 Mbit/s, 6 ms | 8 MB | 4.4 s, then 1.9 s | 1.9 s, then 1.9 s |
| Home line, 20 Mbit/s, 24 ms | 8 MB | 11.8 s, then 3.7 s | 3.8 s, then 3.7 s |
| Slow, 4 Mbit/s, 60 ms | 2 MB | 13.1 s, then 4.7 s | 4.7 s, then 4.7 s |
| Fibre, 200 Mbit/s, 30 ms | 32 MB | 6 MB of it after 30 s | 2.2 s, then 1.8 s |
| Far, 50 Mbit/s, 80 ms | 12 MB | 2.5 MB of it after 30 s | 3.0 s, then 2.3 s |
| Another continent, 100 Mbit/s, 200 ms | 16 MB | 3.7 s, then 2.2 s; once not whole after 30 s | 4.6 s, then 1.7 s |
| Farther still, 100 Mbit/s, 280 ms | 16 MB | 5.0 s, then 2.9 s | 6.4 s, then 2.1 s |

On the far line, one file of 72 MB took 14.8 s, and six of 2 MB at once 3.8 s; on Stage 50, 2.5 and
2.1 MB of them had arrived after 30 and 20 s. Safari's engine (WebKit 26.0) took 3.3 s for the first
12 MB there and 2.5 s for the next, where on Stage 50 it had 2.4 to 2.7 MB of the first after 30 s,
and Firefox 161 took 3.3 and 2.3 s.

## What A Row Says

A sending row, its speed, the time left and the list under Advanced count what the other device has
confirmed. They counted what the browser had taken, and a browser takes megabytes at once: a small
file's row said 100 % from the first second. Once everything has arrived the row says so and waits
for the receipt, which alone makes it “Delivered”. Towards a device from before this stage the rows
count as they did.

## Pictures From A Busy Page

Through Atonashi's relay the page itself takes the pictures of a call or a screen, one every so many
beats of a clock that beats twenty times a second. In a beat that finds the page behind, or resting
from the last picture, it takes none, so that the voice goes first (Stage 49). It had counted only
the beats it had time in: where that was four in a second and a picture was due in every fourth, one
went in a second. Now the next one is due by the clock. In a call of three in WebKit and Firefox,
with four of this machine's sixteen processors for all of it, 2.6 pictures a second reached the
device behind the relay in place of 1.0.

## A Passphrase Taken Out Again

Two devices prove to each other that they hold the same keys, with the passphrase mixed in where
there is one. Each proof costs the device that reads it a slow derivation, so it looks at no more
than one in 300 ms (Stage 24). Two things went wrong when a passphrase was taken out:

- A proof that came sooner than that was passed over, and it could be the good one: the last proof
  made with the old passphrase, then the first one made without. The device went on saying
  “Checking…” until the next, a second or more later. The newest of them now waits for its turn.
- The device whose passphrase was taken out sent no new proof by itself. It gave one when the other
  device's next word made it. Where none came, the other device ended up saying that the
  passphrases do not match. It now gives one 0.6 s after the change, as for a new passphrase.

Neither ever let anything be sent or opened that should not have been.

## Back From Another Network

A phone that leaves the Wi-Fi for mobile data loses everything at once, and nobody hears of it. The
page knows, and dials again within half a second. The server does not: its ping finds the old
connection dead after 30 to 60 seconds, and until then the old one held the device's only seat, so
the server turned the device away for being in the room already. Measured with two networks, a router
between them that lets in only what was asked for, as at home, and a file on its way:

| Who changes its network | Stage 50 | Stage 51 |
|---|---|---|
| The device that joined | the file stood still for 48.7 s | 5.1 to 5.7 s |
| The device that made the room | 50.1 s | 5.2 to 5.8 s |
| A device that joined, in a room of three | it did not go on within 88 s | 4.7 s |

With Firefox and Safari's engine on this stage it was 1.7 to 5.6 s. Through a router that lets
everything in, the browsers found the way again by themselves, without the server, after 6 s.

- **The server lets a device take its own place** (`oldSocketOf` in `server/signaling-core.js`). It
  knows the host by the room's host key and a guest by the session marker it entered with (both of
  Stage 34, and both secrets), closes the old connection and goes on with the same seats and owner.
- **The host knows the device again.** It forgot a device's marker when the connection broke, so in
  a room of several the one that came back was a new line in the list, the old one said
  “Reconnecting…” for two minutes, and its files went no further. The connection now keeps the marker
  (`peerMarker` in `client/app.js`).
- **Through the relay the host asks.** There it waits for 30 s of silence, since asking costs
  messages of the day's allowance. When the server says that the device is back, it asks for a word
  at once and waits 3 s for the answer (`expectWord` in `client/transport.js`): 5.3 s in place of
  31.5.
- **A network that returns is used at once.** The pauses between attempts grow to 10 s, and to 30 s
  for the devices nearby. When the browser says that it is online again, the next one does not wait,
  and the pauses begin again.

What remains is mostly the 3 s after which a silent connection is given up (Stage 33). Looking for
a new way as soon as the device was back at the server did not make it shorter.

## One Message That Ended A Server

`sameSecret` in `server/signaling-core.js` compared two keys with `timingSafeEqual` if they had as
many letters. That function throws unless they have as many bytes, and a letter can take several. So
a guest with the invite could give `é` as often as the host key has letters. Under Node nothing
caught the exception, and the process ended with everyone's rooms. It took a room of several devices
whose host was away; taking one's own place would have made it any room at any time, and reading that
change once more is how it was found. On Cloudflare the live version's code, run on this machine,
closed the connection it came from and went on.

Keys are now compared by their bytes, and the handler of messages is wrapped as that of requests has
been since Stage 24: what goes wrong closes that one connection with `1011`. 900,000 messages drawn
at random from strangers, guests, hosts and devices nearby, valid, nearly valid and senseless, found
no other. 12,000 broken requests and upgrades left the app server answering.

## A Sound That Held The Page

The first click makes ready the chime that tells of an arrival while nobody looks at the page (Stage
35). It made an audio context for that, and a browser waits for the computer's sound service when it
makes one. On a laptop whose service had stopped answering the whole page stood still at its first
click, 5 to 20 s in Chrome and 10 to 12 s in Firefox, on Stage 50 as here. The smoke test showed it, by
taking 27 s in place of 8.

`client/alerts.js` now writes the same two notes into a WAV file in memory, and an audio element plays
them. On the same laptop the longest pause is 0.04 s. Recorded at a sound server, before and after,
the notes are as high, as long and as loud in Chromium, Firefox and WebKit. Safari still gets an audio
context: the newest WebKit lets no element start in a page that is out of sight unless it is tapped,
and that is when the chime is needed.

## Known Limits Left Open

- Between continents the first file of a connection takes a second or so longer than Stage 50 did
  when nothing was lost: what is on its way grows only as fast as it has been seen to arrive.
  Growing faster lost packets on lines whose routers hold less.
- A browser that has lost a packet halves what it sends at once and takes back one packet with each
  round trip. On a long way that is slow, and nothing here can speed it up. Several connections side
  by side would.
- Firefox before version 146 may still crawl on a way of 200 ms, as it did before: in one run of
  eight on this stage, and in one of eleven on Stage 50.
- A device whose page is still that of Stage 50 confirms only every eighth chunk. What is sent to
  it goes as before, its first file included, until that page is loaded again.
- Where the computer's sound service does not answer, the first click can still hold the page in
  Safari, and in any browser so can the start of a call through the relay or of several devices. They
  need an audio context.
- An app installed from the old address opens the new one with the browser's bar above it, until it
  is installed again from there.
- Search engines learn of the move from the 301s, the new `sitemap.xml` and the Change of Address in
  Google Search Console (its owner's to file), in their own time.

## What Is Checked

- `offline-code.test.js`, `relay.test.js`, `pq-link.test.js` and `sealed.test.js` in `client/test`
  hold the labels above to the letter. The scenario `sealed` of `e2e/webrtc-app.e2e.cjs` opens a file
  called `sealed.ephera` and asks for both endings in the file picker.
- `client/test/flow.test.js`: the window over a pretend line with a speed, a length and a queue,
  answers that waver, a browser that starts carefully, a page that is busy for half a second or just
  when the way is timed, and a tab whose timers come late; and `flow-control.test.js` and
  `resume.test.js` as before.
- `liveness.test.js`: beats and answers go in twos, from an old Firefox a beat alone and no answer,
  and only to a device that takes them. The scenario `vanished` counts packets the way the receiving
  browser does, from the greeting over a file and a message to five seconds of quiet: none waits by
  itself until the browser would speak for it.
- `hostile-peer` in `e2e/webrtc-app.e2e.cjs`: a host's passphrase is taken out, a proof that does not
  open goes right ahead of each of its good ones, and nothing the guest says reaches it. Both devices
  still end up on “No passphrase, still encrypted”. With either cure left out, they do not.
- `testDeviceTakesItsOwnPlace` in `server/test/signaling.test.js`: the host alone in its room and
  with a guest, a guest, and a guest that owns the room each take their own place, and strangers with
  the invite, a wrong marker or a wrong host key do not. Seven faults put into those lines one at a
  time are all noticed.
- `testNoMessageStopsTheServer` in the same file: 18 kinds of message, each with each of 11 fields
  wrong in 11 ways, from the host, a guest, a guest whose host is away and a stranger. It fails with
  the old comparison, with and without the wrapper.
- `alerts.test.js`: the WAV file, its two notes, how soft they are and that they come and go without
  a click, no audio context but in Safari, and there one that sleeps between chimes; 17 faults put
  into those lines one at a time are all noticed. The scenario `alerts` waits until the chime has
  been played and allows no audio context; it fails with the code before.
- `several-devices` takes a device's network away in the middle of a file without the server hearing
  of it, and then the host's for some seconds: the same three lines in the list, the same file.
  `hide-address-atonashi-relay` does so through the relay. `liveness.test.js`, `relay.test.js` and
  `nearby.test.js` hold the parts.
- `live-relay.test.js`: a page with time for pictures in one beat of three sends one in each, where
  they are due every second beat, and a page with time in all of them no more than are due.
- `e2e/webrtc-app.e2e.cjs`: `overall-progress` and `pause-speed-zip` compare the sender's row with
  what the receiver has, at several points of a file; `resume-slow-receiver` continues a file towards
  a device of before this stage and towards one of this stage; `hostile-peer` and `vanished` confirm
  less than was sent.
- A device on the last page called Ephera was connected with one on this page; see
  `RELEASE_READINESS.md`.
