# Atonashi

[![Nobody in between: a call between a computer and a phone in Atonashi](client/social.jpg)](https://atonashi.pages.dev)

[![CI](https://github.com/R-Priyadarshi/Atonashi/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/R-Priyadarshi/Atonashi/actions/workflows/ci.yml)
[![live-check](https://github.com/R-Priyadarshi/Atonashi/actions/workflows/live-check.yml/badge.svg)](https://github.com/R-Priyadarshi/Atonashi/actions/workflows/live-check.yml)

Atonashi sends files straight from one browser to another, and lets the two devices write, talk, share a screen and draw on one page. There is nothing to install and no account. Nothing is uploaded, and nothing is stored. In Japanese, *ato* means “trace” and *nashi* means “without”.

**Open it: https://atonashi.pages.dev** · [Privacy](https://atonashi.pages.dev/privacy) · [Terms](https://atonashi.pages.dev/terms)

Made by [R Priyadarshi](https://github.com/R-Priyadarshi).

## What It Does

### Sending

Files and folders go from any phone, tablet or computer to any other. The other side accepts or declines. If the connection drops, a transfer continues where it stopped, and at the end both screens show the same SHA-256 fingerprint. Where the browser allows it, files are saved straight into a folder; everywhere else they arrive as a normal download, or a whole batch as one zip. **Pause** holds everything, and a speed limit leaves room for others on the same connection. Up to eight devices can join a room.

### Live

Messages, voice and video calls (also with several people), screen sharing from a computer, in Chrome and Edge with its sound, and one page to write and draw on together. If the connection breaks, a call waits for up to a minute and picks up again by itself.

### Before a file leaves

Photos, videos, PDFs and Office files lose their hidden details before they are sent: the place, the camera, names, times and the edit history. You can untick that. **Black out or crop** covers a face or a number, **Hide file names** sends photo-1.jpg, and **Camera or voice** makes a picture or a voice note that never reaches the gallery. **Scan a paper** turns pages into a PDF that says nothing of who made it. With **Show only**, **Read once** and **Print only**, the other side can see or print something without getting the file.

### Without internet

Once the page is open on both, two devices on the same Wi-Fi or hotspot connect by showing each other a QR code, with no server involved. With no network at all, **Send by light** flashes a text or a small photo from a screen into a camera. For somebody who is not there now, files and notes can be sealed with seven words.

### Keeping to yourself

**Hide my address** sends everything through the relay, so that the other device never sees where you are. It works in Tor Browser. **Quick exit** leaves the room and blanks the tab with one press. The page is light or dark as the device is set, in English or Hindi, and nothing remembers which.

## How It Works

The server introduces the two browsers, and from then on they talk to each other over WebRTC. Where no direct way is found within eight seconds, a relay passes on what they send, sealed on the devices before it leaves.

| | What it does | What it sees |
|---|---|---|
| The two browsers | Hold the keys, the files and the call | Everything, and only while the page is open |
| Signaling server | Introduces them; keeps rooms in memory only | Room numbers, times, and how each browser can be reached, with its IP address |
| Relay, if needed | Passes sealed messages on | Both IP addresses, how much and when |
| STUN server | Tells a browser its own address | That address |

Files and messages are encrypted under keys that the two devices agree on with X25519 and ML-KEM-768, so a recording made today stays closed even to a later quantum computer. A passphrase adds protection that does not depend on the server at all, and both devices prove that they have it before anything is sent. The invite link carries its secret behind the `#`, which browsers never send. Both screens show one security code, also as four words to read out on a call. Calls and screens that go directly have WebRTC’s own encryption only.

What this protects from, and what it does not, is in [`THREAT_MODEL.md`](THREAT_MODEL.md).

## Check That the Site Runs This Code

Several times a day the public [`live-check`](https://github.com/R-Priyadarshi/Atonashi/actions/workflows/live-check.yml) job downloads each file of the app from the live site and compares it, byte for byte, with this repository: its log names the commit the site serves and lists the SHA-256 of every file. Anyone can run the same check from a clone:

```bash
node scripts/verify-live.cjs https://atonashi.pages.dev
```

It sees what any visitor is served. What the server runs cannot be seen from outside, which is why files, messages, calls, screens and shared pages reach it only sealed, when its relay carries them, and the passphrase does not depend on it.

## How It Is Built

The app is plain JavaScript modules: no framework, no bundler, nothing loaded from another site. The landing page is React, drawn into HTML when it is built. The server is Node with `ws`; on the public site the same code keeps the rooms inside a Cloudflare Durable Object, on the free plan.

Before a stage goes live it runs through 129 scenarios in real browsers, every pairing of Chromium, Firefox and WebKit, the layout from 320 pixels up, a relay between two browsers that cannot see each other, and a scan that fails if a line of code would store anything. The cryptography that browsers do not offer, ML-KEM-768 and CPace, is checked against the published test vectors. It has not been audited by anyone outside yet.

[`docs/INVARIANTS.md`](docs/INVARIANTS.md) says what has to stay true, [`docs/PROJECT_MAP.md`](docs/PROJECT_MAP.md) where everything is, and `docs/` has a note for almost every stage: what changed, why, and what was checked.

See `ZERO_MEMORY_MANIFESTO.md` for the non-negotiable constraints, and `docs/ARCHITECTURE_FREEZE_STAGE_23.0.md` for the one bounded exception to stream-only receiving.

## How It Is Used

1. **Device A** opens the site and presses **Create a room**. It shows a join code, such as 427 913 802, and the invite (link, QR code, or link and passphrase together).
2. **Device B** types the join code under **Join a room**, opens the link, pastes the invite, or scans the QR code. A join code brings the passphrase with it; if a link did not carry it, B is asked for it.
3. **Device B** chooses how to receive: **Save to a folder**, **Download when finished**, or **Test only**.
4. **Device A** chooses files and presses **Send**. B sees their names, sizes and pictures first, and accepts or declines the batch (or unticks **Ask me before each batch of files**). Each file shows as *delivered* once B confirms it has all of it.

**Several devices at once.** Once a device is connected, **Add a device** (above **Send**) shows the invite and a new code for one more, up to eight. Files and messages go to the devices ticked in the list, each one accepts or declines its own batch and can send back, and **Remove** takes a device out of the room. Each guest has one connection, to the device that made the room, until that one ticks **Everyone sends to everyone**: every guest is asked, and those that join in are connected with each other as well. What two of them cannot send directly goes through the device that made the room, sealed. Each connection has its own security code.

**Privacy by default.** Before anything is sent, the line under the buttons says what the chosen files give away besides their content. **Remove location from photos and videos** blanks where they were taken in JPEG, HEIC, HEIF, AVIF, PNG, WebP, TIFF and raw files, MP4, MOV and 3GP; **Remove other hidden details** takes out the camera or device, the names, the times and the edit history from those, from PDFs, and from Word, Excel, PowerPoint and OpenDocument files, and the pictures inside them. Both are ticked each time the page opens. A signed or password-protected file is sent as it is, and the line says so. Every file row shows its fingerprint, the same on both devices, with **Copy** for the whole SHA-256; and **Hide my address from the other device**, on the first screen, connects through the relay only. While Atonashi is in the background, a chime and a count in the tab's title, such as "(2) Atonashi", say that something arrived; on a computer, pop-ups can be turned on, and they never show a name or a message.

**Nobody in between, nothing left behind.** Every invite link carries a secret of its own after the #, which never reaches a server: the device that opens it checks the connection with it before anything is sent, so not even a hacked server can sit in between. Two devices side by side can also check by camera, with **Show as QR code** on one and **Scan theirs** on the other. Photos, videos, recordings and texts ticked **Show only**, and messages ticked **Read once**, are seen once on the other device, which gets no copy. A page nobody uses for ten minutes warns, then leaves the session and clears itself. A received file that is not what its name says, such as a program called invoice.pdf, is called what it is, and in download mode waits for **Save anyway**.

On the same Wi-Fi, devices with Atonashi open find each other under **Nearby devices**: tap one, the other accepts, and they are connected without a link; both screens show the same security code. Text and links go as messages, a pasted screenshot is sent as a file, pictures show thumbnails, and the line at the top gives the speed and the time left.

**Without internet.** When there is no internet, or Atonashi's server cannot be reached, the page says so and puts **Connect without internet** first. Device A presses **Show my code**; device B presses **Scan a code** and points its camera at it, then shows a code of its own, which A scans with **Scan their code** (a photo of a code works too, with **QR from a picture**). The two connect across the Wi-Fi or hotspot they share, encrypted with a passphrase that A's code carries, and both screens show the same security code. If the connection drops, swapping codes again continues the transfer from where it stopped. Both pages must have been opened while online, since nothing is stored on the device.

**Without any network.** **Send by light** on the first screen shows codes that change several times a second; the other device, with **Receive** pressed in the same place, reads them with its camera. It takes up to 2 MB: a few seconds for a text, under a minute for a small photo. Nothing goes over Wi-Fi, Bluetooth or a cable, and nothing comes back, so the sender shows them until the other person has it. The picture flickers, which can make some people unwell: **Fewer flashes** shows three codes a second. Whoever films the screen can read it too, so seal a secret first.

**Paper.** **Scan a paper**, beside **Camera or voice**, shows where it sees the paper and takes the page once it is held still. Colour, grey, black and white or as the photo is; corners by hand, black over what nobody is to read, and words across every page if you like. The pages go under **Send** as one PDF. With **Print only** ticked, the other device can open its print window with what you send and gets no file; it can still print it into a PDF, and the page says so.

**Sealed files and notes, a screen, a call, and one page for both.** For someone who is not there now, **Seal files** on the first screen locks files with seven words made for them, into one `.atonashi` file to send any way you like; **Seal a note** locks a few lines of text the same way into a link, after the # that browsers never send to a server, and it can be opened for a day, a week or a month. **Open a sealed file**, or the link itself, opens them in Atonashi on any device, with the words. The words can also be split among three people, of whom any two can open it together and one alone learns nothing. All of it happens on the device, with no server. Once connected, the **Live** card holds messages, the call, the screen and the page; before that it waits, greyed out. A computer can **Show my screen**, in Chrome and Edge with its sound: the other device is asked first and sees nothing until it presses **Watch**. A phone, whose browser cannot show its screen live, can **Send a screen recording** made with its own recorder, to be seen once. Connected devices can **Talk live**, by voice and with video, two or several at once: each one rings, and nothing is sent to it until it answers. A call leaves the volume of the microphone as it was, goes on without a microphone or a camera, and says what is wrong when somebody cannot be heard or seen. Two devices in one room do not howl: what comes round between them is kept low until they are apart. Neither is recorded, and both go through Atonashi's relay, sealed like everything else, where no direct route exists. Every packet of a voice is of one size, so not even that hints at the words. **Hold to talk** is a walkie-talkie: they answer once, and from then on hear you while you hold the button, and only then. **Watch a room** leaves a device where a baby sleeps, and shows and plays the room on the other one; it is begun on the device in the room, tells when it gets loud there and when the connection breaks, and is no safety device. Under **More** in a call: **Disguise my voice** makes it anew on the device, with a pitch and a mouth that belong to nobody, much harder to recognise and not impossible; **Subtitles** are written down by Chrome on a computer, on that device, and the others can read them too; the call goes into a small window that stays on top, or onto the full screen. **Write and draw** opens one page that every device that opens it writes and draws on live, beside a call or without one: draw, write, point, erase, undo, and put a picture under it all. **Point at something** takes what the other's screen shows just then onto the page. The page is in the memory of the devices that have it open and nowhere else, and is gone once it is closed, unless somebody saves it as a picture.

Atonashi can also be installed as an app (Chrome or Edge on a computer, Chrome on Android, Safari's Add to Home Screen or Add to Dock): it opens in a window of its own, on the dashboard, and is otherwise the website. Nothing is stored on the device. `npm run build:app-images` redraws its icons and the screenshots that `client/manifest.webmanifest` names.

At the top of the dashboard the devices and the line between them are drawn as they are at this moment: what is sent runs along it, and in a call the voices swing it. The heading under it always says what to do next, and the line under **Send** says what is still missing whenever it is locked. Everything an expert may want (manual room values, key rotation, STUN/TURN, statistics, logs) is under **Advanced settings and diagnostics**.

## Repo Layout

- `client/`: the browser app. Transfer engine (ES modules, no bundler), the dashboard (`index.html`, `app.js`, `app.css`), the built landing page (`landing-react/`), and the two fonts the site serves itself (`fonts/`)
- `client/premium-dashboard/`: React + Tailwind source of the landing page (`npm run build:embed` inside it rebuilds `client/landing-react/` and draws the landing page into `client/index.html` as HTML, so that it can be read without running anything)
- `server/`: stateless signaling server (Node + `ws`) and the static app server
- `cloudflare/`: the public site on Cloudflare: Pages serves the files (`pages/`), and the same server as a Worker with one Durable Object keeps the rooms (`worker/`)
- `docs/`: invariants, change gates, and one freeze note per build stage
- `client/test/`, `server/test/`, `e2e/`: engine tests, server tests, and real two-browser WebRTC tests

For a file-by-file map, see `docs/PROJECT_MAP.md`.

## Run (Local Dev)

1. `npm install` (installs root deps + signaling server deps)
2. `npm run dev`
3. Open `http://localhost:3000/?dashboard=1` in two browser tabs, or on two machines on the same LAN.
4. Press **Create a room** in one, open the invite link in the other.
5. In the receiving tab, choose **Save to a folder**, **Download when finished** or **Test only**. This is the "ready" signal the sender waits for.
6. Choose one or more files in the other tab and press **Send** (each file is its own concurrent transfer).

Notes:
- Signaling is same-origin by default (example: `ws://localhost:3000`).
- To override signaling in the client, open `http://localhost:3000?signalPort=8080` (or `?signalUrl=ws://host:port`).
- ICE servers can be overridden in the client URL:
  - `?stun=stun:stun.cloudflare.com:3478`
  - `?turn=turn:turn.example.com:3478&turnUser=USER&turnPass=PASS`
- Or paste `iceServers` JSON under **Advanced → Network (STUN and TURN)** (in-memory only).
- **Save to a folder** needs the File System Access API over HTTPS (Chrome and Edge on a computer). Where it is missing, the choice is not shown and **Download when finished** takes its place. Download mode holds the file in the tab's memory until it is complete, within a hard budget shown on the button.
- Once connected, files and folders dropped anywhere on the page, or pasted, are added to the send list. Before that, a dropped file is refused rather than opened by the browser in Atonashi's place.
- How much is on its way at once follows what the connection carries and the receiver takes in (flow control), and a sending row counts what the other device has confirmed.
- File metadata (name/type/size) is sent over the P2P channel, encrypted when a passphrase is set.
- Creating a room generates a passphrase. Share it out-of-band, or tick **Put the passphrase in the link** to make the link sufficient on its own.
- The **Invite link** says everything in the URL fragment (`#...`): the room, its key, the link's own secret, and the passphrase if it is included. Browsers never send that part, so no request line and no access log names a room. Atonashi strips the keys from the address bar after reading them. Links made before January 2027, with the room in the query, still work.
- ICE/TURN config is excluded from invite links unless you tick **Include this network setup in the invite link**.
- The room owner can change the join key and close the room under **Advanced → Room controls**; non-owners are refused.
- Invite links include `autojoin=1`, so the second device joins immediately; receiving still requires an explicit choice.
- QR pairing renders the code locally and scans with `BarcodeDetector` when available, with `jsQR` as the fallback. Both QR libraries come from this site and are fetched the first time they are needed, or once the connect screen is up (connecting without internet needs them when nothing can be fetched), not with the page.
- A join link goes straight to the dashboard and fetches neither the intro's extras nor the landing page. The page loads nothing from another site: fonts, scripts, styles and pictures are all served here. (Finding a route between two devices still asks the STUN server, and the relay when one is needed.)
- If the other device drops out before connecting, or the link to the server blips, the host keeps its room and the invite keeps working.
- If the connection drops in the middle of a transfer, both devices reconnect in the same room and the file continues from where it stopped. This lasts as long as both pages stay open; nothing is stored to make it work. A call goes on too, by itself, if the connection is back within a minute.
- While a file is moving, the page asks the browser to keep the screen on, so a phone does not lock mid-transfer.
- Legacy secret links that used query params are still accepted, then stripped immediately.

## Run (Single Port / Deploy)

This serves the static client and the signaling WebSocket on the **same origin** (recommended):

```bash
npm start
```

Environment variables:
- `PORT` (default `3000`)
- `HOST` (default `0.0.0.0`)
- `TLS_KEY_PATH` + `TLS_CERT_PATH` (optional: serve HTTPS + WSS directly)
- `ICE_SERVERS_JSON` (optional JSON array of `RTCIceServer` defaults served to clients at `/runtime-config`)
- `ICE_TRANSPORT_POLICY` (optional: `relay` or `all`; default `all`)
- `RELAY` (Atonashi's relay at `/relay`, Stage 43: `on`, the default, or `off`)
- `RELAY_MESSAGES_PER_DAY` (optional: how many messages the relay may pass in a UTC day; default no limit)
- `TURN_URLS_JSON` (optional JSON array of `turn:` / `turns:` URLs for dynamic TURN auth)
- `TURN_AUTH_SECRET` (optional shared TURN REST secret; must be set with `TURN_URLS_JSON`, min length `16`, must not be `change-me-secret`)
- `TURN_TTL_SECONDS` (optional dynamic TURN credential TTL, range `30..86400`, default `600`)
- `ALLOWED_ORIGINS` (optional signaling Origin allowlist; comma-separated or `*`)
- `MAX_CONNECTIONS` (optional signaling connection cap; default `2048`)
- `MAX_CONNECTIONS_PER_IP` (optional signaling per-IP connection cap; default `64`)
- `MAX_ROOMS` (optional in-memory room cap; default `4096`)
- `MAX_MESSAGES_PER_WINDOW` (optional per-socket rate cap; default `240`)
- `MAX_MESSAGES_PER_IP_PER_WINDOW` (optional per-IP rate cap within `MESSAGE_RATE_WINDOW_MS`; default `1200`)
- `MESSAGE_RATE_WINDOW_MS` (optional rate window size; default `10000`)
- `MAX_ROOM_OPS_PER_IP_PER_WINDOW` (optional per-IP `create-room`/`join-room` attempt budget; default `120`)
- `ROOM_OPS_WINDOW_MS` (optional room-op budget window; default `60000`)
- `ROOM_OPS_COOLDOWN_MS` (optional per-IP cooldown after room-op budget is exceeded; default `30000`)
- `MAX_OWNER_OPS_PER_IP_PER_WINDOW` (optional per-IP owner-op budget for `room-code` / `rotate-room-join-key` / `close-room`; default `120`)
- `OWNER_OPS_WINDOW_MS` (optional owner-op budget window; default `60000`)
- `OWNER_OPS_COOLDOWN_MS` (optional per-IP cooldown after owner-op budget is exceeded; default `30000`)
- `JOIN_DENY_DELAY_MS` (optional delay for `join-room` denial shaping; default `120`; miss/full return `Join unavailable`)
- `TRUST_PROXY` (optional, default `0`): number of trusted reverse proxies in front of the server. Per-IP controls then use that many entries from the right of `X-Forwarded-For`, which a client cannot forge; behind Cloudflare (as on Render) the visitor's address then comes from `CF-Connecting-IP`. See `docs/DEPLOYMENT.md`
- `ENFORCE_SAME_ORIGIN` (app-server WS origin policy: default `1`; set `0` only behind trusted edge controls)
- `SHUTDOWN_GRACE_MS` (optional app-server forced-drain timeout for stuck HTTP sockets on shutdown, range `0..600000`, default `3000`)

If you don’t provide TLS in Atonashi itself, deploy behind a TLS-terminating reverse proxy so browsers see `https://...` (required for folder-based saving).

Health/runtime endpoints:
- `GET /healthz` (liveness)
- `GET /readyz` (readiness)
- `GET /runtime-config` (server-provided ICE/TURN defaults; dynamic TURN creds are minted per request, no persistence)

App-server security default:
- `npm start` enforces same-origin WebSocket `Origin` checks by default.
- To relax for controlled environments, set `ENFORCE_SAME_ORIGIN=0` and use explicit network controls/allowlists.

See `docs/DEPLOYMENT.md` for reverse proxy examples (and how to disable access logs).

Quick public staging option (no custom domain required):

- Use Render blueprint in `render.yaml` to deploy to `https://<service>.onrender.com`
- Then run GitHub Actions `staging-smoke` against that URL

Docker (HTTP, recommended behind TLS reverse proxy):

```bash
docker build -t atonashi .
docker run --rm -p 3000:3000 atonashi
```

Docker Compose profile with bundled `coturn` (relay-only defaults via `/runtime-config`):

```bash
cp deploy/turn.env.example deploy/.env
docker compose --env-file deploy/.env -f deploy/docker-compose.turn.yml up --build
```

### Secure Context (For Saving On Other Devices)

Browsers require a **secure context** for folder-based streaming saves (`showDirectoryPicker`). `http://<LAN-IP>` is not a secure context, so receiving peers on other devices may be forced into discard mode.

Run the HTTPS + WSS dev runner:

```bash
npm run dev:secure
```

This will auto-generate a self-signed cert (via `openssl`) into `.atonashi-dev-tls/` if you don’t provide one.

Then open `https://<host>:3000` on both devices and accept the certificate warning (self-signed).

To use your own cert:

```bash
TLS_KEY_PATH=/path/to/key.pem TLS_CERT_PATH=/path/to/cert.pem npm run dev:secure
```

## Tests

Run the full test suite (client engine + signaling server):

```bash
npm test
```

Run server-only tests:

```bash
npm run test:server
```

Run real WebRTC E2E (headless Chrome):

```bash
npm run e2e
```

Run fast E2E smoke suite (for quick CI/local feedback):

```bash
npm run e2e:fast
```

Run the layout gate at 320, 360, 390, 430, and 768px. It checks the intro (it opens by itself, waits for a slow page, gives way when the page never comes; mobile, desktop, reduced motion, deep-link bypass), the landing page with its guide folded and open, the page without JavaScript, and a complete two-device session at every width: typed passphrase, download-mode transfer, the Advanced panel, and the notice shown when the other device leaves:

```bash
npm run e2e:mobile
```

Run the cross-browser gate. It puts a different engine on each end (Chromium, Firefox, WebKit, in every
pairing), drives the real UI, sends files both ways in download mode and compares the SHA-256 of what
each browser downloaded with what was sent. An engine that is not installed is reported as skipped:

```bash
npx playwright install firefox webkit   # once
npm run e2e:cross-browser
```

Run the gate for connecting without internet. It loads two pages, stops the server, and has them swap codes read from pictures, connect, send files both ways, scan a paper, watch a room, call with a disguised voice, continue a file cut off in the middle, and leave, in every pairing of Chromium, Firefox and WebKit. `OFFLINE_HIDE_ADDRESSES=1` has each browser name its address with a made-up `.local` name, as a phone's browser does:

```bash
npm run e2e:offline
```

Run deploy-targeted staging smoke (expects a running environment URL):

```bash
STAGING_BASE_URL='https://staging.example.com' npm run e2e:staging-smoke
```

Run the full suite against a deployed environment. Remote waits use a 60-second
minimum by default to tolerate hosted-service startup latency; override it when needed:

```bash
E2E_APP_BASE_URL='https://staging.example.com' \
E2E_REMOTE_WAIT_TIMEOUT_MS=90000 \
npm run e2e:remote
```

### CI (GitHub Actions)

- `fast-checks` runs on all pushes/PRs: `npm run scan` + `npm test` + `npm run e2e:fast` + `npm run e2e:offline` (Chromium).
- `layout` runs on all pushes/PRs: `npm run e2e:mobile`.
- `cloudflare` runs on all pushes/PRs: `npm --prefix cloudflare test`.
- `full-e2e` runs on `main`, scheduled runs, or manual dispatch.
- `relay-required` runs on `main`, scheduled runs, or manual dispatch.
- `staging-smoke` is manual (`workflow_dispatch`) and validates create/join, transport open, small transfer, and receiver-cancel abort on a deployed URL.
- `nightly-signaling-stress` runs on schedule/manual with heavy server stress + fuzz profiles.
  - uses reproducible fuzz seed: `SIGNALING_FUZZ_SEED=<github.run_id>`
  - uploads JSON artifacts:
    - `signaling-stress-summary-<run_id>`
    - `signaling-fuzz-summary-<run_id>`
- `required-checks` always runs and enforces:
  - all events: `fast-checks`, `layout` and `cloudflare` must pass
  - `main`/schedule/manual: `full-e2e` and `relay-required` must also pass
  - schedule/manual: `nightly-signaling-stress` must also pass
  - other branches/PRs: full jobs may be skipped without failing required checks

Run heavy server stress profile locally:

```bash
npm run test:server:stress-heavy
```

Run standalone signaling fuzz suite:

```bash
npm run test:server:fuzz
```

Run heavy signaling fuzz profile:

```bash
npm run test:server:fuzz-heavy
```

Run relay runtime E2E with dynamic TURN auth (recommended):

```bash
E2E_TURN_URL='turn:YOUR_TURN_HOST:3478?transport=udp' \
E2E_TURN_URL_TCP='turn:YOUR_TURN_HOST:3478?transport=tcp' \
E2E_TURN_AUTH_SECRET='YOUR_TURN_SHARED_SECRET' \
E2E_TURN_TTL_SECONDS=600 \
npm run e2e:relay
```

Static TURN auth fallback:

```bash
E2E_TURN_URL='turn:YOUR_TURN_HOST:3478?transport=udp' \
E2E_TURN_URL_TCP='turn:YOUR_TURN_HOST:3478?transport=tcp' \
E2E_TURN_USERNAME='TURN_USER' \
E2E_TURN_CREDENTIAL='TURN_PASS' \
npm run e2e:relay
```

Run relay runtime as a required gate (fails if relay scenario is not executed):

```bash
E2E_TURN_URL='turn:YOUR_TURN_HOST:3478?transport=udp' \
E2E_TURN_URL_TCP='turn:YOUR_TURN_HOST:3478?transport=tcp' \
E2E_TURN_AUTH_SECRET='YOUR_TURN_SHARED_SECRET' \
npm run e2e:relay:required
```

Run one-command local relay gate with bundled coturn profile:

```bash
cp deploy/turn.env.example deploy/.env
# edit deploy/.env and set TURN_AUTH_SECRET to a real secret (not "change-me-secret")
npm run gates:relay-local
```

Run full gates including required relay runtime:

```bash
npm run gates:full
```

This includes gates for:
- passphrase mismatch (send stays disabled)
- protocol mismatch (send stays disabled)
- signaling restart/crash resilience
- secure runtime path (`dev-secure.js`: HTTPS + WSS, self-signed cert handling)
- join-link auto-join flow
- folder-save path verification (in-memory File System Access polyfill, validates saved bytes + `saved` receipt)
- download mode (downloaded bytes equal the sent file; the memory budget is enforced and explained)
- a receiver slower than the sender (paced by flow control, receives every byte)
- recovery: a rejected join, a peer that leaves before connecting, a signaling outage while waiting

Run heavier perf E2E gates (includes 100MB transfer + heap/buffer sampling):

```bash
npm run e2e:perf
```

Run optional soak gates (idle connection + extra connect/disconnect cycles):

```bash
npm run e2e:soak
```

Run the zero-memory compliance scan (fails if a browser persistence API or a server disk write appears):

```bash
npm run scan
```

Run everything (unit/regression + E2E):

```bash
npm run verify
```

Run everything including perf E2E:

```bash
npm run perf
```

Manual memory verification in Chrome DevTools is still recommended before release (see `PERFORMANCE_HARDENING_CHECKLIST.md`).

## License

Atonashi is **not open source**. Copyright © 2025–2026 R Priyadarshi, all rights reserved.

The code may be read. Copying it, reusing any part of it, or running it as another site or service needs written permission; see `LICENSE`. The few components written by others that ship in this repository keep their own licenses, listed in `THIRD_PARTY_NOTICES.md`.
