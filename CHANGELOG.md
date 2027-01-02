# Changes

Newest first. Until 27 December 2026 the app was called Ephera.

## 3 January 2027

- The page can be used sooner: its files are fetched side by side, and three large parts that nobody needs at once follow when it has started.
- The app's code, one file of 19,000 lines until now, is a file for each part.
- Fixed: two devices with the same passphrase were, in rare cases, told that it does not match. Chrome can lose the first thing that is said on a new connection. The device that was called now waits until it has heard the other one.
- Fixed: on a busy device, the page could decide too early that its browser makes no quantum-safe keys. It then went without them, without the shared page and without the check of an invite link until it was opened again.
- Fixed: the row of a small file sometimes never said **Same on both devices**, although the file was the same.

## 2 January 2027

- The activity list and the transfer log under **Advanced** say what happened in plain sentences, in English and in Hindi. On a phone, each entry stands with its own time.
- Code that nothing used is gone, and the documents are short enough to be read.
- Fixed: on a computer, a gap stood open above **Live** while a room waited for the other device.

## 1 January 2027

- **A call goes on after a break.** When the connection drops, the call waits for up to a minute and picks up by itself, also over the relay.
- **No address names a room any more.** Everything an invite link says stands behind the `#`, which browsers never send, and a connection over the relay is not named in an address either. Links from before still work.
- An invite followed on a page that is already open starts that page afresh.
- A new join code never begins like one that was replaced.
- Fixed: a call ended in the moment it was answered could keep every later call and screen from coming about.
- Fixed: in Safari, a room being watched stayed silent after a break until somebody pressed something.

## 30 December 2026

- **Everyone sends to everyone.** In a room of several, guests can connect with each other too, if each of them agrees.
- **Scan a paper** into a PDF that says nothing about who made it.
- **Print only.** The other side can print what you send and gets no file.
- **Send by light.** One screen flashes, the other device's camera reads. No Wi-Fi, no Bluetooth, no cable.
- **Hold to talk**, **Watch a room**, **Disguise my voice**, and **subtitles** that are written on the device.
- A call can move into a small window that stays on top, and the buttons of a headset work.
- **Sealed notes end** after a day, a week or a month, whichever you choose.
- The top of the dashboard draws the devices and the line between them as they are at that moment.
- The browser is told to keep nothing that is typed, ticked or chosen, and gets no reason to ask Google or Microsoft about the page.
- Everything two connected devices can do also works with no server in reach.
- Fixed: on a phone, what a press did was often out of sight; a call could not be answered while another window was open; the first word of a call could be lost while a headset woke up.

## 27 December 2026

- **Ephera is now Atonashi**, at https://atonashi.pages.dev. The old addresses lead here, and links and sealed files from before still open.
- **Write and draw on one page**, together, during a call or without one.
- The seven words of a sealed file or note can be split among three people, any two of whom can open it.
- The first file no longer stands still at the start, and a message no longer waits behind a file.
- A phone that changes from Wi-Fi to mobile data carries on in the middle of a file.
- A row shows what has arrived and not what was handed over.
- Two devices in one room no longer howl, a call says what is wrong with it, and Chrome no longer turns the computer's microphone down.
- Fixed: one crafted message could stop a server running on Node.

## 26 December 2026

- A new landing page, "Nobody in between.", with an example that shows files, messages, a call and a screen, and a comparison that asks eleven questions.
- A page that did not load completely says so instead of standing there with dead buttons.

## 25 December 2026

- **Calls and screens work on strict networks**, through the relay, sealed by the devices.
- **Calls of several people.**
- In Chrome and Edge a screen is shown with its sound.
- Every packet of sound has the same size, so its size no longer tells what is said.

## 24 December 2026

- Messages, calls and screens have a card of their own, **Live**.
- A phone that cannot show its screen live can send a recording of it.
- A warm light theme.

## 23 December 2026

- **Talk live**, by voice and with video.
- **Show my screen**, from a computer.
- **Sealed files and notes**, for somebody who is not there now: locked with seven words, with no server involved.
- **Show only** takes videos, recordings and texts as well as photos.
- It works in Tor Browser, and wherever WebRTC is turned off.

## 20 December 2026

- Privacy and Terms, in plain words.

## 19 December 2026

- **Atonashi's own relay**, for devices that cannot reach each other directly. It passes on sealed pieces and keeps none.
- **Hindi**, all of it.
- **Pause**, a speed limit, and a whole batch as one zip.
- **Camera or voice**, **Black out or crop**, **Hide file names**, a security code in four words, and a quick exit.
- Light or dark, as the device is set.

## 17 and 18 December 2026

- **Quantum-safe keys**: ML-KEM-768 together with X25519.
- **Fingerprints.** Both screens show the same SHA-256 for a file that arrived untouched.
- **Invite links a server cannot fake**, and a security code that can be checked by camera.
- **Hide my address.**
- Names, devices, times and the history of edits are taken out of photos, videos, PDFs and Office files.
- **Show only** and **Read once**, a page that clears itself after ten minutes, and a warning for files that are not what their names say.

## 16 December 2026

- **Nearby devices**, messages, speed and time left.
- **Accept or decline** each batch, and **join codes** to read out.
- **Several devices** in one room.
- **Connect without internet**, by showing each other a QR code.
- Photos and videos lose the place where they were taken.
- The site moved to Cloudflare, and a public job compares it with this repository.

## 28 November 2026

- **A transfer continues after a break** from where it stopped, and the screen stays on while it runs.
- One line shows how far the whole batch has come.
- A new landing page that search engines can read, and Atonashi can be installed as an app.
- All rights reserved: the terms are in `LICENSE`.

## 27 November 2026

- **Every browser can receive.** Where a browser cannot write into a folder, files arrive as downloads.
- The dashboard was rebuilt around one question: what comes next.
- A host keeps its room when somebody drops out.
- Fixed after two reviews, among others:
  - the description of a file and its receipt were sealed under the same nonce;
  - one request could stop the server, and so could one frame on a refused socket;
  - "Verified" could be faked by sending a proof back;
  - a file could be cut short and still count as delivered;
  - a recorded transfer could be played back;
  - a receiver slower than the sender lost the transfer.

## February and March 2026

- The first versions: files from one browser to another, in pieces, sealed with a passphrase; rooms with a key and an owner; tests with two real browsers.
