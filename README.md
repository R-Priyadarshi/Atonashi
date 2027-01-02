# Atonashi

[![Nobody in between: a call between a computer and a phone in Atonashi](client/social.jpg)](https://atonashi.pages.dev)

[![CI](https://github.com/R-Priyadarshi/Atonashi/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/R-Priyadarshi/Atonashi/actions/workflows/ci.yml)
[![live-check](https://github.com/R-Priyadarshi/Atonashi/actions/workflows/live-check.yml/badge.svg)](https://github.com/R-Priyadarshi/Atonashi/actions/workflows/live-check.yml)

Atonashi sends files straight from one browser to another, and lets the two devices write, talk, share a screen and draw on one page. There is nothing to install and no account. Nothing is uploaded, and nothing is stored. In Japanese, *ato* means “trace” and *nashi* means “without”.

**Open it: https://atonashi.pages.dev** · [Privacy](https://atonashi.pages.dev/privacy) · [Terms](https://atonashi.pages.dev/terms)

Made by [R Priyadarshi](https://github.com/R-Priyadarshi).

## What it does

**Sending.** Files and folders go from any phone, tablet or computer to any other. The other side accepts or declines. If the connection drops, a transfer continues where it stopped, and at the end both screens show the same SHA-256 fingerprint. Up to eight devices can join a room.

**Live.** Messages, voice and video calls, also with several people, screen sharing from a computer, and one page to write and draw on together. If the connection breaks, a call waits for up to a minute and picks up again by itself.

**Before a file leaves.** Photos, videos, PDFs and Office files lose their hidden details: the place, the camera, names, times and the history of edits. A face or a number can be blacked out, and a paper can be scanned into a PDF that says nothing about who made it. With **Show only**, **Read once** and **Print only**, the other side can see or print something without getting the file.

**Without internet.** Two devices on the same Wi-Fi or hotspot connect by showing each other a QR code, with no server involved. With no network at all, **Send by light** flashes a text or a small photo from a screen into a camera. For somebody who is not there now, files and notes can be sealed with seven words.

**Keeping to yourself.** **Hide my address** sends everything through a relay, so the other device never sees where you are. It works in Tor Browser. **Quick exit** leaves the room and blanks the tab with one press. The page is light or dark as the device is set, in English or Hindi, and nothing remembers which.

## How it works

The server introduces the two browsers, and from then on they talk to each other over WebRTC. Where no direct way is found within eight seconds, a relay passes on what they send, sealed on the devices before it leaves.

| | What it does | What it sees |
|---|---|---|
| The two browsers | Hold the keys, the files and the call | Everything, and only while the page is open |
| The server | Introduces them, and keeps rooms in memory only | Room numbers, times, and how each browser can be reached, with its IP address |
| The relay, if needed | Passes sealed messages on | Both IP addresses, how much and when |
| A STUN server | Tells a browser its own address | That address |

Files and messages are encrypted under keys that the two devices agree on with X25519 and ML-KEM-768, so a recording made today stays closed even to a later quantum computer. A passphrase adds protection that does not depend on the server at all, and both devices prove that they have it before anything is sent. The invite link carries its secret behind the `#`, which browsers never send. Both screens show one security code, also as four words to read out. Calls and screens that go directly have WebRTC’s own encryption only.

The [threat model](THREAT_MODEL.md) says what this protects from, and what it does not. Nobody outside the project has audited it yet. If you find a hole, [tell me](SECURITY.md).

## Check that the site runs this code

Several times a day a [public job](https://github.com/R-Priyadarshi/Atonashi/actions/workflows/live-check.yml) downloads each file of the app from the live site and compares it, byte for byte, with this repository. Anyone can do the same:

```bash
node scripts/verify-live.cjs https://atonashi.pages.dev
```

It sees what any visitor is served. What the server runs cannot be seen from outside, which is why nothing you send ever reaches it unsealed.

## Run it yourself

You need Node 20 or newer.

```bash
npm install
npm run dev        # then open http://localhost:3000/?dashboard=1 in two tabs
```

Press **Create a room** in one tab, open the invite link in the other, choose how to receive, and send something. For two devices on your network use `npm run dev:secure`: browsers want HTTPS for folders, cameras and microphones.

[Running it on a server](docs/DEPLOYMENT.md) has the settings, the proxy, Docker and the public site on Cloudflare.

## How it is built

The app is plain JavaScript modules: no framework, no bundler, nothing loaded from another site. The landing page is React, drawn into HTML when it is built. The server is Node with `ws`; on the public site the same code keeps the rooms inside a Cloudflare Durable Object, on the free plan.

Before a version goes live it runs through more than 120 scenarios in real browsers, every pairing of Chromium, Firefox and WebKit, the layout from 320 pixels up, and a scan that fails if a line of code would store anything. ML-KEM-768 and CPace, which browsers do not offer, are checked against their published test vectors.

- [Architecture](docs/ARCHITECTURE.md): how two devices connect, how a file travels, and where everything is
- [What must stay true](docs/INVARIANTS.md): the rules no change may break
- [Testing](docs/TESTING.md)
- [Manifesto](ZERO_MEMORY_MANIFESTO.md): why it keeps nothing, and what it will never do
- [Changes](CHANGELOG.md)

## License

Atonashi is **not open source**. Copyright © 2025–2027 R Priyadarshi, all rights reserved.

You may read the code. Copying it, using a part of it, or running it as another site or service needs my written permission: see [LICENSE](LICENSE). The few parts written by others keep their own licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
