# What must stay true

These rules hold in every version. Most have a test that fails when one is broken; the others are for whoever reads the change. Moving one is a decision and not a detail: say so in the commit, and check it against the [manifesto](../ZERO_MEMORY_MANIFESTO.md) first.

## Nothing is kept

- No browser storage, no service worker, no cache, no storage of Cloudflare, no file written by the server, no log. `npm run scan` fails on any of them.
- A transfer passes through in pieces, in a fixed amount of memory. The one exception is download mode, which the receiver chooses. It keeps to one budget for all files and refuses what does not fit before any of it is held.
- Everything held for later has a limit in size or number and a moment when it goes: after a set time, when the session ends, when the page closes.
- Every control refuses to be remembered by the browser. None is a password field, and none asks for a spelling check or suggested words.
- A page opened again, with Back or in a restored tab, starts as a new one.
- Nothing lasts without an end: a code works once, a room ends with its people, a note after a month at most.

## What a server may know

- Through the rooms go descriptions and addresses of a connection, readiness and capabilities. Nothing about a file, a message or a person goes there, and no hint of it.
- No address names a room or a connection. Everything a link says is behind the `#`. No socket has a query; a ticket for the relay goes among its protocols.
- Only the room number of a join code reaches the server. The link's secret, the passphrase and the code's other digits never do.
- The relay gets sealed records, passes them on between the two holders of one session's tickets, and keeps none.
- An IP address is never told to another visitor by the server.
- The page loads nothing from another site, and gives the browser nothing to ask others about: every control sits in a form that looks like a search, and what people send is marked as not to be translated.

## Connections

- Nothing is sent before the other device has passed its check: passphrase, link secret or join code. Two devices that disagree send nothing.
- Every key comes from both devices' fresh nonces. It belongs to one connection, one direction and one transfer.
- No nonce is used twice under a key, in either direction. Chunks, the receipt and the description each have numbers of their own.
- Between two devices that can, no key is made without the ML-KEM-768 and X25519 secret, and no connection is made before the browser has said whether it can. With an older device nothing claims to be quantum-safe.
- The device that was called says nothing until it has heard the other one. Chrome can lose what is sent on such a connection in its first moment. A connection that ends before that first word was open all the same: the device stays in the room and waits for the next offer.
- Codes and link secrets are checked with CPace, bound to both certificates and both greetings. A mismatch ends the session on both screens.
- "Directly" and "through a relay" are said only when the connection's own statistics show it.
- With **Hide my address** on, no connection is made without a relay and no STUN server is asked.
- A connection that breaks keeps its room and is offered again for two minutes. Losing the server does not end a connection between two devices.
- A device gone without a word is noticed after three seconds of silence. One that leaves on purpose says so.
- Whatever an older version can do, two versions can do together. New abilities are announced as capabilities and used only when both sides have them.

## Files

- Nothing of a batch goes before it is accepted, and only the files on the accepted list get in.
- A file is whole or absent: nothing is kept unless the bytes that arrived are as many as announced. "Delivered" needs the receiver's receipt.
- A continued transfer starts at what the receiver confirmed, never at what was only sent. It goes to the same device only, as a new transfer under a new key.
- No file is ever written over, and no name leads out of the chosen folder. What a failed transfer made is removed again.
- A row, its speed and the time left count what the other device has confirmed.
- Confirmations are not trusted. They open the window for what was sent, never for more, and can change how fast that device is sent to and nothing else.
- Cleaning happens on the device, before sending. A file that cannot be cleaned without breaking it goes as it is, and the page says so first.
- A file that is not what its name says is named for what it is.
- Transfers share a connection fairly, and one that stalls holds up no other.

## Several devices

- A room holds two devices until its owner adds a seat, and nine at most.
- Each guest has its own connection, its own check and its own security code. One that leaves, fails or is removed ends nothing but its own.
- Guests learn of each other only after both have agreed, over connections that are checked.
- What goes through the device in the middle is sealed between the two it is for.
- A room made with a host key passes to nobody while its owner is away for a moment.

## Live

- Microphone, camera and screen go on by a press on this device and by nothing else.
- Nothing is sent to somebody until they answer, press **Watch** or open the page.
- **Hang up** and a call nobody answers stop every track at once. When a connection breaks, the other side hears and sees nothing more. The call waits for a minute at most, and goes on only with the very page it was with.
- A call between more than two says how many are listening.
- What keeps somebody from being heard or seen is said in the call, on both sides.
- A button to talk has the microphone on while it is held and never longer.
- Watching a room begins in that room, and the room says so for as long as it lasts.
- Subtitles are written on a device of the call or not at all.
- The shared page is on the devices that have it open and nowhere else. In whatever order changes arrive, all of them end with the same page.

## Without a connection

- Without internet, nothing is sent to anything but the other device.
- Sealed files and notes are made and opened on the device. Words are drawn, never chosen, and not used twice.
- Rounds, sizes and versions outside what Atonashi makes are refused before any work is done.
- By light, nothing is shown before its SHA-256 is right, and the page says that it flickers and that anyone who can film it can read it.

## The page

- It says what comes next in every state, and why, when something is not possible. An end nobody asked for is explained.
- It says nothing the app does not do. The comparison keeps the questions Atonashi answers with No.
- Everything on the landing page is in `index.html` as HTML, drawn from its source by `npm run build` in `client/landing` and never edited by hand.
- It can be used with a keyboard, in both themes, from 320 pixels up, and holds still for those who ask for less motion.
- Hindi has every sentence that English has.
- A press is answered where it was made, and two quick ones do the same as one.

## Servers

- No request and no message stops a server. What goes wrong costs the connection it came from and no other: one server holds everybody's rooms.
- A room that is missing, full or has another key gives the same answer.
- Counts and pauses belong to an address and outlive its connections. Behind a proxy the address is taken from where a visitor cannot write.
- Node and Cloudflare run the same rules from the same file, and serve the same files with the same headers.
- The Google verification tags stay in the head of `index.html`.

## The first name

Until December 2026 the app was called Ephera. The old name stays wherever devices, files and servers already agree on it, so that links, sealed files and open pages keep working: in the labels of keys and codes, at the start of QR codes, in the first line of a sealed file, in one header between the site and its rooms, and in the names of the Workers. `.ephera` files still open, and none are written.
