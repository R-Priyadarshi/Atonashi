# ARCHITECTURE FREEZE: STAGE 55.0

Stage 55.0 is declared frozen.

## What Stage 55 Changes

Four things that went wrong are put right. Two were found by the tests of Stage 54, the others by those of this stage.

- **A call goes on** when its connection breaks and comes back. Until now it was over.
- **A call or a screen that was ended in the very moment it was answered** no longer keeps later ones from coming about.
- **A room that is watched** is heard again by itself after a break, in Safari as well.
- **A new join code** never has the room number of one that it replaced.

Between the devices one feature is new, `call-goes-on-v1`, which a page from before is never asked for. The rooms give
out their numbers differently, so the Worker is deployed as well as the files. The relay is as it was, and nothing new
is stored anywhere.

## A Call Goes On (`client/app.js`)

- **Why it was over.** Two devices that are connected directly tell each other every second that they are there, and
  three seconds of silence count as a broken connection (Stage 33). A phone that leaves the Wi-Fi is silent for longer
  than that. Files were continued on the new connection (Stage 26), and so was a room that is watched (Stage 53). A call
  was not.
- **A place is held** (`holdPlace`): the line in the list, the clock, a camera that is on, and whether the microphone is
  off. It is held for a minute from the first break, however often the connection comes and goes meanwhile. The card
  says to whom it reconnects, and that nobody hears or sees this person until then. Hang up is where it was.
- **Nothing of anybody meanwhile.** With nobody else in the call, the microphone and the camera give nothing
  (`turnTracks`). They are not let go, since a browser may ask the person before it gives them again, and the person
  never left. So a camera's light can stay on. In a call of several the others go on talking, and the one that is
  missing comes back to them.
- **Who begins.** Once the new connection has passed every check, each of the two says `again` over it. It is said every
  second, as the other one may not have checked the connection yet, until the one that gives way when two calls cross
  answers by itself: the guest towards the device that made the room, and of two guests the one that was introduced
  second.
- **Who is there.** Nobody presses Answer, so each page has to know that the other is the one that was in the call. When
  a call is answered the device that called makes a secret of 16 random bytes for it and sends it along in `connect`,
  over the connection of the call, which has passed every check. Later each of the two proves that it has it: SHA-256
  over a fixed label, the secret and the fingerprints of both certificates of the new connection, its own first
  (`proofOf`). The one that gives way checks the proof in `again` before it answers, and the other the one in `pickup`
  before it sends anything. Whoever sits in between has a connection of their own with each device, so a proof passed on
  does not fit. Another page has no secret, not even with the invitation, the passphrase and the help of whoever runs
  the server.
- **Another page is told apart at once** by the marker of its session, which comes through the server. That marker alone
  is believed in one direction only: a different one ends the call, and the same one proves nothing.
- **Hanging up meanwhile.** The other device hears of it as soon as it is back, and whoever calls anew then rings as
  always.
- **Whichever way it comes back.** A call goes on through the relay when no direct route is left, and directly again
  when there is one.
- **A walkie-talkie** goes on with its button let go, whatever was held down when it broke. **A room that is watched**
  goes on as it did: the page that watched it by itself, and any other is asked, so that a page that was loaded again
  can watch on. Its second break, before it was shown again, no longer ends it.
- **Of several,** each one hears once more how many others are in the call when it is back.
- **With a page from before this stage** a call ends with its connection. It has no secret, and is called anew by hand.
- **Without internet** it is over as well (Stage 36). There no server brings the two together again. They swap codes
  anew, for which each of them needs the camera that the call may hold, and then call each other again.

## Ended in the Moment It Was Answered (`client/app.js`)

- **What happened.** The device that answers a call, or watches a screen, asks for it with a description of its own
  (Stages 45 and 46). If the other one hangs up, or stops its screen, in the same moment, that request is taken back.
  What it had added to the connection stayed there without a place, and was stopped before the next request. In Chromium
  and WebKit, one that was offered, taken back and stopped still holds the place it would have had: what is asked for
  next gets none, and the call could not be connected. So it was with every later call and screen that this device asked
  for, until the two were connected anew. It took the first such request on a connection, since a later one has its
  places already. So it had been since Stage 46.
- **What a request leaves is used by the next one** (`spareLine`), for a call or for a screen, whichever comes. What is
  still left over goes along without carrying anything and is there for later (`restSpareLines`). Nothing is stopped any
  more.
- **Both take the same.** There can be two of a kind for a screen now, and each device takes the first in the
  description (`screenTransceiver`).

## Heard Again After a Break (`client/app.js`, `client/live-relay.js`)

- **A room that is watched** has come back by itself since Stage 53, in Safari without its sound. Safari starts no sound
  until something is pressed, unless the page uses a microphone, and a page that only watches has none. It had let its
  sound go when the connection broke. The page said so, but whoever listens to a room from a bed may not be looking. The
  page's sound stays on now for as long as it waits for the room (`waitForRoom`), and is let go when the person stops
  watching, leaves the room or is left.
- **In a call** the microphone is in use all the while, also while it gives nothing, so Safari plays what comes back.
- **In WebKit as it is built for Linux,** which GNOME's browser is made of, the page's sound stood still for as long as
  it had been on when the first thing that is not silence went to its output. In a call of two that is when it moves to
  the relay: fifteen seconds after it began nothing was heard for more than ten. So it was when somebody joined a running
  call through the relay. Twelve seconds after it began they heard nothing for more than ten, and now they hear it after
  less than one. In WebKit that first thing goes to the output as soon as there is one: a level of a ten millionth, which
  nobody can hear. Safari's own output is made another way, and is not known to do this.

## A Code That Was Replaced (`server/rooms.js`)

- A room number is one of a thousand, drawn at random. Once in a thousand times a new code had the number of the one it
  replaced. Whoever typed the old code then came into the room, where the two devices found that the rest of it did not
  match, and that closes the room for both.
- A room remembers the last hundred numbers it has had, in memory and for as long as it lasts, and gets none of them
  again. An old code is answered as any other that nobody has.

## Known Limits Left Open

- After a minute the call is over, though the two devices go on trying to reconnect for two.
- A page that is loaded again, or closed, is out of the call. What it would need to come back is kept nowhere.
- A device says nothing for three seconds before the other one knows. What is said in that time is lost.
- The tests take away the network, the server and the direct route, and give them back. They do not walk out of a house
  with a phone. What Safari allows was read in WebKit's source and tried in its build for Linux, not on an iPhone.

## What Is Checked

- `e2e/webrtc-app.e2e.cjs`, `call-goes-on`: a connection that breaks in a call with a camera on, which goes on both ways
  with the same clock, the same line in the list and nobody asked; what the card says and that nothing is on, looked at
  with every change; a microphone that is off and one turned off meanwhile; one that hangs up while it waits; one that
  is not back in time; a guest and a host that say all the right things and cannot prove them; a walkie-talkie held down
  as it breaks; another page in the place of the first; the direct route gone, over the relay and back; and an older
  Atonashi.
- `taken-back`: a call and a screen, each ended as it is answered, and then each of the two asked for. The page before
  this stage fails it at the first call.
- `call`, `relay-live`, `group-call`, `call-circle`, `circle` and `circle-through`: a break in each of them. The others
  go on talking, two guests find each other again, directly and through the device that made the room, and every number
  of people is told once more.
- `e2e/cross-browser.e2e.cjs`: in every pairing of Chromium, Firefox and WebKit, both ways and through the relay, a call
  that breaks, goes on and is heard by both. In every direct one also with the direct route gone, over the relay and
  back, and before that a call ended as it is answered. And in every one a room that is watched and breaks, six seconds
  after the last press on the page that watches it, is heard again.
- `client/test/live-relay.test.js`: the sound that nobody hears goes to the output at once in Safari, and in no other
  browser.
- `e2e/offline.e2e.cjs`: in every pairing of the three, a call that is over at once when its connection is cut.
- `e2e/mobile-layout.e2e.cjs`: the card of a call that waits in sixteen windows, by itself and beside the shared page,
  in English and in Hindi.
- `server/test/signaling.test.js`: of 20,000 numbers for one room, none is one of the hundred before it.
