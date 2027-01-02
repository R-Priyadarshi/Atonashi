# Threat model

What Atonashi protects, from whom, and where that ends. Nobody outside the project has audited it yet. If you find something wrong, [SECURITY.md](SECURITY.md) says how to tell me.

## In short

| Who | Learns | Does not learn |
|---|---|---|
| The server with the rooms | Room numbers, join keys, times, both IP addresses, how each browser can be reached, whether there is a passphrase | Names, types and sizes of files, anything sent or said, the passphrase, a code's secret digits, a link's secret |
| Cloudflare, which delivers the site | That an IP address opened it, when, and with which browser | Which room or connection that was for |
| The relay, when it is used | Both IP addresses, how much passes and when | What passes |
| Somebody on the network | That two addresses are connected, how much passes and when | What passes, and what is said in a call |
| The other device | What you send it, and your IP address unless you hide it | Anything else on your device |

The two browsers hold everything, and only while the page is open.

## Who might try

### The server with the rooms

It introduces two browsers and has to know how each can be reached. It checks the join key, so it sees it. It never gets a file name, a size or a type: those go over the connection between the devices, and `npm run scan` fails if a line of code would send anything else through the rooms.

A server that is run by somebody hostile can do more: it can put itself between the two devices, with a connection of its own to each. Against that stand, from strongest to weakest:

- **The invite link.** It carries 128 random bits behind the `#`, which browsers never send. The device that came by it checks the connection with them before anything goes over it, and refuses a device that cannot.
- **The passphrase**, on by default. Both devices prove that they have it, for this connection and in this direction, before anything is sent. A proof sent back or recorded earlier is worth nothing.
- **The join code.** Its five secret digits are checked with CPace. Somebody in the middle gets one guess, and a wrong one ends the session on both screens.
- **The security code.** Without any of these, a server in the middle shows two different codes on the two screens. That helps only if people compare them.

### The company that delivers the site

The public site runs on Cloudflare. Workers Logs, traces and Logpush are off. Cloudflare still records every request by itself: the IP address, the time, the address asked for, the kind of device and the browser. Whoever owns the account can look that up for 31 days. No address names a room or a connection: everything a link says is behind the `#`, and no socket has a query. What is left are the times, and where few people use the site, two visits at the same moment could hint at who met whom.

The same company serves the page, so it could serve a different one. A public job compares every file with this repository several times a day ([`scripts/verify-live.cjs`](scripts/verify-live.cjs)), and anyone can run it. It sees what one visitor is served at that moment. A site that gives changed files to a few chosen people would not show up there.

### The relay

Where no direct way opens within eight seconds, or a device hides its address, or a browser has no WebRTC, the server joins two sockets and passes messages from one to the other. The devices seal each message with AES-256-GCM under keys they agree on through the relay, and number it in its nonce. A message that is changed, dropped, repeated or moved does not open, and the connection ends. The security code is computed from that exchange. The device that starts it commits to its part before it sees the other's, so a relay that answers both with keys of its own has one chance in 2^40 of showing the same code twice.

It learns how much passes and when. While no camera is on, that tells when somebody speaks, since silence is not sent. A ticket for it works once, for 60 seconds.

A TURN server takes its place if you set one. It sees as little: WebRTC's own encryption, and Atonashi's under it.

### Somebody on the network

Everything between the devices is encrypted, with or without a passphrase. The size of a file can be guessed from what passes, and how long a call lasts can be seen. What is said in it cannot: every packet of sound has one size, and the loudness that browsers write beside each packet in the clear is taken out. Firefox before version 117 cannot make packets of one size.

### The other device

It gets what you send and can keep it, whatever the page says. **Show only**, **Read once** and **Print only** hold back the copy, not the sight: a screenshot, a camera or a page that is not Atonashi's can keep it.

It cannot write over a file, leave the folder you chose, fill your memory or send what you have not accepted:

- Names are cleaned, and a name that is taken gets a number. Characters that turn text around are removed, and the row says what the name was.
- A file is kept only when every byte the sender announced has arrived. Queues, transfers, pages and things waiting to be seen all have limits.
- A program dressed as a document is called what it is, from its first bytes, and waits for **Save anyway**. This is no virus scanner: harmful macros, a harmful PDF, or a program under its own name pass.
- It cannot turn on your microphone or camera. Only a press on your device does.

It sees your IP address when you connect directly. **Hide my address** sends everything through the relay and gives the other device neither a description nor an address.

### A stranger

Anyone can talk to the server. A request or a message that makes no sense costs its sender the connection and nobody else anything. Connections, rooms, messages and attempts are counted for each address, with pauses after too many. A room that is full, missing or has another key gives the same answer, a little late. A join key has 192 random bits. A join code works once, and an address can try twelve room numbers a minute; whoever guesses one takes a seat, fails the check and has spent that code.

### Your own device

An extension that may read pages, a program that watches the screen, or somebody behind you sees what you see. Nothing in a web page can prevent that.

### Somebody who records now and waits

A future quantum computer could break the key exchange WebRTC uses. Between two current devices, every key for files and messages also needs a secret agreed with ML-KEM-768 beside X25519, so a recording stays closed even then. Calls and screens that go directly have WebRTC's encryption only. Through the relay they have both.

## Keys

- Each device draws a 16-byte nonce for every connection and tells the other.
- Link secret: PBKDF2-HMAC-SHA-256 of the passphrase, 120,000 rounds, salted with both nonces, joined by the secret from ML-KEM-768 and X25519. Without a passphrase, that secret alone.
- Key of a transfer: HKDF-SHA-256 of the link secret with both nonces, the direction and the transfer's ID. So a key belongs to one connection, one direction and one transfer, and a frame from yesterday opens nowhere.
- Each chunk is sealed with AES-256-GCM, bound to its transfer and its place.

One key must never use a nonce twice, so the kinds of message share the numbers out:

| Nonce index | Message | Direction |
|---|---|---|
| `0` to `0xFFFFFFEF` | chunks of the file | to the receiver |
| `0xFFFFFFFE` | receipt | to the sender |
| `0xFFFFFFFF` | name, type and size | to the receiver |

A generated passphrase has 96 random bits. One that you type yourself is as strong as you make it: the rounds slow guessing down, they do not stop it.

There is no weaker mode to be talked into. If two devices disagree about the passphrase, nothing is sent. A server that hides the quantum-safe part from both can make them do without it; the passphrase still holds then, and the page no longer says "Quantum-safe".

What somebody inside the connection, without the passphrase, can do:

| Attempt | What happens |
|---|---|
| Read a file, its name or its size | Only ciphertext is there |
| Change, repeat or reorder chunks | The chunk does not open, and the transfer ends |
| Cut a file short | The sealed description states the size, and nothing is kept |
| Rename a file | The description has to be sealed |
| Play back an earlier transfer | The ID is taken once, and the key was another |
| Say a file was delivered | Only a sealed receipt with the right number of bytes counts |
| Stop everything | Always possible, and both devices say so |

### Codes and links

A join code such as 427 913 802 is a room number from the server, five digits drawn on the device and a check digit. Five digits are no passphrase, so they are never used as one. The devices run CPace (draft-irtf-cfrg-cpace-21, X25519 and SHA-512), bound to both certificates and both greetings of the connection. A recording lets nobody try guesses, and each guess costs a run. A link's secret is checked the same way under a label of its own.

The security code is the first 40 bits of a hash over both certificates, shown as eight characters or four words. **Scan theirs** compares the whole hash by camera.

## What goes which way

**Calls and screens.** Nothing is sent until the other side answers or presses **Watch**. Directly they are WebRTC media on the connection that was checked. Through the relay the page packs sound and pictures itself and seals them like everything else. In a call of several, one device stands in the middle, hears and sees everybody, and could keep it. A call that broke goes on only with the page it was with: both prove it with a secret of that call and the certificates of the new connection.

**Several devices.** Each guest has a connection of its own to the device that made the room, with its own check and its own code, and does not hear of the others. With **Everyone sends to everyone**, and only for those who agree, guests are introduced to each other with a secret of 16 random bytes. What they cannot send directly goes through the device that made the room, sealed. That device made the secret, so it could stand in between; then the two codes differ.

**The shared page.** It lives on the devices that have it open, under a key of its own, in messages filled up to multiples of 256 bytes. Anyone who has it open can change it, save it or photograph it.

**Without internet.** Two devices show each other a QR code that holds their addresses on the network and, in the first, the passphrase. No server is asked anything. Whoever photographs the first code still needs that device to scan an answer.

**By light.** Whoever can film the screen can read it, and the page says so. What arrives is compared with its SHA-256, which finds damage and not a liar.

**Sealed files and notes.** Seven words of 1,296 are 72 bits, and each guess costs 600,000 rounds of PBKDF2. Files are sealed in pieces of 1 MiB with AES-256-GCM, each bound to the header and its place. A note is filled up to one of five sizes and is only ever the part of a link that browsers do not send. It ends after a day, a week or a month, which is a rule Atonashi keeps and no lock. The words can be split among three people: two can open it, and one alone knows nothing more than before. Nobody can find lost words.

**Hidden details.** Places, devices, names, times and the history of edits are taken out of photos, videos, PDFs and Office files before they are sent. A file that cannot be cleaned without breaking it, signed or locked ones for example, goes as it is, and the page says so first. Kinds of file the page does not know, the file's own name, and what the picture itself shows stay as they are.

**A disguised voice** is much harder to recognise, not impossible.

## What stays behind

On the server: nothing. Rooms are in memory and gone when the server restarts.

In the page: everything, and only until it closes. Transfers pass through in pieces. These are held for longer:

| What | How much | Until |
|---|---|---|
| Files in download mode | A quarter of the device's memory, from 256 MiB to 2 GiB | Downloaded and removed, or the session ends |
| Transfers that were cut off | At most 64 | Continued, or 10 minutes have passed |
| Things to be seen once or printed | 200 MiB together | Seen or printed, or the session ends |
| The shared page, a scan, something sent by light | Their own limits | Closed |

A page nobody uses for ten minutes warns, and clears itself a minute later.

Browsers like to remember by themselves. Every field and control refuses to be kept, there is no password field, no spelling check and no suggested words. What people send is marked so that a browser's own translator leaves it alone. The page loads nothing from another site, has no service worker and uses no storage. The scan and the layout tests watch over each of these.

## What Atonashi cannot promise

- That the other side does not keep, record or photograph what you send, show or say.
- That your IP address is hidden. The server and the relay see it, and the other device does on a direct connection. Tor Browser hides it from all of them.
- That nobody knows you opened the site.
- That a large file never touches the disk while it arrives. A browser may put what a page holds in memory into temporary files of its own, which go with the tab.
- That the browser's history forgets the visit. Use a private window.
- That Chrome asks nobody about a program you save. It sends Google the name, the size and the SHA-256, unless Safe Browsing is off.
- That a dropped transfer always finishes. The devices try for two minutes, and nothing survives a closed page.
- That every network lets two devices connect. The relay helps, up to a daily allowance that everybody shares.
- That a room you watch is safe. A battery, a connection or a page can fail.
