# ARCHITECTURE FREEZE: STAGE 52.0

Stage 52.0 is declared frozen.

## What Stage 52 Changes

- Devices that are connected can write and draw on one page together, live, during a call or without
  one, and point at things on it: at a picture, or at what the other device's screen shows.
- The seven words of a sealed file or note can be split among three people, so that any two of them
  open it together and one alone learns nothing about them.
- The landing page shows both.
- A call leaves the device's microphone as it is, shows a whole picture from the start, goes on with
  whatever sound and camera there is, does not howl between two devices in one room, and says what
  keeps a person from being heard or seen.

The rooms, the relay and the server are those of Stage 51, byte for byte. Between devices there are
two new features: `board-v1`, with one new kind of frame, which goes only to a device that advertises
it, and `howl-v1`, by which a device says that it can turn down what it plays in a call. Nothing new
is stored anywhere, and a sealed file or note is the same whether its words are split or not.

## The Page

### What is on it (`client/board.js`)

- **One size for everybody.** A page is 800 units by 600, or 600 by 800 when it is opened on a phone
  held upright, whatever the screen it is seen on. Places are whole numbers, in tenths of a unit.
- **Lines, texts and one picture,** which lies under everything. A line or a text has an id that no
  other device makes, and a number above all that its device had seen, which is the order they lie in.
- **Every device ends with the same page.** Each device that has the page open holds all of it and
  tells the others what it changes. In whatever order the same changes arrive, and however often, the
  result is the same, so nothing has to be agreed on, and after a connection broke two devices simply
  tell each other all they have:
  - a line only grows, and the longer one holds;
  - a text changes as a whole: the higher version holds and, of two alike, the one whose writer's
    name sorts last;
  - how often something was taken off and put back is counted: the higher count holds, and an odd one
    is off;
  - the later picture holds, and none is a picture too.
- **Erased is erased.** Of what was taken off, a device keeps the id and the count alone. The one that
  took it off can still put it back with Undo, and then sends it anew.
- **Limits.** 4,000 lines and texts, counting those taken off, and 300,000 places on lines. From
  others a device takes at most twice as much. A line has up to 1,000 places and goes on as another; a
  text has up to 1,000 characters; a picture is a JPEG of at most 4 MiB and 4,096 px on a side.

### Who has it open (`client/board-session.js`)

- **Asked first.** Write and draw opens a page and asks the ticked devices. The question holds the
  page's name and shape, how many others see it, and which picture it has, by number. Nothing on the
  page goes to a device before the person there presses Open it, and nothing is taken from a device
  that has not opened it.
- **One page at a time.** Two that open a page at the same moment end on that of the device that made
  the room. What a person has put on a page that nobody else has seen goes along onto the one they
  open; a page that others have seen stays theirs, and closes here.
- **Several.** The guests in a room are connected to the device that made it and never to each other,
  so that device passes on what each of them changes. It tells each how many others see the page
  before anything of theirs reaches somebody new. When it closes the page, everybody else keeps what
  they have, each alone.
- **A connection that breaks** leaves the page open on both devices, and both can go on. If a
  passphrase was changed meanwhile, the page waits for it and says so. A different device that comes
  in its place is told nothing.
- **Closing** takes the page out of the memory of that device at once. The last to have it is asked
  first, unless it has just been saved: Close becomes Close anyway for six seconds, and leaving the
  site asks as it does in the middle of a transfer. The end of the session closes the page too, unless
  somebody is looking at it, who may still save it. The quick exit asks nothing, and the page that
  clears itself after ten minutes (Stage 38) takes the shared one along.
- **Undo** takes back what this device did, up to 500 steps, and nothing else. Words that somebody has
  changed since, or is changing, stay as they are.

### On the wire (`client/crypto.js`, `client/app.js`, `client/receiver.js`)

- **The frame.** A META frame in the reserved domain (Stage 9) with the flags `0x80` and `0x01`, at
  most 16 KiB, as a call's and a screen's messages are. It holds a number of four bytes and what
  AES-256-GCM makes of the message.
- **The key** is made for the page alone, by HKDF with the label `atonashi/board/v1` from the secret
  of the connection, which holds the quantum-safe exchange of Stage 37 and the passphrase, and both
  devices' greetings: one for each direction and connection. The number is the nonce. It is never used
  twice, and a message whose number has passed is not taken again. A browser without X25519, which
  cannot make the exchange, does not offer the page.
- **Only on a checked connection.** What comes before this device has checked it waits, at most 32
  messages, and is dropped with the connection.
- **How long it is says nothing.** A message is filled up with spaces to a multiple of 256 bytes, so
  that its length does not tell how long the words are that somebody writes. When they write can be
  seen, as in any conversation.
- **When it goes.** What changed is told together, at most every 33 ms, or every 100 ms through the
  relay, which counts messages; and at once when the pen is lifted. It goes ahead of files that wait.
- **A picture** is drawn anew before it goes on the page, at most 1,600 px on its longer side, so
  nothing that was hidden in its file is in it. It goes in pieces of 16,000 bytes, never more than
  128,000 ahead of what the other device has, so that a line drawn meanwhile does not wait behind it.
  One that is not needed any more stops on its way.

### On the screen (`client/board-view.js`)

- **Paper.** The page is a light sheet in both themes, so that "the red line" is red for everybody.
  The five inks have a contrast of at least 4.5 to 1 on it.
- **Tools.** Draw, Write, Point and Erase. Where somebody points shows on every device as a dot with a
  short trail, and nothing of it stays. A text shows as it is written, and while one person writes it
  nobody else can.
- **Fingers and pens.** One finger, the mouse or a pen does what the tool does. Two fingers make the
  page up to six times as large and move it; so does the wheel, with Ctrl and without. Once a pen has
  touched the page, a finger only moves it. Where a phone's keyboard covers the page, what is being
  written stays in sight.
- **A picture** can be chosen, pasted or dropped onto the page, and words can be pasted. Save makes a
  PNG of the page on the device, 1,600 by 1,200 or 1,200 by 1,600.
- **What else happens** is told over the page: a file or a message that arrived, or another device that
  asks. A call stays in reach beside it.
- **Tor Browser** gives a page nothing true back of what is drawn, so there no picture can be added and
  nothing saved. Everything else works.

### At another's screen (`client/app.js`)

- **Point at something**, on a screen that is being watched, takes the picture it shows just then onto
  the page and asks the device whose screen it is. It is offered only while nobody else has the page
  open, so that nobody sees another's screen by accident.

### Beside files and calls

- **Files through the relay** have a fixed 48 chunks on their way, because every confirmation counts as
  a message there; on a slow line a stroke would wait seconds behind them. While a page is open on
  both devices they keep to what the line carries, as they do on a direct connection since Stage 51,
  and the receiver confirms every chunk (`Flow.through` in `client/flow.js`). Once the page is closed
  it is as before.
- **A call** makes itself small beside the page, and beside a screen being watched. On the smallest
  phones the other person's picture gives its room to the page.

## Words Among Three People (`client/split-words.js`, `client/words-box.js`)

- **How.** Shamir's way (1979): the seven words are a number S below 1296^7. The device draws a number
  A, each as likely as any other below the prime P = 1296^7 + 25, and gives each person one point, at
  x = 1, 2 or 3, of the line y = S + A·x modulo P. Two points give the line back, and with it S. One
  point lies on a line through every S there is, each as likely as the next.
- **As words.** Each point is written as eight words of the same list. The room that the eighth leaves
  holds whose point it is, and makes the whole a multiple of 431, so that one wrong word, or two that
  changed places, is noticed all but about once in four hundred times.
- **On the page.** A tick under the seven words shows three sets of eight in their place, each with a
  button to copy it. There is one split for the same words, however often the box is ticked, as sets of
  two splits do not fit together. Nothing of it is kept once the sheet closes.
- **Opening** takes the seven words, or one person's eight and then another's. It says whose words were
  typed, and tells a word that is not on the list, a slip, the same person twice and two sets that do
  not belong together apart.
- **The sealed file or note** is as it was in Stages 45 and 46, and the seven words open it as well.

## Nothing Dropped Without a Word (`client/app.js`)

Found while this stage was tested, and older than it. A connection can go at any moment, and in four of
them what was to be sent was lost and nobody was told:

- **Accepted, and not started yet.** Files leave a moment after the other device has said yes. When the
  connection went in that moment, a file found no connection and gave up, where one that waits in line is
  kept for the next one. A place in the line is now given only while the connection is open, so both are
  kept, and go on once every check has passed again.
- **To be seen once.** Those things go one after another and are not continued after a drop. Each that
  did not go now has a line that says so. If the connection is lost while they are still being read,
  nothing goes and they stay chosen.
- **Offered while its pictures were being made.** Preparing an offer takes a moment, and the connection
  may be another one by then, to another device even. The offer now goes the way of one that a drop cut
  off: once every check has passed, and only to the device it was made for.
- **For a device that is gone for good.** In a room of several, what waits for its answer, what is paused
  for it and what it had offered end with the connection, and their lines say how.

## Calls That Work, or Say Why Not (`client/microphone.js`, `client/app.js`)

- **The device's microphone is left as it is.** A browser asked to keep a voice at one loudness may do
  that with the volume of the microphone itself. Chrome and the browsers built on it do, on computers: a
  loud call took it from 100 to 72 percent in twelve seconds. They go down to 20 of 255, never turn it up
  again, and it stays so for every app after the page is closed. There the browser is no longer asked
  (`autoGainControl`), and the page evens out what it sends. The loudest of a voice is brought to 0.3, by
  forty times at most, and what is heard between its words to no more than 0.01; a limiter holds down
  what comes too loud before the next look, a tenth of a second later. That takes about 25 ms. A phone,
  and every other browser, leaves the device alone and is asked as before.
- **What is wrong is said in the call,** with what to do about it: a microphone that is muted in the
  device's settings, that nothing has come from for six seconds, or that is not there; a camera that is
  not there, not allowed, in use by another app or pulled out; a voice the browser holds back until
  something is pressed; and a sound output that failed. The other device is told that this microphone is
  off, as it is when Mute was pressed.
- **It goes on with what there is.** A device without a microphone calls and answers, to hear, to show its
  camera or its screen. One whose microphone is pulled out takes the one there is now. A call that was
  answered before the microphone was allowed goes on ringing.
- **Two devices in one room do not howl** (`client/howl.js`). What one plays the other's microphone hears
  and sends back, and a browser takes away only what its own device plays. So each device listens to what
  it plays of another: twice a second it compares the last two seconds with themselves, a tenth to nine
  tenths of a second earlier, with every tone of every moment made equally loud and those under 250 Hz
  left out, as a small loudspeaker plays none of them. What comes round is alike after one and the same
  time, and nothing before that is; walls only send a sound back later, and a held note is alike on both
  sides. What speaks for one time is added up from look to look, until it is enough. Then the sound is
  turned down until it is no more alike than a voice alone is, and more firmly each time that was not
  enough. It goes up again bit by bit, in a few seconds once the devices are apart. What comes through the
  relay is listened to where the page puts it together (`node` of a `SoundReceiver`), as WebKit adds noise
  to a sound that is taken back out of a stream.
  - *A sound that repeats by itself is not taken for one that comes round.* The third time it has to be
    turned down, nothing is played for a second or two. A howl is gone then. A beat, a held tone or an
    alarm goes on; it is played in full again and left alone for as long as it lasts.
  - *One side acts, never both.* That is the device that plays the sound. On an iPhone only the person
    sets how loud a page plays, and a page from before this stage knows nothing of it. A device says that
    it can with `howl-v1`; for one that does not, the device that sends listens to its own microphone and
    sends its voice softer. Until that is needed, a phone, Firefox and Safari send the microphone as it
    comes.
  - *It is said in the call,* where the sound is kept low, for as long as it is.
- **The page's sound outlives the output** (`holdSound` in `client/live-relay.js`). When the output of the
  device is refused or breaks off, Chrome tells the page and never runs that sound again. What is sent,
  mixed or recorded then goes over to one without an output. It needs none, as elements of the page play
  what is heard. The others hear this device as before. What plays here stays silent in Chrome until the
  page is opened anew, and the call says that.
- **A picture is whole from its first second** (`quickPicture` in `client/transport.js`). Browsers begin a
  new one at 300 kbit a second, 320 pixels wide, and let it grow over ten seconds. Both descriptions now
  have it begin at 800. On a line that takes less it is made smaller as before, and the voice keeps its
  place.

## The Landing Page

- The example has a fifth scene, **Write and draw**: the clause of a contract that Ana asks about gets
  its ring and the words the two agree on, and both sign.
- The pictures under "More than files." are four, in one row from 1,240 px and two by two from 700 px:
  the new one is a photo on which two people mark where to meet.
- The comparison asks twelve questions. New is writing and drawing on one page together, checked on 27
  December 2026 against each service's own pages: none of the six has it.
- The guide has "Write and draw" and "Words for three people", and the promises "A shared page" and
  "Split among three".

## Known Limits Left Open

- Whoever has the page open can keep what they see, with Save or a picture of their screen.
- In a room of several the device that made it reads what it passes on, as it does in a call.
- Whoever sees the sealed packets pass can tell when somebody draws or writes, and about how much; not
  what.
- A set of words does not say which file it is for. Whoever hands them out has to.
- A set that was lost cannot be made again. The other two still open the file.
- Two devices in one room hear each other at a part of the full loudness, the less the closer they are.
  Only headphones or another room give all of it.
- A sound that repeats evenly, an alarm or a beat, is played softly for some five seconds before it is left
  alone, and through the relay sometimes once more. The call may then say for a moment that the two hear
  each other.
- A microphone that Chrome turned down before this stage stays down until somebody turns it up in the
  device's settings. A page can neither see nor change that; the call says when nothing is heard.

## What Is Checked

- `client/test/board.test.js` (new): rooms of four that draw, write, erase, undo and point at random,
  over connections of every speed, some of which break and come back, always end with one page; nothing
  goes to a device that has not opened it, nor anything that was taken off; two who open a page at once;
  several who change one text at once, and a writer who leaves; Undo beside another's changes and on a
  page that took another shape; everything a hostile device can say; a picture held back, replaced and
  not needed; the length of a message; and that it opens only on its connection, in its direction, as it
  was. Faults put into the new lines one at a time are all noticed.
- `client/test/split-words.test.js` (new): the prime, every pair of three, sets that are spread evenly
  whatever the words are, slips, and sets of two splits.
- `client/test/flow.test.js`: files through the relay beside a page, before and after it.
  `client/test/colors.test.js`: every ink on the paper.
- `client/test/microphone.test.js` (new): which browsers are asked for one loudness; a voice from a
  microphone turned well down to one as loud as it gets, its pauses, a hum and a door that falls shut;
  silence, mute and a plug pulled out; and what the person is told. `client/test/live-relay.test.js`: the
  page's sound made anew, once, with all that was under way in it, and heard where the page listens to
  it. `client/test/even-sound.test.js`: how every kind of picture begins.
- `client/test/howl.test.js` (new): voices alone, one and two at once, that are never turned down; two
  and three devices in one room, after short and long ways, near and far, with walls and through a small
  loudspeaker, that never howl for long; apart again, and as loud as before; a tune, beeps, a beat, a
  metronome and a held tone; and each step on its own. It was worked out on 324 rooms, one voice of 24
  seconds in each: without it what came round was loud for 14.4 of them, with it for 2.5, and after the
  twelfth second for 0.07 where it had been 6. Twelve minutes of speech, a choir, an orchestra and a
  piano were never turned down.
- `e2e/webrtc-app.e2e.cjs`: `board` (asked, declined and asked again; both draw at once; a lost
  connection and a changed passphrase; beside a large file; a photo with its place taken out; a damaged
  picture; saved, and what is drawn meanwhile; what arrives under the page; the last to have it; the quick
  exit), `board-touch` (a finger, two fingers, a pen, a tall page), `board-group` (three on one page, one
  away for a while, one with a page of its own, the one in the middle leaves), `board-call` and
  `board-call-relay` (beside a call, a file that goes on as the page is opened and closed, and a screen
  pointed at). `sealed` and `sealed-note` split their words, `forget` clears a page that was written on,
  and `hindi` reads every new text.
- Calls: `call-trouble`, directly and through the relay, has the microphone and the camera refused, missing,
  in use, muted, silent and pulled out, the voice held back, and the sound output refused and broken off;
  each is said on this device and on the other, and the voices go on wherever they can. Then the two are
  in one room, where what is played comes round again, are taken apart, and once more after the output
  was lost: directly the device that plays it turns it down, and through the relay, where the other's page
  cannot, the one that sends it. `own-devices` takes
  the browser's own microphone and camera instead of stand-ins: a voice a tenth as loud as usual arrives
  loud, and the first picture is a whole one. `relay-live` and `capture-and-tools` lose the output while a
  screen is shown and in the middle of a recording. Seventy-four parts of this, among them every rule of
  `client/howl.js`, were taken out one at a time, and each was noticed.
- `e2e/cross-browser.e2e.cjs`: in every pairing of Chromium, Firefox and WebKit, and with the Firefox set
  up as Tor Browser, both draw and write, one puts a picture on the page and saves it, the other points;
  and a note opens in each engine with two people's words. Through the relay each engine calls another in
  one room, and is called there, and calls one whose page cannot turn down what it plays.
- Of what may not be dropped without a word: `offer-reconnect` loses the connection as the files are
  accepted, `seen-once` under the first of two photos and while one is being read, `resume-other-device`
  while the picture for an offer is being made, and `several-devices` has one device leave and one removed
  with something waiting for each. All of them fail on the version before.
- `e2e/mobile-layout.e2e.cjs`: the page in sixteen windows, phones upright and sideways, tablets and
  computers, wide and tall, in English and in Hindi: asked for, open, with something that arrived, rung,
  beside a call and a watched screen. Every button can be reached and says all it has to, nothing lies on
  the page, and it has its share of the window. What a call has to tell is read at every width too, and
  beside the page, where a call with nothing to tell has its time in one line with the name.
- In the suites the page scrolls at once (`scrollAtOnce` in `e2e/browsers.cjs`). It glides otherwise, for
  the test tool's own scrolling too, and a press that fell into the glide could begin on a button and end
  beside it. Where the app itself asks to glide, it still does.
