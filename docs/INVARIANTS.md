# SYSTEM INVARIANTS

- Decoder Truth:
  - receiver.js behavior is identical with or without callbacks
  - receiver.js never branches on session or routing logic

- Abort Semantics:
  - Sender abort → session stream errors
  - Channel death → ALL sessions abort
  - Abort is terminal; no resurrection

- Memory Safety:
  - O(1) memory per active session
  - No buffers, arrays, or accumulation in the transfer engine
    (the one bounded, opt-in exception is the Stage 23 download sink, which sits outside the engine)
  - All references released on teardown

- Ownership Model:
  - Transport lifecycle → app.js
  - Routing → SessionManager
  - Stream lifecycle and ordering → TransferSession

- Signaling Independence (Stage 5):
  - After WebRTC P2P is open, loss of signaling must not terminate the P2P session
  - Best-effort signaling reconnect may occur, but must not restart/replace the active WebRTC transport
  - After reconnect, peers must re-announce ephemeral readiness/crypto mode (no persistence)

- Deletion Authority:
  - Sessions removed ONLY on END, ABORT, or channel death

- Fair Scheduling (Stage 4):
  - Concurrent senders must not starve each other
  - Weighting must influence early scheduling behavior
  - No stream buffering beyond bounded per-producer pending frame
  - Scheduler must not deadlock if another producer is slow or stalled

- Encryption Reinforcement (Stage 6):
  - If passphrase mode is enabled locally, transfers must fail closed on decrypt errors
  - Nonce uniqueness must hold per transfer and per chunk
  - No plaintext downgrade in passphrase mode

- Passphrase Verification Handshake (Stage 9):
  - In passphrase mode, peers may exchange a bounded encrypted META handshake over the DataChannel to confirm passphrase match
  - Handshake META must use a transferId from a disjoint domain so it can never be routed as session META (reserved: transferId[0] high bit set)
  - Outbound sending UX must be gated on verification success to avoid wasted encrypted transfers under passphrase mismatch

- Protocol Compatibility Contract (Stage 10):
  - Peers must exchange sanitized capabilities (`v`, protocol range, feature sets) before transfers are treated as compatible
  - Compatibility requires protocol range overlap and bilateral required-feature satisfaction
  - Local ready advertisement and outbound send must fail closed until compatibility is confirmed
  - Inbound sessions received while incompatible must be aborted (best-effort) and must not be streamed
  - Capability state is RAM-only and must reset on teardown/reconnect

- App-Server Shutdown Determinism (Stage 11):
  - `/readyz` must fail closed during shutdown (`stopping=true`)
  - Shutdown must be bounded even with stuck HTTP sockets (force-drain after grace window)
  - Forced drain must not persist or log request data

- Signaling Per-IP Admission Controls (Stage 12):
  - Per-IP connection and message-rate caps must be enforced independently of per-socket caps
  - Proxy-supplied client IP headers (`X-Forwarded-For`) must be ignored unless `TRUST_PROXY=1`
  - Per-IP accounting state must be bounded in RAM and released when IP has no active sockets

- Signaling Room-Abuse Throttling (Stage 13):
  - `create-room` / `join-room` attempts must be budgeted per IP with deterministic cooldown on abuse
  - Cooldown enforcement must be independent of per-socket and per-IP message-rate caps
  - Room-op throttle accounting must remain RAM-only and be released when IP has no active sockets

- Join Enumeration Resistance (Stage 14):
  - `join-room` negative outcomes that reveal room presence (`missing` vs `full`) must emit an indistinguishable error surface
  - Join-deny response shaping (bounded delay) must be configurable and RAM-only
  - Join-deny shaping must not bypass or weaken room-op budget/cooldown enforcement

- Ephemeral Room Admission Auth (Stage 15):
  - Room admission key must be RAM-only and scoped to room lifetime (destroyed with room/process)
  - `room-created` must return a join key, and `join-room` must require a matching key
  - Join auth failures must fail closed through the same non-enumerating denial surface (`Join unavailable`)

- Log-Safe Secret Link Handling (Stage 16):
  - Join-link secret material (`roomJoinKey`, optional `passphrase`) must be encoded in URL fragment (`#...`) rather than query params, and since Stage 56 everything else a link says too (see there)
  - Client link ingest must remain hash-first with query fallback for legacy links, then strip secrets from both query/hash immediately after read
  - Secret-link handling must remain RAM-only and must not introduce persistence or telemetry

- Ephemeral Peer Identity + Owner Authority (Stage 17):
  - Each signaling connection must receive an ephemeral RAM-only `peerId` (destroyed on disconnect/process death)
  - Each room must maintain an in-memory owner identity (`ownerPeerId`) and enforce owner-only privileged operations
  - Non-owner attempts for privileged room operations must fail closed (`Owner privileges required`)
  - Owner departure with remaining peers must deterministically transfer ownership in RAM-only state

- Owner Control UX Gating (Stage 18):
  - Client owner controls (`rotate-room-join-key`, `close-room`) must be locally gated to owner role and fail closed when signaling is unavailable
  - Client authority state (`peerId`, `ownerPeerId`, local role) must be RAM-only and reset on disconnect/cleanup
  - Client must handle owner-governance signaling events deterministically (`room-key-rotated`, `room-owner-changed`, `room-closed`)
  - Owner disconnect transfer must deterministically promote the remaining peer and unlock owner controls without reload

- Owner Operation Abuse Throttling (Stage 19):
  - Owner-op messages (`rotate-room-join-key`, `close-room`) must consume a bounded per-IP budget with cooldown
  - Exceeded owner-op budget must fail closed with `Too many owner operations; retry later` and bounded `retryAfterMs`
  - Owner-op throttling must also apply to non-owner abuse attempts and remain RAM-only

- TURN Secret Hygiene + Relay Required Aggregation (Stage 20):
  - Dynamic TURN runtime config must fail closed when `TURN_AUTH_SECRET` is weak (placeholder or length < 16)
  - Relay local gate must fail closed before runtime when relay secret/TTL env is invalid
  - CI aggregate required status (`required-checks`) must fail if any required upstream job fails
    (`fast-checks` always; `full-e2e` and `relay-required` on `main`, schedule and manual runs)

- Metadata (Stage 7):
  - META is optional and must be one-shot per transfer (duplicates abort the session)
  - META must be bounded in size and must not be persisted beyond the session
  - META may improve UX (filename/progress) but must not change stream integrity semantics

- Delivery Receipts + Peer Abort (Stage 8):
  - Receiver may send a bounded receipt META (`{ v: 1, kind: "receipt", ... }`) after completion (saved/discarded)
  - Receiver cancel/abort may send ABORT to request the sender stop sending (best-effort)
  - Control messages must be P2P (DataChannel) and must not depend on signaling availability
  - Control handling must not add per-CHUNK overhead beyond constant-time type filtering

- Nonce Domains (Stage 21):
  - One AES-GCM key is derived per transfer; no two messages under it may share a nonce, in either direction
  - Payload chunks use indices `0 .. 0xFFFFFFEF`; the receipt uses `0xFFFFFFFE`; transfer META uses `0xFFFFFFFF`
  - Receipt and META ciphertexts must not be interchangeable (distinct AAD domain)
  - A sender must fail closed rather than emit a chunk index above `MAX_CHUNK_INDEX`

- Flow Control (Stage 22):
  - When both peers advertise `flow-v1`, the sender must keep at most its window (48 chunks) unacknowledged
  - The window must stay below the receiver's bounded queue; the Stage 3 overflow abort remains the last line of defence
  - ACK values are untrusted input: they may only move the window forward and never past what was sent
  - Cancel, abort and channel death must release a sender waiting on the window
  - Without negotiated `flow-v1`, no `MSG_ACK` is sent and no window is applied
  - Flow control must not add buffering on either side
  - Since Stage 51 a connection has a window of its own as well; see "What Is On Its Way" below

- Download Mode (Stage 23):
  - Holding a received file in memory is allowed only in the receiver-selected download mode
  - It must use no browser storage API and must be bounded by one shared byte budget, enforced on bytes that actually arrive
  - A file that does not fit must be refused before any of it is kept, and the sender told why
  - Every held file must be released on removal, on any session end, and on page unload

- App Server Request Safety (Stage 24):
  - No request may terminate the app server
  - Only the shipped browser client is served: no tests, build sources, dotfiles or unknown file types
  - Static requests accept `GET` and `HEAD` only

- Session Recovery (Stage 24):
  - A failure before a room is entered must leave no open socket and no disabled control behind
  - A host that has shared an invite keeps its room through a peer drop-out and through a signaling outage
  - Recovery state is RAM-only and is cleared on cleanup
  - Passphrase verification must converge whenever both devices hold the same passphrase, or none, however they
    came to it; a device whose passphrase changes or is taken out must prove itself unasked
  - Inbound handshake work must stay rate limited; of the proofs that come too soon, the newest waits for its turn
  - ABORT and META control frames must be processed in arrival order, except for a proof that waits for its turn
  - Every session ending the person did not ask for must be explained on screen
  - The dashboard must state one next action for every reachable state

- Signaling Payload Boundary (Stage 24):
  - The client may send only these application messages through the signaling server:
    `ready` (readiness and crypto mode) and `capabilities` (protocol versions and feature names),
    alongside SDP and ICE candidates
  - Nothing about a file (name, path, type, size, count, or any hint derived from them) may go through
    signaling; it belongs on the peer-to-peer channel, encrypted in passphrase mode
  - `npm run scan` fails if any other application message type is sent through signaling

- Connection Binding (Stage 25):
  - Every passphrase key the dashboard uses must be derived from the connection: both devices' fresh
    link nonces, the direction, and the transfer ID (`deriveLinkSecret` + `deriveTransferKey`).
    `npm run scan` fails if the dashboard derives a key from the transfer ID alone
  - The binding is a required capability and has no fallback: without the peer's nonce there is no key,
    and without a key nothing is sent
  - A peer nonce equal to the local one must be refused
  - A transfer ID must be accepted at most once per connection, and at most one receipt may be
    encrypted per transfer
  - With a passphrase: metadata must be present, encrypted and state the file size; a plaintext
    receipt must never confirm an encrypted transfer
  - A receiver must keep nothing unless the bytes it received match the size the sender stated;
    a sender must not show "delivered" unless the receipt states the number of bytes it sent

- Hostile Peer Bounds (Stage 25):
  - The receive queue must be bounded in chunks as well as in bytes
  - Concurrent inbound transfers and transfers per connection must be bounded; a refused transfer is
    answered with an abort
  - A frame the decoder cannot accept must end the connection and be explained on screen; it must
    never be swallowed
  - Non-binary DataChannel messages must be ignored
  - The dashboard must send at most a fixed number of files at once and queue the rest; nothing
    queued for one connection may be sent on the next, except to continue with the same device
    after a dropped connection (Stage 26)

- Receive Target Safety (Stage 25):
  - The output name is chosen only after the sender's metadata had its chance to arrive (first CHUNK or END)
  - An existing file must never be opened for writing: uniqueness is part of the name, never appended
    after length limits are applied, and concurrent transfers resolve their targets one at a time
  - A file a failed or cancelled transfer created must be removed again

- Signaling Server Robustness (Stage 25):
  - Every WebSocket must have an `error` listener before the connection handler can return
  - Refused and kicked sockets must be dropped by the server within a bounded time and must not
    count against connection caps
  - With trusted proxies the client address is the Nth entry from the right of `X-Forwarded-For`
    (N = trusted proxies), validated as an IP address; IPv6 clients are counted per /64
  - An address over its message budget must only cost the sockets that sent more than an equal share
  - Rate windows and cooldowns must outlive the sockets that caused them
  - A runtime error on a listening server must not stop the process

- Session Entry (Stage 25):
  - At most one signaling socket may exist per session; an attempt to enter a room must always
    settle (entered, refused, timed out, or superseded)
  - A connection attempt without an open channel must end at a deadline, with the room kept for the host
  - Files staged for one session must not survive `cleanup()`
  - Relay settings in invite links must travel in the URL fragment

- Dropped Connections And Resume (Stage 26):
  - A peer link that closes must not end the session: the room is kept and the connection is
    offered again, for a bounded time (`LINK_RECOVERY_MS`); after that the session ends
  - A device that leaves on purpose must say so, and the other device must end without waiting
  - Everything needed to continue a transfer must live in the tab's memory only, be bounded in
    number, and be released after a fixed time (`RESUME_HOLD_MS`), by `cleanup()`, and on unload
  - A transfer may continue only on a connection that passed every check a new transfer needs,
    and only to the device it was sent to (the per-session marker in `ready`)
  - The sender must continue from bytes the receiver confirmed, never from bytes it only sent
  - The receiver must never accept an offset beyond what it has written, or a different total for
    the same file id; an offset it cannot honour is refused and nothing partial is kept
  - A continued transfer is a new transfer: new transfer id, new key, its own receipt
  - A file completed before the drop must be confirmed again, never saved twice
  - At most one receive loop may work on a file at a time: a transfer that names a file an
    earlier attempt is still working on must wait for that attempt before it is decided, for
    a bounded time (`INBOUND_ATTEMPT_WAIT_MS`), and be refused after that

- Screen Wake Lock (Stage 26):
  - The lock may be held only while a transfer runs or waits to continue
  - A browser without the API, or one that refuses it, must behave exactly as before

- Overall Progress Of A Run (Stage 27):
  - The totals of a run (`run`, `runFiles`, `runBytes`) may travel only in a file's META,
    peer-to-peer, and must be the first thing left out when the META would not fit
  - They are for display only: they must never decide whether a file is accepted, complete or
    kept, and a value that makes no sense must be ignored, never fail a transfer
  - The sending side must count bytes the receiver confirmed, never bytes it only handed to
    the connection
  - On the receiving side a file must count once per run, however many attempts it took
  - The tallies may hold counters and file ids only, and must be cleared by `cleanup()`
- What The Page Says While Files Move (Stage 28):
  - The page may say "directly" or "through a relay" only when the connection's own
    statistics show it; a peer-reflexive candidate must never be called direct, and no message
    from signaling or from the peer may set it
  - Reading the route may look at candidate types only: no address, port or server name
  - ACKs that arrive after a transfer's last chunk may be counted for the overall line only:
    they must open no window, change no resume offset and never count more than was sent;
    "Delivered" still takes the receipt
  - A file that was sent and is not confirmed is in progress: the title, the screen wake lock
    and the question before the tab closes must treat it so
  - The overall line must stay outside live regions
  - What a transfer row says is wording: no decision may read it
- The Front Door (Stage 29):
  - The page must load nothing from another site: fonts, scripts, styles and pictures are
    served by it
  - The intro is the loading screen: it must never open onto a landing page that is not
    there, must never need a click, and must never stay for good; when the landing page
    cannot be fetched it must give way to the app
  - A visit that starts on the dashboard (a join link, a dashboard link) must not fetch the
    landing page's script, and no page load may fetch a QR library: each is fetched when it is
    first needed (since Stage 30 the landing page's HTML is part of `index.html`, out of sight
    on such a visit)
  - Something that could not be fetched must be said, must leave nothing half done, and must
    be fetched again when it is asked for again
  - Every weight a stylesheet asks of a font the site serves must have a file
  - The landing page must say nothing the app does not do; its example must be labelled as
    one and use the dashboard's own words
  - With motion switched off the intro must not play and the example must not move
  - Fetching on demand must not touch browser storage: what is fetched lives in the page
- Found on the Web (Stage 30):
  - Everything the landing page says must be in `index.html` as HTML, the folded guide
    included, so that it can be read without running anything
  - That HTML must be what the current source draws: written by `npm run build:embed`, never
    edited by hand, and committed with the bundle
  - The browser's first drawing of the landing page must match that HTML exactly; the landing
    page's script takes it over and must not draw it again. Nothing in that first drawing may
    depend on the device, the clock or the window
  - The intro and "About Atonashi" must wait for the landing page's `data-ready` mark, never for
    its HTML, which is there from the start
  - How a browser is driven must not change what it is shown: search engines run pages in
    automated browsers. Test pages ask for the dashboard with `?e2e=1` or `?dashboard=1`
  - A visit that opens on the dashboard must not show the landing page's HTML, not even
    before `app.js` has run
  - A join link must ask search engines not to keep it (`noindex`, no canonical address)
  - The Google Search Console tags (`google-site-verification`, one for each address the site
    was verified at) must stay in the head of `index.html`: without them it stops being verified
  - Nothing written into the HTML may need a style attribute: the Content Security Policy
    refuses them
  - The comparison may say only what anyone can check about the other products, must keep
    the questions on which Atonashi answers No, and must say when something else is the
    better choice. It stays a table named by its heading, readable down to 320 px
  - `robots.txt` must not keep search engines out of the page or of anything it needs to be
    drawn; the server serves it, `sitemap.xml` and `indexnow-key.txt` by name at the top only
- Installable as an App (Stage 31):
  - Atonashi must be installable without a service worker, and nothing may be kept on the
    device to make it so
  - The manifest is served only by its name at the top, as `application/manifest+json`, and
    every icon and screenshot it names must exist at the size it names
  - The installed app opens on the dashboard and is otherwise the website
  - "Install app" may show only while the browser offers it, never in the HTML, never while a
    room is open, and only where its bar keeps to one row. Pressing it opens the browser's own
    dialog, which Atonashi neither imitates nor suppresses
- Nearby Devices, Messages and Speed (Stage 32):
  - A message is shown and never saved, joins no run, is not continued after a drop, and is
    sent only to a peer that advertises `text-v1`; the receiver refuses one that says, or
    turns out to be, over 64 KB
  - No thumbnail makes a copy of a file
  - The security code comes from both devices' certificate fingerprints, has forty bits, and
    is the same on both screens for one connection
  - A device's network address is never sent to another device; nearby presence is memory
    only, while the first screen is open with Visible ticked
  - Behind Cloudflare the address is the visitor's, from `CF-Connecting-IP`, and that header is
    read only when the entry a trusted proxy gives is one of Cloudflare's addresses
  - Nothing connects nearby unless the device asked accepts, and a room is handed over once
- Offers, Vanished Devices and Join Codes (Stage 33):
  - When the receiving device asks before each batch, nothing of a batch is sent before it
    accepts the offer, and only the files an accepted offer lists are let in
  - A beat is sent only to a peer that advertises `alive-v1`; three seconds with no byte
    received on any candidate pair end the connection, and a browser without per-pair counts
    is not watched
  - A peer connection that was never used and fails to make its own description is replaced
    once; nothing else is retried that way
  - Only a join code's room number reaches the server, and a room number works once
  - A join code is checked by CPace bound to both certificates and both greetings of the
    connection; nothing is sent or taken before the codes match, and a mismatch ends the
    session on both devices
  - A verified device answers a passphrase proof from a device still proving itself
  - A page looks for devices nearby only once it has started, so a page opened from an
    invite link is never listed
- Several Devices (Stage 34):
  - A room holds two devices until its owner adds a seat, at most nine with the owner; a seat
    goes when its device is gone for good, is removed, or the owner takes it back
  - The server passes signals only between the owner and one guest; a guest hears of no other guest
    before both have joined in (Stage 53)
  - Every guest has its own connection, checked on its own (passphrase proof or join code),
    with its own security code, transfers and offers; a batch goes only to ticked devices that
    pass their own checks, and the Send gate names the device that blocks it
  - One device leaving, failing its code or being removed ends only its own connection; the
    session ends with the last one, as with a single guest
  - A room made with a host key passes to no guest while its owner reconnects; only that key
    makes a device its owner again
  - A device's name is its kind and browser from the user agent, and nothing else
- Location, Alerts, Cloudflare and the Live Check (Stage 35):
  - A location is only overwritten in place: the file keeps its size, name, type and date,
    nothing outside its metadata changes, and nothing is decoded or encoded again
  - With Remove location ticked, Send waits for the check, and every file a location was
    found in goes as its cleaned copy; a file that could not be fully checked is said so
    before it is sent
  - No alert, pop-up or title names a file, a message, a device or a person; pop-ups close
    when the page is in front again
  - The Worker and its Durable Object keep nothing: no storage, cache or storage binding, and
    Workers Logs, traces, Logpush and source maps off
  - Both servers serve the same files with the same headers, endpoints, close codes and
    limits, from shared code
  - The live site is compared with the public repository several times a day, in public
- Connecting Without Internet (Stage 36):
  - Without the server, nothing is sent to anything but the other device: no ICE servers, no
    request to any site
  - A code carries only how to reach its device (ICE credentials, certificate fingerprint,
    DTLS role, host addresses) and, in the first device's code, the passphrase; every field is
    checked before any SDP is made of it
  - The first device makes a new offer each time it shows its code, and one is made with a
    passphrase if none was set
  - Each connection proves its passphrase and shows its security code before anything is
    sent, as with the server
  - The server's messages travel as app frames only between two devices connected without
    it; in a room such a frame is ignored
- Quantum-Safe Keys, Fingerprints, Hidden Address, Hidden Details (Stage 37):
  - Between two devices that both offer `pq-v1`, no key is made without the ML-KEM-768 and
    X25519 secret; with an older device nothing claims to be quantum-safe
  - The quantum-safe exchange and the fingerprints travel on the data channel only, and a
    fingerprint is always sealed and bound to its file
  - A match is shown only when the other device's fingerprint opened and is equal to this one's
  - With Hide my address on, no connection is made without a relay, and no STUN server is asked
  - Cleaning happens on the device before sending; a file that cannot be cleaned without
    breaking it is sent as it is, and the summary says so
  - Nothing of this is kept anywhere but the page's memory
- Atonashi's Relay (Stage 43):
  - Data goes through the relay only when no direct route has opened (8 seconds, or the
    connection has failed), or when a device hides its address or takes only relays and has no
    TURN server of its own
  - Only the device that made the room asks for a relay session, after it has closed its own
    direct attempt, so two devices are never left on different routes
  - Nothing leaves a device for the relay unsealed: AES-256-GCM, keys from the devices' own
    ML-KEM-768 and X25519 exchange, a counter in every nonce; a record that does not open, in
    the order it was sealed, ends the connection
  - The security code and the passphrase proof are bound to the relay exchange, whose first
    part is committed to before the second is seen
  - A device hiding its address on the relay sends the other no description and no candidate
  - The relay passes binary messages between the two holders of one session's tickets and
    nothing else; a ticket is good once, for 60 seconds; it keeps nothing, and its daily count
    lives in memory only (attached to the sockets on Cloudflare, never in storage)
  - Past the day's allowance, sessions end and new ones are refused until 00:00 UTC, and both
    devices are told why
- Sealed Files, More to See Once, a Screen Shown Live (Stage 45):
  - A sealed file is made and opened on the device: no server sees the file or its words, and
    nothing of it stays anywhere but what the person saves
  - The words are seven of 1,296 (72 bits), drawn by the device; nobody types words in to
    seal, and words that sealed something are not used again
  - Each piece is sealed with AES-256-GCM, bound to the header and to its place, under a key
    from the words by PBKDF2-SHA-256 at 600,000 rounds and a new salt each time
  - A header outside what Atonashi makes (another version, rounds outside 100,000 to
    10,000,000, pieces outside 64 KiB to 16 MiB) is refused before any work is done
  - Nothing of a sealed file that does not open, or is cut short, is saved
  - Show only takes photos, videos, recordings and texts, known by their bytes on both
    devices: at most ten at once and 200 MiB held unseen; a photo up to 25 MiB, a video or a
    recording up to 100 MiB, a text up to 1 MiB; anything but a photo goes only to a device
    that offers `view-media-v1`
  - A screen is offered only on a checked connection that is not through Atonashi's relay, and
    nothing of it is sent until the other device presses Watch and asks for it
  - The descriptions for a screen go over the connection itself and carry no addresses
  - A connection carries one screen at a time, and once nobody is watching or asked to, the
    browser stops taking the screen
- Talk Live, Sealed Notes, Browsers Without WebRTC (Stage 46):
  - A call is offered only on a checked connection that is not through Atonashi's relay, to one
    device at a time that offers `call-v1`, and nothing of it is sent until that device
    presses Answer
  - The microphone is asked for only by a press of Talk live or Answer, and the camera only by
    Camera on or Switch camera; Hang up or a call unanswered after 45 seconds stops every track
    at once, and so does a lost connection, but for a call that goes on (Stage 55)
  - Each connection keeps one sound and one picture transceiver for calls, made by the device
    that answers the first call and used again for every later one
  - A request to watch a screen or to answer a call gets exactly one reply: the description,
    or a word that it was not taken. The device that asked waits for it and takes its request
    back only if none comes within 15 seconds. When two requests cross, the device that gives
    way takes its own back and makes it again once the other is answered
  - A sealed note is sealed and opened on the device and is only ever the link's fragment: no
    request, socket or server sees it, and the page takes it out of the address bar as soon as
    it has read it
  - A note is at most 1,000 bytes of UTF-8, padded to 64, 128, 256, 512 or 1,024 bytes, under
    seven words of 1,296 (72 bits), PBKDF2-SHA-256 and AES-256-GCM with its header as
    associated data; a version, rounds or size outside these is refused before any work
  - A note ends a day, a week or a month after it was sealed, on the full hour, and there is no
    other choice. Its link says when, and a changed end does not open. A note that has ended is
    refused before any words are asked for; those of before Stage 54 end on 31 January 2027
  - Closing the note sheet clears the note, the link and the words from the page
  - A browser without WebRTC connects through Atonashi's relay from the start, or not at all; it
    is never offered a call or a screen
  - The rooms show no device as nearby whose visit Cloudflare marks as through Tor (T1), and
    only the site's own front sets that mark: one a visitor sends is dropped
- The App's First Name (Stage 51):
  - The app was called Ephera until December 2026. The name stays wherever devices, files and
    servers already agree on it, so that pages still open, sealed files and links already sent go
    on working: in the labels of the keys, the security code, the spoken codes and the relay's
    certificates, at the start of a QR code that connects without internet or checks the security
    code, in the first line of a sealed file, in the header the site's front sends the rooms, and
    in the names of the Workers and of the object that holds the rooms
  - A sealed file ending in `.ephera` can be chosen like one ending in `.atonashi`; the old ending
    is not written any more
  - The old address goes on carrying the rooms and the relay for pages still open there, and sends
    every page visit on to the new one with its path and query
- What A Message Can Cost (Stage 51):
  - Whatever goes wrong over a message closes the connection it came from (`1011`) and touches no
    other: one server holds everyone's rooms
  - Secrets are compared by their bytes, in the same time whatever they hold, and at any length
- The First Click (Stage 51):
  - Nothing is made ready then that can hold the page. An audio context, which waits for the
    computer's sound service, is made only as a person calls, answers or watches, with several devices
    or through the relay, and in Safari for the chime
- Back From Another Network (Stage 51):
  - A device that enters a room it is already in takes the place of its old connection, which is
    closed: known by the room's host key, or by the session marker it entered with, and always with
    the room's join key. Nobody else gets in that way, nor does a device that gave no marker
  - The room has as many devices, the same owner and the same seats afterwards. The guests are not
    told that a host left which only changed its connection, and the room passes to nobody
  - The host knows a device that comes back by its marker, whether or not the connection with it
    broke: it is the same line in the list, and its transfers go on
  - A device back at the server whose connection goes through the relay is asked for a word at once,
    and until it answers may be no quieter than on a direct connection. Bytes that were still on
    their way are no answer
  - When the browser says that there is a network again, the next attempt does not wait, and the
    pauses after it begin again
- What Is On Its Way, And What A Row Says (Stage 51):
  - Between two devices that both advertise `flow-v2`, not through Atonashi's relay, everything one
    sends the other shares one window (`client/flow.js`) on top of each transfer's own 48 chunks. It
    follows what the connection has been seen to carry, and is never more than 384 KiB on a short
    way, or 32 KiB for each millisecond of a longer one's round trip, of which at most a second counts
  - Looking for room and taking it are one step: two transfers never take the same room
  - The window never holds everything back: with nothing on its way one chunk may always go, and one
    chunk of a message or an offer may go whatever is on its way
  - A way that has run empty is filled at the best speed seen, two chunks ahead at most. A chunk
    that waits for its time goes at that time or at the next confirmation, whichever comes first, so
    a page whose timers are slowed down goes on sending
  - The beats that push a chunk are those of Stage 33 and say nothing. They follow a chunk only under
    this window, at most 14 of them, and only until the first chunk on the empty way is confirmed
  - On a connection of its own to a device that advertises `alive-v1`, no packet waits alone until the
    other browser confirms it: beats go in twos, and two answer the end or the abort of a transfer,
    every message about one, and the confirmation that leaves nothing of one on its way. Firefox
    before version 146, which sends with other code, sends single beats and no such answer. A beat
    is never answered, so two devices never go on answering each other
  - What it follows is only ever what the other device confirmed, and confirming early, late or never
    can change how fast that device is sent to, and nothing else. An answer that confirms no chunk
    only says how long the way is, and never that it has become longer
  - While a transfer goes on, its way counts as longer only when two chunks say so, the second sent
    after the first was confirmed, and both found the line idle: a queue in front of it is no way
  - It holds sizes and times, nothing of what is sent, and starts from nothing on a new connection
    and whenever this one may have taken another way
  - A sending row, its speed and the time left count what the other device has confirmed. Towards a
    device without `flow-v2` they count what was handed over, as they always did, and its files keep
    to the 48 chunks alone; so do files through the relay, where every confirmation counts as a
    message
- The Shared Page (Stage 52):
  - It is in the memory of the devices that have it open and nowhere else. Closing it takes it out of
    that device at once, and the last device to close it ends it
  - Nothing on it goes to a device before the person there opens it, and nothing is taken from a
    device that has not opened it. Whoever is asked is told first how many others see it
  - It goes only to a device that offers `board-v1`, over a connection that is checked, sealed with
    AES-256-GCM under a key made for the page alone, for that connection and that direction. No number
    is used twice with a key, and a message whose number has passed is not taken
  - The length of a message is a multiple of 256 bytes, whatever is written; only a piece of a picture
    is as long as it is
  - In whatever order the same changes arrive, and however often, every device ends with the same page
  - A picture is drawn anew before it goes on the page: nothing that was hidden in its file goes along
  - A device puts at most 4,000 lines and texts and 300,000 places on a page and takes at most twice
    that. A line has at most 1,000 places, a text 1,000 characters, a picture 4 MiB and 4,096 px on a
    side
  - Where somebody points is told and not kept
  - Undo takes back what its own device did, and nothing that another has changed since
  - The last copy of a page is not closed without asking, unless it has just been saved. The quick
    exit asks nothing
  - Files through the relay follow what the line carries only while a page is open on both devices
- Words Among Three People (Stage 52):
  - Any two of three sets of eight words give the seven, and one alone says nothing about them: each
    is a point of a line modulo a prime, whose slope the device draws anew with every seven words, each
    as likely as the next
  - A sealed file or note is the same whether its words are split or not
  - The sets are on the screen and nowhere else, and go with the sheet

- Calls That Work, or Say Why Not (Stage 52):
  - Nothing the page does to a sound outlasts it: a browser that would turn the device's own
    microphone down for one loudness is not asked for it, and the page evens out what it sends
  - What keeps this device from being heard or seen is said in the call, and the other device is
    told whenever nothing comes from this one's microphone
  - A call needs neither a microphone, a camera nor a sound output of this device: it goes on with
    what there is
  - What comes round between two devices in one room is turned down by the one that plays it, or by
    the one that sends it where the other's page cannot, never by both; and the call says so. Nothing
    of the sound is kept for that but its last two seconds, in the browser, while the call lasts
- Nothing Dropped Without a Word (Stage 52):
  - A file starts only while the connection is open. One that was accepted and has not started when it
    goes is kept as one that waits in line is, and goes on with the same device only
  - Whatever will not go on has a line that says it was not sent, and why
  - An offer goes to the device it was made for, and once the connection has passed every check
- Everyone Sends to Everyone (Stage 53):
  - Two guests are connected with each other only where the device that made the room has turned it on
    and both have joined in. Each is asked first, and told what the others will see of it
  - They are introduced over connections that are checked, with a secret of 16 random bytes made for that
    pair, and check their own with it before anything else goes over it. The server is told nothing of it
  - What goes through the device that made the room is sealed between the two. It learns how much passes
    and when, and has none of it to read
  - Each pair has a security code of its own, which shows whether that device stands between them
  - A yes or no counts for as long as the room. Whoever leaves, and everybody once it is turned off, is
    connected with the device that made the room alone
  - Everybody in a call is told how many others are in it, also those that a guest brought in: each device in
    the middle adds up the ones behind it, and says it again whenever somebody comes or goes
- Printed and Not Kept (Stage 53):
  - What is sent to be printed goes only to a device that can print it, is held in the memory of its
    page alone and let go once the person says it is done, or with the session. The page never offers it
    as a file, and says that a print window can make one
  - The printer is told no name but "Page"
- Scan a Paper (Stage 53):
  - Photos and pages are in the memory of the page alone and go with the sheet; nothing is saved to the
    device
  - What is blacked out is black in the photo itself from that moment on
  - The PDF holds pictures and nothing else: not when, where, by whom or with what it was made
- By Light (Stage 53):
  - Nothing goes over a network of any kind, and nothing comes back to the sender
  - What arrives is shown only once its SHA-256 is the one that was sent with it
  - The sheet says that the picture flickers, offers three codes a second, and says that whoever films the
    screen can read it
- Other Ways to Call (Stage 53):
  - A microphone behind a button to hold is on from the press to its end and never longer, whatever takes
    the press away
  - Watching a room is begun on the device that stays in the room, never from afar. That device says for as
    long as it watches that it does; the one who watches is heard there only while a button is held, and is
    told from the start where it comes through the relay and so cannot last
  - Neither is offered to a device that does not know it
- A Voice, and What It Says (Stage 53):
  - Nothing of the wave that came in is in a disguised voice, and the page says that it is hard to
    recognise, not that it cannot be
  - A voice is written down on a device of the call or not at all, never by a server. The lines go to
    those devices only that ask for them, sealed like the call, and stay on the screen for seconds
  - In Chrome and Edge what is said goes out, and is recorded, from the first word on, whatever the sound output of this
    device does, and a call says when nothing comes out of that. Firefox and Safari cannot run a page's sound without an
    output: there it holds for a voice that does not go through the page, as in a direct call of two or a recording that
    is not disguised
- Nothing Missing Without a Server (Stage 53):
  - Whatever two connected devices do with each other they can do with no server in reach. What they need for
    it later is fetched while there is a network, or the page does without it
  - A room is never silent for want of something that listens to it
- Nothing Kept by the Browser Either (Stage 53):
  - Every control refuses to be remembered, through the form it belongs to, and a field of one line by itself as
    well. None is a password field, and none asks for a spelling check
  - A page that is opened again, with Back or in a tab brought back, starts as a new one: no tick stands there that
    the app does not know of
- Nobody Told by the Browser Either (Stage 54):
  - Every control belongs to a form, those made by a script too. No form is ever sent. Each has the address of a
    search, and every field to type in is alone in one of its own, so that Chrome does not ask Google what the fields
    are for
  - Enter in a field of one line does what a phone's keyboard calls the key, and nothing else: go, go on to the next, or
    put the keyboard away
  - No words are suggested for what is typed, and no spelling is checked
  - Whatever people send, and every sentence that names a file or a folder of theirs, is marked so that a browser's
    own translator leaves it out
  - Every answer, the one that opens a socket too, carries `Report-To` and `NEL` with nought days: no browser reports a
    failed connection to anybody
- A Button Stays under the Pointer (Stage 54):
  - A pointer alone changes how something looks, never its place or its size
  - A button may give way to a press, and the place it is pressed on stays: a press that began on it is heard
  - Whatever a person does on the page counts as using it: a file chosen or dropped, and a press or a word that comes
    without a pointer or a key
- A Call Goes On (Stage 55):
  - When the connection to somebody in a call breaks, their place is held for a minute at most, however often it
    breaks meanwhile. With nobody else in the call the microphone and the camera of this device give nothing until it goes
    on, the card says so, and Hang up ends it
  - It goes on by itself and nobody is asked, so it does with no other page than the one the place is held for. Each of
    the two proves that it is that page, with a secret of that call and the certificates of the new connection, once this
    has passed every check. Without a proof nothing is sent
  - The secret goes from one device to the other over the connection of the call and is gone with it. No server is told of it
  - It goes on as it was: a microphone that was off stays off, and a button that was held down has to be pressed anew
  - With a device that does not know how to go on, a call ends with its connection, and so it does without internet, where
    nothing but codes swapped anew brings the two together
  - A page that watches a room keeps its sound on while it waits for that, and no longer: Safari would start none when the
    room is back
- What a Request Taken Back Leaves (Stage 55):
  - The transceivers it added are used by the next request on that connection, and never stopped: Chrome and Safari would
    take the next ones for them, and nothing asked for later would come about
- A Code That Was Replaced (Stage 55):
  - A room gets none of its last hundred numbers again, so whoever types a code that was replaced reads that no room
    has it
- Nothing of a Room in an Address (Stage 56):
  - Whoever delivers the site can write down every address it is asked for. None names a room, a connection, or anything
    that is sent, said or written
  - All that an invite link says is in its fragment, the room as well. The query is read for links made before, and by
    tests
  - No socket has a query. A ticket for the relay goes among the protocols the page asks for, and the answer names the
    relay's own protocol and nothing else
  - The Privacy page says that Cloudflare hosts the site and handles IP addresses to deliver it, and links to its privacy
    policy. That nothing is written down or kept it says of Atonashi's own servers, and of nobody else
  - An invite followed on a page that is open begins it anew, as in a tab of its own. Where something would be lost by
    that it is not opened, which is said, and in the room that the page is in already nothing happens
- Always at Hand (Stage 53):
  - The button to hold and the one that ends a call are in sight in every window, however low, without scrolling
  - In a call of several, one's own picture covers nobody's face
  - A call can be answered, declined and ended whatever is open, and the buttons of what is open stay in reach beside it
  - Nothing is answered by a press that began before the call could be seen
  - A call that ends, and not by this person's doing, says why in its place
  - Whatever arrives behind an open window is told over it, and nothing but the person closes the window

If a behavior is not listed here, it is forbidden.
