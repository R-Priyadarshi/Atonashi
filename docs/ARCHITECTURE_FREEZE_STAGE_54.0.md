# ARCHITECTURE FREEZE: STAGE 54.0

Stage 54.0 is declared frozen.

## What Stage 54 Changes

Each of the 66 things the landing page names was held against `ZERO_MEMORY_MANIFESTO.md`, and so was what a browser does
with the page without being asked. One feature broke a rule, and in four ways a browser could tell somebody else about the
page.

- **A sealed note ends** after a day, a week or a month. Its link was the only one without an end.
- **The browser is given no reason to tell anybody**: Google what the fields of the page are for, Cloudflare which
  connections failed, Microsoft what is typed, or a translator what a file is called.
- **Privacy says what a page cannot prevent.**

The rooms, the relay and what devices say to each other are those of Stage 53. Every answer carries two more headers. The
site's own `_worker.js` puts them on the answers of the rooms as well, so only the files are deployed. Nothing new is
stored anywhere.

## A Note Ends (`client/sealed-note.js`, `client/note-sheet.js`)

- **The choice.** A day, a week or a month; a week unless another one is ticked. There is none without an end, and
  `sealNote` refuses any other number of days (`NOTE_DAYS`).
- **Where the end stands.** In the link, as whole hours since 1970, in three bytes after the salt (version 2 of the format).
  The time chosen is counted from the next full hour, so nobody gets less than was promised. The first 21 bytes are sealed
  in with the note, and one whose end was moved does not open. The longest note takes 1,415 characters of its link, four more
  than before.
- **What the page says.** Until when, under the link once it is made and above the words where it is opened: in the reader's
  own time, written the way their device writes a date in the language on show (`dateText`, `timeText` in `client/i18n.js`).
- **Refused before the words.** A link that has ended says so as soon as it is there. If it opened the page, nothing is left
  to type, and the focus is on **Close**. If it was pasted, what is wrong with it stays on the screen while words are typed.
  The same now goes for a link that was cut short, for one of a newer version and for one that is no note.
- **A rule and no lock.** The clock is that of the device that opens the note. No server could take a link back, since none
  knows of it, and whoever has the link and the words can turn the clock back or use a program of their own. The page says
  so under each link it makes; so do the guide, Privacy and the threat model.
- **What the link tells a stranger.** The size it was padded to, as before, and now the hour in which it ends.
- **Notes from before** have no end in them. They open until 31 January 2027 (`OLD_NOTES_END`), a month after the last one
  could be made. A page from before this stage says of a new link that a newer Atonashi made it, and asks to be loaded again.

## Nobody Told by the Browser (`client/index.html`, `server/security-headers.js`)

- **Google, about the fields.** Chrome offers to fill in forms, and asks a server of Google's what the fields are for: on
  every site that has some, with a number for each form and each field, and nothing that was typed. It does so for fields
  without a form as well. It does not for a search, which it knows by the address of the form. So every control belongs to a
  hidden form with the address `/search`, those made by a script too: ticks, choices and lists to `nothing-kept`, and each
  field to type in to one of its own (`alone-<its id>`). Without that address, or with a field outside a form, Chrome asks.
- **Alone, because the rule is about to change.** Chrome's newest source (version 162, read on 30 December 2026) holds a
  stricter one, not switched on yet: a form counts as a search only while it has no more than one field to type in. All the
  fields in one form would have been quiet today and asked about then.
- **None of these forms is ever sent.** By the rules of HTML, Enter in a field that is alone in its form sends the form. It
  would go nowhere (`method="dialog"` outside a dialog, and `form-action 'none'` in the security policy), but a browser
  takes note of a form that was sent and may keep what was in it. So the page takes Enter for itself (`client/app.js`), in
  every field, as was tried in Chrome, Firefox and WebKit. Even without that, words that were typed and entered were in no
  file of an ordinary Chrome or Firefox afterwards.
- **And Enter does what the key says.** On a phone the keyboard has a key for it. Chrome on Android used to go on to the
  next field with it, but it looks for that in the same form and finds none there now. So the page does it, in every
  browser: Next leads from a link that is good to its words, and from the room's ID to its key. Where the key says Done or
  Search it puts the keyboard away, which Chrome on Android leaves standing over half of the page, and over what is wrong
  with a link. Go is what it was. On a computer a field keeps the focus, but for Next.
- **Cloudflare, about failed connections.** To every answer it adds `Report-To` and `NEL`, by which Chrome and what is built
  on it report each connection to the site that fails, and remember to do so for a week. An answer that has the two itself
  is left as it is. Every one has them now, with nought days, which takes back what a browser was told before. It was tried
  at the test address with an ordinary Chrome 149: it remembered the rule after a visit with the headers as they were, and
  after one visit to this stage it did not.
- **Microsoft, about what is typed.** Edge can send what is typed to have the next words suggested, and leaves a page alone
  that says `writingsuggestions="false"`. It is said once, for the whole page.
- **A translator, about names.** A browser that translates a page may send its text to its maker, as Chrome does. What
  people send was marked `translate="no"` before. A sentence that names a file, a folder or a link was not: the log, the
  history of transfers, the line under Send, the outcome of a transfer, the window for sealed files. It has the class
  `notranslate` now, which the translators of Chrome and Firefox leave out, while the app's own Hindi is put in as before.

## What a Page Cannot Prevent (`client/privacy.html`)

- For a program that is saved Chrome can send Google its name, its size and its SHA-256, whether it was downloaded or
  written into a folder. Only its owner can turn that off, under Safe Browsing.
- What a page holds in memory a browser may move to temporary files of its own, Chrome on Android from a hundredth of the
  device's memory on. They go once the page lets go of the file, or with the tab.

## Found by the Tests of This Stage

- **Nothing moves under a pointer.** The buttons of the landing page and the choices of how to receive rose by a pixel under
  one. On their lowest row of pixels that took them away from under it, so they dropped back and rose again, in every
  frame, for as long as it lay there; so in Chrome and Edge, which look by themselves what is under a pointer at rest. They
  light up, as all the others do, and stay where they are.
- **A press on the edge is heard.** A button gives way to a press, by a pixel and a little of its size. On its outermost
  pixels the pointer then lay beside it when it was let go, and no browser makes a click of that. While it is pressed an
  unseen area keeps the place it had (`.btn:active::before` in `client/app.css`, and the same on the landing page).
- **Choosing a file is use.** A page that nobody uses for ten minutes warns and clears itself. A file chosen in the
  computer's own window, one dropped on the page, and what a screen reader or a voice presses and writes, come without a
  pointer and without a key, and did not count (`markUse` in `client/app.js`).

## Known Limits Left Open

- The end of a note is as good as the clock of the device that opens it.
- Edge is not on this computer, so what it does with the page was read and not seen. The same goes for the keyboard of a
  real phone, whose keys were read in the sources of Chrome, Firefox and WebKit.
- The old addresses, which only send visitors on to the new one, still have Cloudflare's two headers.
- Chrome speaks to Google on its own account as well, for its updates and its lists of dangerous sites. That is the same with
  every page and with none.

## What Is Checked

- `client/test/sealed-note.test.js`: each choice ends on the hour it should, opens until then and not after, and is
  refused without its words; an end moved by a single bit does not open; no other number of days is taken; notes from
  before open until their day. `client/test/i18n.test.js`: a date as devices in five settings write it.
- `e2e/webrtc-app.e2e.cjs`, `sealed-note`: a day chosen and shown on both sides, a note that has ended followed as a link
  and pasted, one that was cut short and something that is no note, each told at once and while words are typed; an end that
  was moved, and a month's note opened.
- `e2e/mobile-layout.e2e.cjs`: the window while a note is typed, sealed, opened and over, at every width and in Hindi. In
  every step that is measured, each control has a form that Chrome takes for a search, by today's rule and by the new one.
  And whom Chrome speaks to because of the page, read in its own log of the network: nobody but the site. The same visit
  with ordinary forms is made beside it, and there Google is asked. Enter, with a finger and without, does what the key
  says in every field, and sends no form.
- `e2e/cross-browser.e2e.cjs`: a note's link pasted, and the note opened, with nothing pressed but Enter, in Chromium,
  Firefox, WebKit and a Firefox set up as Tor Browser is.
- `runUnderAPointer` in the same file: no rule for a pointer alone changes a place or a size, on the landing page and on the
  dashboard, and each button that shows hears a press on its outermost pixels. With the styles of before it finds both.
- `e2e/webrtc-app.e2e.cjs`, `forget`: the warning goes when a file is chosen, and once the page is cleared the names of
  files that were sent or only chosen are nowhere on it.
- `npm run scan` fails for a control outside a form, one made by a script included, for a field to type in that is not alone
  in its own, for a form with another address, and for a page that does not say what Edge asks for.
- `scripts/lang-check.cjs` also fails for a text with somebody's file name or link in it that a browser's translator would
  read. On the version before it finds 87 of them in three scenarios.
- `cloudflare/test/worker.test.cjs`: both headers on the answer that opens a socket, to which Pages adds none of the
  site's own.
- `npm run verify:live` compares both with what a deployed commit says, every hour on GitHub.
