// Everything the app does, in a few words each (EverythingSection), and where the guide says how
// (HowToUseSection): the chapter and the entry there. Each group fills whole rows, of three or two.
export const everything = [
  ['Send', [
    ['Files and folders', 'Any kind, and a folder keeps its layout.', 'Send', 'Choose a folder'],
    ['Drop or paste', 'Anywhere on the page, screenshots too.', 'Send', 'Dropping files'],
    ['Eight devices at once', 'Each one accepts or declines for itself.', 'Invitations', 'Several devices at once'],
    ['Everyone to everyone', 'Every device in the room can send to every other.', 'Invitations', 'Everyone sends to everyone'],
    ['Goes on after a break', 'A file continues from where it stopped.', 'End states', 'Stopped or disconnected'],
    ['Pause and speed limit', 'Hold everything, or leave room for a call.', 'Send', 'Pause'],
    ['Which file goes first', 'The most urgent one gets more turns.', 'Send', 'Sending priority'],
    ['Scan a paper', 'Up to 50 pages, laid flat, in one PDF.', 'Send', 'Scan a paper'],
    ['Camera and voice', 'A photo, a video or a voice note, in no gallery.', 'Send', 'Camera or voice'],
    ['Black out or crop', 'Cover what they need not see, before it goes.', 'Send', 'Black out or crop'],
    ['Show only', 'They see, hear or read it once, and get no copy.', 'Send', 'Show only'],
    ['Print only', 'They can print it, and no file of it is saved there.', 'Send', 'Print only']
  ]],
  ['Receive', [
    ['Straight to a folder', 'Written to disk as it arrives, in Chrome and Edge on a computer.', 'Receive', 'Save to a folder'],
    ['In any browser', 'On phones too: kept in memory, then downloaded.', 'Receive', 'Download when finished'],
    ['One zip for a batch', 'Many files, downloaded once.', 'Receive', 'One zip for a batch'],
    ['You are asked first', 'Names, sizes and pictures, before you accept.', 'Receive', 'Ask me before each batch of files'],
    ['Sound and pop-ups', 'When something arrives, and never with its name.', 'Receive', 'Pop-ups while Atonashi is in the background'],
    ['Files in disguise', 'Pointed out when one is not what it says it is.', 'Receive', 'Files that are not what they say'],
    ['Same to the last byte', 'Each file has a fingerprint, the same on both screens.', 'Receive', 'Fingerprints'],
    ['Check any file', 'Its fingerprint, with no room and nothing sent.', 'Advanced', 'Check a file’s fingerprint'],
    ['Truly delivered', 'Said only once the other device has all of it.', 'End states', 'Delivered'],
    ['Slow devices', 'The sender waits for them, and nothing breaks.', 'Receive', 'A slow device is fine'],
    ['Stop at any time', 'A part of a file is never passed off as the whole.', 'Receive', 'Stop'],
    ['Only a test', 'Checks that all of it works, and keeps nothing.', 'Receive', 'Test only']
  ]],
  ['Talk and show', [
    ['Messages', 'Text and links, kept nowhere, or read just once.', 'Live', 'Messages'],
    ['Voice and video calls', 'With one device or several, and never recorded.', 'Live', 'Talk live'],
    ['Hold to talk', 'A walkie-talkie: they hear you while you hold the button.', 'Live', 'Hold to talk'],
    ['Watch a room', 'See and hear it live, and be told when it gets loud.', 'Live', 'Watch a room'],
    ['Show my screen', 'A screen, a window or a tab, from a computer.', 'Live', 'Show my screen'],
    ['A phone’s screen', 'Sent as a recording, to be seen once.', 'Live', 'Show my screen'],
    ['Write and draw', 'One page for all of you, during a call too.', 'Live', 'Write and draw'],
    ['Point at something', 'On a picture of the screen you are watching.', 'Live', 'Write and draw'],
    ['Disguise my voice', 'Your words in another voice, made on your device.', 'Live', 'Disguise my voice'],
    ['Subtitles', 'Written down by Chrome on a computer, for both to read.', 'Live', 'Subtitles'],
    ['A small window', 'The call stays in sight while you do something else.', 'Live', 'Small window'],
    ['Four words to say', 'Said aloud in a call, they show that nobody is in between.', 'Security', 'Security code']
  ]],
  ['Get connected', [
    ['Join code', 'Nine digits to read out, good for one time.', 'Invitations', 'Join code'],
    ['Invite link', 'Sent any way you like, and it joins once opened.', 'Invitations', 'Invite link'],
    ['QR code', 'Shown on one screen, scanned by the other.', 'Invitations', 'Show QR code'],
    ['Nearby devices', 'On the same network, under names made up for the visit.', 'Invitations', 'Nearby devices'],
    ['Without internet', 'Two QR codes and the same Wi\u2011Fi, with no server at all.', 'Invitations', 'Connect without internet'],
    ['By light', 'One screen flashes, a camera reads, with no network at all.', 'No network needed', 'Send'],
    ['Sealed file', 'Locked with seven words, to send any way you like.', 'No room needed', 'Sealed file'],
    ['Sealed note', 'A few lines, locked inside a link that ends after a month at most.', 'No room needed', 'Sealed note'],
    ['Words for three people', 'Any two of them open it, one alone cannot.', 'No room needed', 'Words for three people'],
    ['A relay when needed', 'Where nothing direct works, it carries what it cannot read.', 'Network', 'When the devices cannot connect directly'],
    ['Tor Browser', 'Files, messages and screens to watch, through the relay.', 'Network', 'Tor Browser'],
    ['Servers of your own', 'STUN and TURN, if you run them.', 'Network', 'ICE servers (JSON)']
  ]],
  ['Stay private', [
    ['Encrypted all the way', 'With keys only the two devices have, and never without.', 'Security', 'No silent downgrade'],
    ['Quantum-safe keys', 'Made to withstand quantum computers.', 'Security', 'Quantum-safe keys'],
    ['A new passphrase', 'Made for every room, and never stored.', 'Security', 'Automatic passphrase'],
    ['Security code', 'The same on both screens: nobody is in between.', 'Security', 'Security code'],
    ['Nothing is kept', 'No account, no history, no copy on a server.', 'Advanced', 'Where it lives'],
    ['Quick exit', 'Esc twice, and a blank page takes its place.', 'Rooms', 'Quick exit'],
    ['Clears itself', 'Once nobody has used it for ten minutes.', 'End states', 'Cleared because nobody was using it'],
    ['Hide my address', 'They see the relay’s address in place of yours.', 'Network', 'Hide my address'],
    ['Location removed', 'From photos and videos, before they leave.', 'Send', 'Location in photos and videos'],
    ['Other hidden details', 'Camera, names, dates and edit history go too.', 'Send', 'Other hidden details'],
    ['File names hidden', 'They go as photo\u20111.jpg, video\u20111.mp4 or file\u20111.pdf.', 'Send', 'Hide file names'],
    ['Close the room', 'To everyone, or only to those with an older invite.', 'Rooms', 'Close room for everyone']
  ]],
  ['On your screen', [
    ['An app, if you like', 'Added from your browser, and it keeps nothing.', 'App', 'Windows, Mac and Linux'],
    ['English and Hindi', 'One press at the top of the page.', 'On the screen', 'English and Hindi'],
    ['Light and dark', 'As your device is set, by day and by night.', 'On the screen', 'Light and dark'],
    ['The screen stays on', 'While files move, during a call and while you record.', 'On the screen', 'The screen stays on'],
    ['Speed and time left', 'For each file, and for all of them together.', 'Send', 'Speed and time left'],
    ['Details and a log', 'Of the connection and the browser, gone with the tab.', 'Advanced', 'Connection details']
  ]]
];

/** The id of an entry of the guide. */
export const guideId = (...where) => `guide-${where.join(' ').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')}`;

let marked = null;
let marking = 0;

/** Opens the guide where this entry of it stands, and shows for a moment which one it is. */
export function showInGuide(id, behavior = 'smooth') {
  const entry = document.getElementById(id);
  for (let at = entry; at; at = at.parentElement) if (at.localName === 'details') at.open = true;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  entry.scrollIntoView({ behavior: still ? 'instant' : behavior, block: 'start' });
  // For a keyboard and a screen reader too, the page goes on from here.
  entry.tabIndex = -1;
  entry.focus({ preventScroll: true });
  clearTimeout(marking);
  if (marked) marked.removeAttribute('data-found');
  marked = entry;
  marked.setAttribute('data-found', '');
  marking = setTimeout(() => marked.removeAttribute('data-found'), 3200);
}
