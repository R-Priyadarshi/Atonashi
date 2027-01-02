# Manifesto

Atonashi carries things from one device to another. It does not store them, it does not own them, and when the carrying is done it remembers nothing.

Everything here follows from that, and comes before every feature, every deadline and every good idea.

## I. It keeps nothing

Atonashi will never

- write what people send, or anything about it, to a disk, a database, a cache or any other place that lasts
- keep a log with anything of theirs in it, or count and measure what they transfer
- offer a backup, a recovery, an undo or a history
- let anything live longer than the session it belongs to

When a transfer ends or runs out of time, it is gone for good. That is not a fault. It is what Atonashi is for.

## II. Nobody has to be trusted

Atonashi will never

- ask for an account or a registration
- ask for, guess or store who somebody is
- give whoever runs it a way to what people send, or have a master key or a back door
- be built so that what goes through it could be read on the way

Whoever runs it must not be *able* to look. A promise is not enough; it has to be made that way. This goes for Atonashi as for everyone else.

## III. It carries, it does not store

Atonashi will never

- treat files as something to be managed, sorted or collected
- process files on a server
- send a file through a server where the two devices can reach each other, unless the person asks to hide their address
- put convenience above any of this

It is there only while something is moving.

## IV. What it understands, it forgets

Atonashi may look at a file on the device: to show it, to clean it, to warn about it. It will never

- keep a summary, a description, an index or anything else a machine worked out from what people send
- keep a preview or a thumbnail after the session
- let anything learned from a file outlive the file

## V. Everything ends

Atonashi will never have

- a room or a channel that stays
- a link that does not expire, or a way to switch that off
- a session that survives a restart
- a "Remember me"

Forgetting is not a setting.

## How that is built

- **Directly, where it can be.** What people send goes from device to device over WebRTC. Servers introduce the devices to each other. Atonashi's relay passes their connection on where they cannot reach each other, where one of them hides its address, or where a browser has no WebRTC. No server reads, keeps or inspects what is in a file.
- **Always sealed from end to end.** It is not a choice. What goes through the relay is sealed on the device before it leaves, is held only while it is passed on, and cannot be read, changed, dropped or replayed without the connection ending.
- **A server keeps nothing, wherever it runs.** On Cloudflare all rooms are in the memory of one Durable Object. Its storage, the cache and every other kind of storage there stay unused, and the scan fails on any of them.
- **No address says who meets whom.** Whoever delivers a site can write down the addresses it is asked for. So nothing that names a room or a connection goes into one: what a link says stands behind the `#`, which browsers never send.
- **What a file says about somebody goes only if they want it to.** The place, the camera, names and times are taken out before a file is sent, unless the person unticks it.
- **A sealed file belongs to whoever made it.** It is made and opened on the device. No server sees the file or its words, and Atonashi keeps neither.
- **A sealed note never reaches a server.** It travels behind the `#` of its link. The page takes it out of the address bar once it is read, and holds it only while it is on the screen. It ends after a day, a week or a month, as its maker chose, and no choice is without an end.
- **A call is never recorded.** It goes between the devices in it, or sealed through the relay. Nothing of it is kept on any of them or anywhere else, and the size of what passes says nothing of what is said.
- **Memory is cleaned up at once.** Buffers are overwritten after use, addresses of files in memory are taken back, and connections are closed when the session ends. Nothing is left to be cleaned up later, and nothing is called temporary that could stay.
- **Files are streamed and not gathered.** The one exception is a receiver who chooses downloads in place of a folder: then a file is held until it is whole, and within a limit ([What must stay true](docs/INVARIANTS.md)).
- **Nothing personal where the system keeps it.** A pop-up and the title of the tab say only what kind of thing has arrived, never a name or a message, and pop-ups close when the person is back.
- **No reason for a browser to tell anybody.** The page asks for no spelling check, no suggested words and nothing to be filled in. It tells a browser's translator to leave out what people send, and takes back what whoever delivers the page would have a browser report.
- **Code by others is looked at first** for anything it would store.

## What it will never become

- Something that has to remember in order to work.
- Something that grows by giving up one of these rules.
- Something that follows, profiles or recognises the people who use it.
- A place where one needs an identity or an account to meet somebody or to share something.

## Six questions for every idea

1. Does it have to store anything of a person's?
2. Does it need to know who somebody is?
3. Does it send their data through a server? Only introducing two devices and the relay above are allowed.
4. Does anything of it stay after the session?
5. Could whoever runs Atonashi get at what people send through it?
6. Does it leave a trace of what was sent?

One yes, and it is not built.

## Changing this page

It may be changed to protect people better: less data, shorter lives, fewer gaps. No change may take a promise back.

Atonashi is not a file sharing service with some privacy added. It is a way from one device to another that refuses to remember. When it forgets, it works.
