# ARCHITECTURE FREEZE: STAGE 53.0

Stage 53.0 is declared frozen.

## What Stage 53 Changes

- **Scan a paper**: the camera finds it, takes it, lays it flat and cleans it, and the pages become one PDF.
- **Print only**: a photo, a text or a PDF can be printed on the other device, and no file is saved there.
- **Everyone sends to everyone**: the guests in a room of several can be connected with each other.
- **Send by light**: one screen flashes codes and the other device's camera reads them. No network of any
  kind takes part.
- **Hold to talk**: a walkie-talkie. **Watch a room**: a device left in a room shows it to another one, live.
- In a call: **Disguise my voice**, **Subtitles** made on the device, a **small window** that stays on top of
  others, and the **full screen**.
- **The line between the devices** at the head of the dashboard shows what is going on between them, and
  **Everything it does** names it all on the landing page, each thing one press away from how it works.

The rooms, the relay and the server are those of Stage 52, byte for byte; only one line of the page's
security policy is new (`frame-src blob:`, for printing). Between devices there are four new features:
`print-v1`, `print-pdf-v1`, `call-ways-v1` and `circle-v1`. A device that does not offer one is never asked
for it. Nothing new is stored anywhere.

## Scan a Paper (`client/scan.js`, `client/scan-sheet.js`, `client/scan-pdf.js`)

- **Finding it.** The page looks for a paper ten times a second in a small copy of the camera's picture: lines
  along which the picture changes, and of all shapes four of them make the one that looks most like a paper.
  It is found on wood, on a white table, on a coloured cloth and darker than what it lies on; a box printed on
  it is not taken for its edge.
- **Taking it.** Once no corner has moved by more than 1.2 % of the picture for 0.9 seconds, the page is taken
  by itself. The next one counts as new once the paper was gone or has moved. A tick turns that off, and a
  button takes the page at any time. Photos that are there already can be used as well. There is room for 50
  pages.
- **Its true shape.** The four corners of a paper seen at an angle tell how wide it is for its height, as a
  camera sees straight (Zhang and He, 2007). A shape close to A4, Letter, Legal or a bank card is taken for it.
  Two cards share one A4 page, in their real size.
- **Its look.** The brightness of the bare paper is worked out everywhere on the page and taken out: shadows,
  the lamp's yellow, the darker corners. Colour, Grey, B&W (sixteen shades, so that letters stay round) or
  Photo, as the camera saw it.
- **By hand.** Corners can be moved, a page turned or removed. **Black out** paints solid black into the photo
  itself, at once, so that no later change of the look or the corners brings back what was under it. Words can
  be written across every page, again and again, so that no part of it goes without them.
- **The PDF** is written by the page itself and holds pictures and nothing else: no title, no date, no name of
  a program, nothing that says who made it, when or with what.
- **Where it is.** The photos are in the page's memory and gone when the scan is added to the send list or
  closed. Nothing is saved to the gallery. The arithmetic runs in a worker (`client/scan-worker.js`), or in the
  page where a browser starts none or it could not be fetched (`client/helper.js`).

## Print Only (`client/print-only.js`, `client/app.js`)

- **A third way to send.** Beside an ordinary file and **Show only** there is **Print only**. It is offered
  where every device that is ticked can print what was chosen, and it says so where it cannot.
- **What.** Photos up to 25 MB, texts up to 1 MB, PDFs up to 100 MB; ten at a time and 200 MB in all.
- **On the other device** a row says "Something to print, not to keep". Print opens the browser's own print
  window. What was sent is held in the page's memory, laid out where nobody sees it, and let go once the
  person says it is done, or with the session. No file is made and none can be saved from the page.
- **How it is printed.** Photos, texts and the PDFs of this app's own scanner are printed from the page itself,
  which every browser can. Any other PDF is printed by the browser's own reader in a hidden frame; Chrome,
  Edge and Firefox do that on a computer. A device says which of the two it can: `print-v1`, `print-pdf-v1`.
- **The printer's list of jobs** says "Page" and nothing of what it is.
- **It is no lock.** A print window can make a PDF too, and paper can be copied. The page says so where it
  offers it.

## Everyone Sends to Everyone (`client/circle.js`, `client/app.js`)

- **From a star to a net.** Until now each guest had one connection, to the device that made the room. That
  device can turn this on with a tick under its list of devices. Each guest is asked once, and told what the
  others will see: its name and, where two connect directly, its network address. Every guest that joins in is
  connected with every other one that does. A yes or no counts for as long as the room, and the tick changes it.
- **Introduced over what is checked.** The device that made the room hands each pair a secret of its own, 16
  random bytes, over the connections it has already checked with both, and passes on what the two need to find
  each other: descriptions, addresses and the wish to go through it. The server has no part in it and is told
  nothing of it.
- **A connection like any other.** Two guests check theirs with that secret as two devices do with an invite
  link, agree on keys of their own with the quantum-safe exchange, and show the same security code. Files,
  messages, calls, screens and the shared page go over it as over any other.
- **Where there is no direct way,** or one of the two hides its address, they talk through the device that made
  the room, in the sealed records that are otherwise used with the relay (`PassSocket` stands where the
  WebSocket does). It sees how much passes and when, never what.
- **What the code is for.** Having made the secret, the device in the middle could stand between two guests. So
  each pair has a security code to compare, as always, and it is another one for each pair.
- **On the wire.** Three messages, `circle` in both directions and `pass`, and one new kind of frame, `PASS`
  (8): the pair's id in 16 bytes, the kind in one, and the bytes. A session between two begins with a name of
  its own; whatever belongs to one before it is dropped. What waits for a device that takes it slower than
  another one sends it is at most 64 MiB; beyond that the session ends and begins again.
- **Limits.** A room takes nine devices, so a guest meets at most seven others.
- **A call of several** goes through the device that brought the others together, which is the one that calls,
  no longer always the one that made the room. Somebody who was called can bring another one in, and then two devices
  stand in the middle. Each tells the next how many it has with it (`devicesBy`), and tells it anew whenever somebody
  comes or goes, so all of them read how many can hear them. Who the others are is known only to the device that called
  them; it says "with 2 more devices" in the list there.
- **Two that call everybody at the same moment** end in one call that somebody answers. A call that is already live
  stays, and where neither is, one of the two takes its rings back.
- **Turned off,** or once a guest leaves, those connections end and nothing of them is left.

## Send by Light (`client/light.js`, `client/light-code.js`, `client/light-reader.js`, `client/light-sheet.js`)

- **What.** A text, a document, a small photo; several files go as one zip. At most 2 MB. A large photo is made
  smaller first where the person leaves that ticked. A sealed file can be sent this way like any other, and
  opens in the page that read it.
- **One way only.** The sender never learns which code was missed. After every piece has been shown once, each
  further code is a mixture of about half of them, chosen by its number. Whichever codes a camera misses, about
  as many mixtures make up for them, and it can begin in the middle.
- **Nothing wrong gets through.** Every code ends with a check of its own (CRC-32), and the whole is compared
  with its SHA-256 before it is shown.
- **How fast.** Codes of three sizes, 57, 85 and 117 modules wide, at 8, 10 and 12 a second: 2, 6 and 15 KB a
  second. A tick makes it three a second, for people whom flickering light can make unwell, and the sheet warns
  of it.
- **Its own writer and reader.** A code is drawn in about a millisecond, always with the same mask, module for
  module as the well-known writer in `vendor/` draws it. The reader knows how large the codes are and where the
  last one lay, finds each mark on its own and so reads a code that is tilted, a little soft or grainy, where
  `vendor/jsQR.js` gives up.
- **No network.** Both pages have to be open already; after that neither needs the server. The browsers' tests
  do it with the server stopped and the browser offline.
- **Seen by whoever films it.** Light goes to everybody in the room. The sheet says so, and to seal a secret
  first.

## Other Ways to Call (`client/app.js`, `client/hold-button.js`, `client/room-watch.js`)

- **`call-ways-v1`.** A ring says which way it is: `push` or `room`; without a word it is a call as before. A
  device that does not offer the feature is not offered these two. Its messages may now be as long as the frame
  allows, 65,535 bytes, since the description of a call beside a shared screen has grown past 16 KiB in some
  browsers; to a device from before they are not.
- **Hold to talk.** The others answer once. From then on every microphone is off, and on for as long as the
  button is held with a finger, the mouse, Space or Enter. Whatever takes the press away ends it too: a call
  that comes in, another window, a page out of sight. With a screen reader a click starts it and the next one
  stops it.
- **Watch a room.** It is always begun on the device that stays in the room, so nobody turns on a camera from
  afar. Its sheet points the camera, or leaves it off. The other device is asked, and then sees and hears the
  room; its own microphone is off but for as long as **Hold to speak into the room** is held.
  - *Told when it is loud.* The person sets a mark on the loudness that is shown live. Above it for 0.4 seconds
    within 1.5 is loud, so a door or a cough is not; it is over after eight seconds below it. The one who
    watches hears a sound, and reads when it was. **Silent until then** plays nothing before that.
  - *Dark.* The device in the room has a black screen that shows its note for twelve seconds after a touch.
  - *When something goes wrong.* A break in the connection sounds an alarm at the one who watches, and the room
    is watched again by itself once the connection is back (`again` in the ring). A battery at 20 % or less that is
    not charging, and a camera that sends nothing, each have a line of their own.
  - *Through the relay* it takes ten of the day's messages a second (8.5 from the room and 1.7 back, measured),
    so the 50,000 there are for everybody (Stage 43) last some 80 minutes. The one who watches is told from the
    start to count on an hour at most. Connected directly it costs nothing and ends when somebody ends it.
  - *It is no safety device,* and the sheet, the guide and the terms say so.

## In a Call (`client/disguise.js`, `client/subtitles.js`, `client/small-window.js`)

- **Disguise my voice** keeps how loud each of twenty ranges of tones is, moment by moment, and makes the voice
  anew from a hum and a hiss that belong to nobody. The hum has one pitch for the whole call, between 92 and 168
  Hz, so the melody is gone; the ranges are moved by 12 to 24 %, all up or all down, a little differently all the
  time. Pitch and direction are drawn anew for each call. Nothing of the wave that came in goes out. It can be
  turned on before a call is answered, during one, and for a voice note or a video made here. It runs on the
  device, in an audio worklet, and takes about 2 % of one core and a fiftieth of a second.
- **Subtitles** are written down by the browser, on the device, or not at all. Most browsers send a voice to
  their maker for this, and that way is never taken: the browser is told to stay on the device
  (`processLocally`) and is only asked where it can. In December 2026 that is Chrome on a computer. The language
  is fetched once by the browser, about 300 MB. Each voice has an ear of its own, so each line has its speaker.
  A device that cannot write them down reads those of one that can, sent over the call's sealed messages, and
  only once its person asks for them. The last three lines stay for seven seconds and are gone.
- **Small window.** Chrome, Edge and Firefox on a computer give a page a window that stays on top: the whole call
  goes into it, buttons and all, and comes back when it is closed. Its looks are copied and not fetched, so it
  opens without internet too. Any other browser keeps the picture of the others on top, where there is one. The
  buttons of a headset and of the system mute and hang up (`mediaSession`).
- **Full screen**, where the others' cameras are shown.
- **The panel.** Where a window is low, the picture stands beside the buttons and not above them, and what does
  not fit moves under the buttons, which always stay in sight. Several faces are arranged by the shape of the
  space there really is.

## With Many Devices (`client/app.js`, `client/app.css`)

A room takes nine devices, and all nine of them were put into one at last: a file, a message, a call and everybody's
camera. What was wrong in it is put right.

- **The page speaks of all of them** and not of "the other device": how many it waits for, how many are ready, "Verified
  on 7 of 8 devices", and who has to accept.
- **A full room says so.** "Add a device" reads "The room is full" where it was only grey before.
- **No face is covered** (`arrange` in `client/group-call.js`). One's own picture lay over one of the others in a call of
  several, and over three with eight. The others' pictures are as large as they can be in whatever shape the space has,
  and keep out of the corner where one's own stands. A device that is sent several in one picture gets them laid out the
  same way.
- **A name keeps its line** on a phone: Remove stands in the corner of a device's row, and eight rows take a third less.

## Without a Server (`warmHelpers` in `client/app.js`)

Two devices can connect with no server in reach (Stage 36), and a page keeps no file of its own on the device
(`Cache-Control: no-store`). So whatever is fetched only once it is wanted is missing there.

- **Fetched ahead.** While the connect screen is up, and again with every connection, since a join link shows no such
  screen, the page starts what works beside it: on scans, on codes of light, on Firefox's packets of sound, and the
  clock that gives the beat to calls through the relay and to a watched room. Each is a worker of about 2 MB that
  rests until it is wanted. The clock rests at 0 and is never fetched a second time.
- **The disguise** is an audio worklet, whose file belongs to one `AudioContext` and so cannot be fetched ahead. Where
  it has not come within three seconds the page makes the voice itself, by the same arithmetic, 2,048 samples at a
  time. Until either is there nothing of the voice leaves the device.
- **A watched room** is silent until it gets loud only from the first time the page has listened to it. Without a
  clock it would never get loud, and would be silent for good.

## Put Right on the Way

- **What kind of thing it is, before it arrives** (`client/sender.js`). A row for something to see once is meant to
  say whether a photo, a video, a recording or a text is coming. That word never left the sending device, so every
  row said "A photo to see once" until it was opened, and a video or a recording between 25 and 100 MB was refused
  although up to 100 MB is allowed. It is sent now.
- **Two devices that call each other at the same moment**, each in another way, end in one call that one of the
  two persons answers.
- **A part that did not arrive, in Firefox** (`client/preloader-boot.js`). The message "Atonashi did not load
  completely" (Stage 50) waited for the page's `load` event. With one of the files that `app.js` imports lost,
  Firefox reports that the script failed and may never send that event, so the page stayed as it was, with buttons
  that did nothing. The message now comes with whichever of the two is first.
- **The first word, in a call and in a recording** (`holdSound` and `OutputWatch` in `client/live-relay.js`). On a
  computer with Chrome or Edge what the microphone hears goes through the page, which evens it out. The page's sound
  was tied to the output of the device, although it plays nothing by it, and stood still for as long as that took to
  open, about a second on the computer it was measured on. The others heard nothing until then, and a recording had
  nothing in it. An output that hangs was worse: Chrome does not tell the page, nobody heard this device, and a
  recording stayed empty. Where the browser can do without one the page's sound has no output now.
  - *In steps of 20 ms.* A timer keeps the steps then, and one that comes a whole step late is left out for good. A timer
    on Windows may be 16 ms late. With such timers a quarter of a voice was lost in steps of 10 ms, and nothing in steps
    of 20, on a busy computer either. A voice comes a fiftieth of a second later for it.
  - *The output is watched in a call,* by a sound of its own that plays silence. The call says when nothing comes out of
    this device: at once where the browser tells, after some seconds where the output stands still, which was not told
    before. It takes that back as soon as something does.
- **A steady sound on a weak connection** (`Howl` in `client/howl.js`). A held note, a whistle or a drum loop is as
  much like itself as a howl is. Which of the two it is shows once nothing is played for a moment, and what goes on by
  itself is left alone. But where pieces of it are lost on the way it is less like itself now and then. That was taken
  for its end, so it was turned down anew each time, and now and then it stayed next to nothing for minutes. It is
  left alone now until it has been gone for five seconds, or until something comes round that stands alone, as a
  voice does. A howl is stopped as it was.
- **A camera that is refused or turned off** (`client/capture.js`, `client/scan-sheet.js`, `client/light-sheet.js`,
  `client/room-watch.js`). The four windows with a camera said "try again" and had nothing to press for it: one had to
  close the window, and what light had read by then was lost. The button that each window is there for starts the
  camera again now, right where it stands, and the parts that were read stay.
  - *What stands in place of the picture.* A camera in line, its lens alight while the browser is asked for one, and a
    line across it once there will be none. It was a black bar, a black box or nothing. The stage of each window says
    which it is (`data-state`: `starts`, `on` or `off`), and the styles do the rest.
  - *Back to the pages.* Once "Add a page" was pressed, only one more picture led back to the pages that had been
    scanned, and closing the window lost them. **Close** is **Back** there.
- **A call over whatever is open** (`placeOverAll` in `client/app.js`). An open window, for a scan, a note or light,
  makes the rest of the page unreachable, and the card of a call was part of the rest: it rang and could be neither
  answered nor declined. A screen watched on the whole display hid it as well. The card, its last word and the
  warning before an idle room closes now go into what is on top, and back once that is closed.
  - *Ringing, it lies over the window,* and nothing moves. Once it is answered it stands beside a wide window and at the
    foot of a narrow one, and the window keeps clear of it, so that the buttons of both can be pressed.
  - *A press that was meant for something else* does not answer, which would turn the microphone on: for its first 0.6
    seconds the card takes none. It stands above the keyboard of a phone.
  - *The camera's window gives way* to a call that is answered. What was being recorded is kept as far as it went.
  - *A room that is begun while a call rings* declines that call and begins. Before, the call was declined, no room
    began, and the camera stayed on.
- **The last word of a call** (`tellCallOver`). When the other device hung up, did not answer or was lost, the card was
  gone in an instant, and why stood in the list far down the page. It now says so in its place for eight seconds, and
  how long the call was, to whoever did not end it. A missed one says who called and until when it rang, and stays until it is put away. It is
  in the memory of the page like everything else, and leaving the room or a Quick exit takes it along.
- **What arrives behind a window** (`setAwaited` in `client/app.js`). Files to accept, a message, an invitation, a device
  nearby that asks and that the other device left: all of it stood on the page behind an open window, unseen until that
  was closed, and a device nearby gives up after 30 seconds. Each is told over the window now, in the card that has a
  call's last word: what it is, and that it waits on the page. Nothing closes the window but the person, as something may
  be begun in it. A device nearby that asks also counts as an arrival in a tab behind others.
- **While it records** the screen stays on, as it does for a file and in a call, and the camera cannot be changed,
  which had thrown the recording away without a word. As soon as a camera is off, the screen may go dark again.
- **What a grey button waits for** (`client/words-box.js`, `client/scan-sheet.js`). With the last of its words misspelt a
  sealed note or file could not be opened and nothing said why: a last word was left alone as one still being typed. It
  is named now as soon as it cannot become one of the list, "not complete yet" while it can, and Enter says how many
  words there are when some are missing. Done waits for corners that make a page, and says so.
- **A suite that ends early says so.** Where a test left nothing behind that Node waits for, the runner ended in
  the middle and reported success. Both runners now count as failed until they have come to their end.

## What a Browser Keeps by Itself (`client/index.html`, `client/app.js`, `scripts/zero-memory-scan.cjs`)

Atonashi has never stored anything in the browser. The browser does it on its own unless it is told not to. So words
were typed into every field, every tick was changed and files were chosen in Chrome and in Firefox, each with an
ordinary profile, and the profiles were searched on the disk afterwards.

- **What was found.** Chrome had kept what was typed into the activity search among its suggestions, even after a Quick
  exit, and in its files for opening a tab again the servers typed under Advanced and the names and folders of chosen
  files. Firefox had kept what was ticked. Nothing of it is there any more.
- **One form that says no.** A field of one line refuses for itself (`autocomplete="off"`). Every other control belongs
  to the form `nothing-kept`, which refuses for all of them: Safari asks the form of a text area or a list and no other,
  and Firefox does so for a tick or a file. The form can send nothing: it has no button, Enter does not send it, and the
  page's policy forbids it as well.
- **A tick says what is so.** At Back, or in a tab opened again, Chrome's and Safari's engines ticked what had been
  ticked before, and the app did not know of it. **Hide my address** stood there on a page that did not hide it. A page
  opened again starts afresh now, in every engine.
- **The passphrase is not a password.** Chrome took it for one, as its field was a password field, and offered to save
  it: the key for that stood in the address bar, on the blank page after a Quick exit too. It is a text field now that
  the page covers itself (`-webkit-text-security`), with the same dots and the same **Show**.
- **No spelling service reads along.** Chrome's enhanced check and the Editor in Edge send what is typed to a server of
  their maker where they are turned on. No field asks for a check any more, those for messages and for light included.
- **What stays the browser's own** is its history, where the link of an opened invite or a sealed note stands, its list
  of downloads, and in Chrome the folder that was picked last. The Privacy page, the guide and the limits on the
  landing page say so. A whole session by join code, with a message each way, a file and words on a shared page, was
  looked for in the profiles of both devices: nothing of it is there, the code included.

## On a Small Screen (`client/app.js`, `client/app.css`, `client/index.html`)

- **Whoever presses a button sees what comes of it.** The page is long on a phone, and the result of a press was
  often a screen or two above or below it. Four things put that right:
  - A new step begins at its beginning. When other cards take the place of the ones before, the page goes to its top
    (`showBeginning`), or to the card with the code where the code would otherwise not be whole. Whoever reads
    under Advanced is left there.
  - What comes next comes into view, whole: a QR code or a camera under its button, Send once something is chosen
    (`bringIntoView`), and the row of what has just been sent (`followSent`), unless the top of the page is in view and
    tells of it. A device that is added has its code above its button, and the page goes there.
  - The button itself says "Copied" or "Sent" for two seconds, and gets no narrower meanwhile (`button-answer.js`). It
    says "Copied" only when the text is on the clipboard.
  - What stands in the way is said where the press was: under Send until something else is chosen or ticked, in the box
    for files, under the buttons for calls and screens, under the tick for pop-ups. A notice at the top of the page is
    named by the button at the foot of the screen, like anything that arrives out of sight. Over the shared page it
    waits until that is hidden, as nothing may lie where somebody draws.
- **A button stays under the finger.** One that is switched on and off keeps the room of both its words (`wordsFor`, and
  `data-room` in the page), in every language, so that its row never breaks anew. Before, "Show my screen" slid away on
  a phone as it was pressed and "Watch a room" came to lie in its place, and in a call on a computer each "Mute" gave
  the window another line. "Stop showing" is that short for the same reason. The head of the card with the security code
  is the same open and shut.
- **Pressed twice, it comes to the same as once.** Many people press twice out of habit, and by then something else may
  be under the finger: on a phone "Hang up" lay where "Answer" had been. A second press in the same place within half
  a second does not press what has come there (`guardSecondPress`). A neighbour pressed quickly, a tick pressed
  through its words and the keyboard are left alone.
- **Nothing stays lit, and nothing zooms.** A button is lit under a pointer, and under a finger only while it presses
  (`--lit`, with every hover rule inside `@media (hover: hover)`): a phone kept the last one pressed lit until the next
  touch. Every field has letters of 16px, since an iPhone zooms into the whole page at the first tap on a field with
  smaller ones, and two quick taps on a control do not zoom either (`touch-action: manipulation`). Zooming with two
  fingers, and with two taps on text, stays as it is.
- **A call beside the shared page takes one line of buttons.** Every phone has two cameras, and with **Switch camera**
  its buttons stood in three lines: upright the page kept 15 % of the screen, and with the phone held sideways the call
  lay on **Undo** and **More**. Beside the page or a screen, Switch camera is under the call's own **More** now, a longer word
  takes two lines in its button, and the page has 31 % (at 390 by 664).
- **From the question to its answers.** On a phone the cards stand below each other, and once two devices were
  connected the button for files was more than two screens under the question "Who is sending?". Three buttons stand
  right under the question there: Send, Receive and Live.
- **The card with the security code** gets short once the code is checked, on every screen. The code and what was
  checked stay; the four words, the note about quantum computers and the scan are under Details.
- **The windows.** Title and Close stay in one place from step to step and the main button stays in sight at the bottom.
  A picture gets the height that the rest of its window leaves it (`--rest`, `--picture`), so that no button lies over
  it. On a phone held sideways the picture has one side of the window from top to bottom and everything else the other.
- **What a button at the bottom could hide** is kept above it when it takes the focus. That is a margin on what is
  focused (`scroll-margin-bottom`) and not one of the window (`scroll-padding`): with that one, Safari's engine scrolls
  the whole window as soon as the button at the bottom takes the focus itself.
- **Choices beside each other** stand closer together on a narrow phone, so that three of them still fit in one row.
- **One face for the name and every heading,** Sora, in the app and on the Privacy page and the Terms as on the landing
  page. It is asked for on every visit, so that no heading changes its face before the reader's eyes.

## The Line Between the Devices (`client/thread.js`, `client/marks.js`, `client/app.js`, `client/app.css`)

- **One drawing for the page.** The app's mark is two devices and the line between them. The head of the dashboard is
  that mark, drawn as it is at this moment. This device has the accent's colour and the other one mint, there and
  everywhere else on the page. The four steps are points on the line now, with their words under them.
- **It grows as the two come together.** It comes out of this device when a room opens, the other half comes to meet it,
  and once both have proved themselves it is one line in full. A device in dashes is still to come. When a connection
  breaks, the two halves part, and the one that is looked for keeps its name. A small square in the middle is a relay.
- **Only what happens moves.** What is sent runs along the line, faster and closer together the more a second it is
  (`pace`). A message crosses once. What is paused stands where it is, and only the ring of a call still crosses. The
  screen of a device lights up as something reaches it. With nothing on its way no frame is asked for.
- **A voice swings it,** from its own side and as loud as it is. It is measured on the device that sends or plays it,
  sixty times a second, and kept for as long as it takes to cross the line. Where the page plays no sound of its own, as
  on an iPhone, the browser's statistics of the connection say how loud the two are. Nothing of this is sent. In a
  silent call the line is at rest, and listened to eight times a second. In the small window that window draws it, as a
  page out of sight draws nothing. A voice note is recorded in front of the same line, from the moment the microphone is
  on: whoever speaks sees that they are heard. On an iPhone it is left out, since the page does not touch the sound of
  one unless it has to.
- **Nearby devices are drawn there** and asked there. Both sides are told in the same place, in the box that takes the
  place of the page's advice: the one that asks has **Cancel**, and what came of it is said under it. On a phone several
  are drawn as one, "3 nearby", and a press leads to their list.
- **Fifteen drawings** out of the same parts stand on the cards and the buttons (`data-mark`). Each plays once as it comes
  into view, and again when it is pointed at, reached with the keyboard or pressed. The words are beside them, so a
  screen reader is told nothing of them. One more, a camera, stands in the windows that wait for a picture.
- **A state is a word** in its colour, with a dot or a tick, where it used to be a pill.
- **What cannot be used yet is grey and can be read** (`--off`), a quiet button and a red one as well: 4.5:1 in the dark theme
  and 4.1:1 in the light one, where it was 2.7:1. Every kind of button goes from grey to usable in the same 0.15 s. A nearby
  device that was asked is not grey, since it is being waited for. A progress bar has the name of its file for a screen
  reader, and a QR code says what it is for.
- **An offer names each file in full.** A long name lost its end on a phone, and with it what kind of file is about to come.
- **The first screen in the order of need:** start a room, join one, the devices nearby, then the rest.
- **Less motion** leaves the line and the finished drawings, and what is folded opens at once. In the high contrast of a
  system every part of them is there.

## Languages

Every new text has its Hindi, 2,651 in all. A physical room is कमरा, the app's room stays रूम. A small window of its
own is translated like the page (`translateIn` in `client/i18n.js`).

## The Landing Page

- Six new pictures: a walkie-talkie, a room at night, a voice that is disguised, a paper that is scanned, a sheet that
  is printed and not kept, and codes that go from a screen to a camera. Ten in all, in rows of the same height, each
  drawn once it is in sight and ending in a finished state.
- **Everything it does** (`src/everything.js`, `EverythingSection.jsx`): 66 things in six groups, by name and in a few
  words, each group on a line with a device at each end. Each of them leads to its entry in the guide, which opens there
  and is marked for three seconds. The address stays as it is, so the browser's history gets no entry of it; opened in a
  tab of its own, the page begins at that entry.
- The comparison's own twelve questions and the date they were checked are as they were. Under them stand the same 66
  names, from the same list, where a part of them stood before.
- The guide has two more chapters, "Sending by light" and "On the screen", new items and four new answers to "What if". The privacy
  section says of every new feature what it leaves behind, and has six new limits.
- On a phone the longest lists show three of their entries and a button for the rest (`src/useFold.js`), and the page
  is a fifth shorter. The HTML as served has them all.
- The Privacy page and the Terms say what changed, dated 30 December 2026.

## Known Limits Left Open

- **A disguised voice is much harder to recognise, not impossible.** How somebody speaks, their accent and their
  words are still theirs. A program that knows voices found the right one of 40 people 15 times in 100, where guessing
  finds two or three; told how far the ranges had been moved it found 43. It also costs the listener something: about
  one word in ten was misheard, where it was one in twenty before.
- Subtitles need one device in the call with Chrome on a computer.
- Whoever films a screen that sends by light can read it, unless it was sealed first. The sender cannot know whether
  it arrived; the other person says so.
- Whoever prints can keep the paper, and a print window can make a PDF.
- The device that made a room sees how much two guests pass through it, and when. It could stand between them; their
  security code shows whether it does.
- Guests that joined in know each other's name and maybe address for as long as the room lasts.
- A watched room depends on two pages that stay open, a battery and a network, and through the relay on what
  that may carry in a day.
- A phone, and Safari, keep only the picture in a small window, without the call's buttons.
- A paper cannot be found where it cannot be told from what it lies on; its corners can then be set by hand.
- A held note on a connection that loses pieces of it several times a second can still be soft for a minute at times.

## What Is Checked

- New unit tests, one file for each part: `scan`, `print-only`, `circle`, `light`, `helper`, `hold-button`,
  `button-answer`, `room-watch`, `disguise`, `subtitles`, `small-window`, `thread` and `marks` (`client/test/*.test.js`); each says at
  its top what it covers. The photos of papers are made by a camera whose every corner is known, and the codes of light are compared
  module for module with the well-known writer's.
- `e2e/webrtc-app.e2e.cjs`: `scan` (a paper laid down, the next one, blacked out, closed at the second asking),
  `print-only` (a photo, a text, a scan and a PDF on paper, nothing of them on the screen or left behind), `light`
  (text, photo, zip and a sealed file from one page's screen into the other's camera), `circle` and `circle-through`
  (three devices that send, write and talk to each other, directly and through the one that made the room, through a
  broken connection, a guest that leaves and the end of it), `hold-to-talk`, `watch-room` and `watch-room-relay` (loud,
  a low battery, a break with its alarm, two that watch), `call-extras` (disguised, subtitles, the small window, the
  full screen) and `call-ways` (calls that cross, and an older device that is called as before). `thread` compares what is
  drawn on the line from one look to the next: it moves while a message, a file or a voice crosses it, runs from the one
  who sends to the other on both screens, and is still when nothing goes, when it is paused, when nobody speaks and with
  less motion. `nearby`, `several-devices` and `relay-fallback` look at it too. `full-room` has nine devices: a tenth is
  turned away, a file with its fingerprints and a message go to all eight, everybody is heard and nobody hears
  themselves, no face is covered, and with everyone connected to everyone a guest writes to all. `call-circle` counts who hears
  whom when a guest brings another one in, and has two call everybody at once. `capture-and-tools` records a video as well,
  and a voice note while the output of the device stands still, and what is heard in both is as long as they were
  recorded. `call-trouble` has an output that stands still and goes on again, and `call`, `light` and `capture-and-tools`
  look whether the screen is kept on for as long as it takes, and no longer. In `capture-and-tools`, `scan`, `light` and
  `watch-room` the camera is refused, turned on, turned off in the middle and turned on again, each time by the window's
  own button; a sealed file that is half read by then arrives whole. A voice note swings its line. `call-over` has a
  call declined, given up, unanswered and ended by the other device, and reads what is said of it and for how long. It
  rings over an open window and over a screen on the whole display, is answered there, goes on beside the window with
  and without a camera and back on the page, takes no press in its first moment, and ends a recording that is kept. A
  message and files that arrive behind a window are told over it, and in `nearby` a device that asks.
- `e2e/cross-browser.e2e.cjs`: in every pairing of Chromium, Firefox and WebKit, directly and through Atonashi's
  relay, a walkie-talkie heard only while its button is held, a room that is watched and spoken into, and a call that
  rings over an open window, is seen and heard beside it, and still is once the window is closed. In rooms of
  three with each of them in the middle, the two guests are brought together, directly and through that one, and a
  file goes both ways between them.
- `e2e/offline.e2e.cjs`: with the server stopped, in every pairing of the three, a paper is scanned, a room is watched
  until it gets loud there, and somebody calls with a disguised voice.
- `e2e/mobile-layout.e2e.cjs`: the start page with its new card, the new sheets, and each kind of call in sixteen
  windows, in English and in Hindi: beside the shared page, by itself, and with what More holds. Every button can be
  reached, the ones to hold and to end a call are in sight without scrolling, and nothing lies on anything else. The
  windows with a picture (a scan, the camera, the editor, light, a watched room) in seven sizes, step by step: the title
  stays where it is, the main button is in sight and nothing lies on the picture. With the camera refused, the button
  that asks again is in sight in each of them, and a camera is drawn in the middle of where the picture would be. Over the
  editor, a scan, a note and light a call rings, goes on with a face and is missed, in the same seven sizes: its buttons and
  the window's are all in sight. At three sizes, every button from the
  first to the last step is pressed where it just comes into the window from below, and pressed twice unless it is
  switched on and off. What it leads to has to be in the window then, whole, and a file or a message has to go once: the
  version before this one failed that check in about twenty places. With animations off as well as on, no word of the
  landing page is cut off, at four widths. Every name of the overview has its entry in the guide, the comparison has the
  same names, and one that is pressed, or opened in its own tab, ends at its entry with the address as it was. And both
  pages are drawn out from 320 to 1,500 pixels, 24 at a time, in both languages: the landing page with all of its guide
  open, the dashboard before a device is there, while it is waited for, and with one. Nothing sticks out, no two things
  lie on each other, and from a large phone on every button says what it does in one line.
- The phones in the layout gate have two cameras, as every phone has, and one of them has the height that a browser's
  own bars leave. The page has to keep a fifth of the window beside a call. In every step that is measured, each field
  has letters of 16px or more and no control zooms at two quick taps.
- Every button that is switched on and off was measured at 28 widths from 320 to 1920 pixels, in English and in Hindi:
  neither it nor what lies beside it moves.
- `e2e/cross-browser.e2e.cjs`, in each engine before the pairings: a window stays where it is as its buttons take the
  focus, and all 84 controls are changed, the page is left, and with Back each is as it was at the start. The page before
  this stage fails that in Chromium and WebKit.
- `npm run scan` fails for a control that a browser would keep, for a password field, and for a field that asks to have
  its spelling checked.
- The disguise was measured outside the browser, on 120 public recordings of 40 people (LibriSpeech, dev-clean) with a
  recent program that knows voices and one that writes speech down. Two people who both use it are told apart hardly
  better than by chance.
- Subtitles were tried in Chrome 149 itself, with speech it had not heard before, since the browser that the tests run
  in has none.
- The page's sound without an output was compared in Chrome 149 with one that has it: breaks in a steady tone, calm and
  busy, with timers in steps of 8 and of 15.6 ms as Windows has them, and through a real connection. Then two of them
  called each other, each on a sound server of its own, and one server was frozen, let go on and killed: the other
  device heard this one all the time.
- The control that keeps two devices in one room from howling was measured outside the browser, before and after. Of 84
  minutes of voices with pieces lost on the way nothing was turned down to half. Seven hours of held notes that tremble
  were below half for 2.8 percent of the time, where it was 5.8, and never for longer than 85 seconds, where it was more
  than five minutes. In 324 made-up rooms, and in 324 with a whistle or a drum loop before the voice, a howl lasts as
  long as before.
- **Not tried here,** as this computer has no phone: the camera and the light of a real phone, a print from Safari or
  from a phone, and the small picture on a phone. Nor were Windows and macOS themselves; of Windows only the timers were
  copied, for the page's sound.
