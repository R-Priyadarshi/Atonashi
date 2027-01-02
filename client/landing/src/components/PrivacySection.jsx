import FactLines from './FactLines';
import HowAFileTravels from './HowAFileTravels';

// What Atonashi promises, in three groups, and where the promises end. Every line here is
// something the app does today; the limits say what it cannot do.
const groups = [
  {
    id: 'privacy-route',
    title: 'Nobody in between',
    items: [
      ['Encrypted end to end', 'Files travel encrypted from one browser to the other, with Atonashi’s own encryption on top of the browser’s. A relay that carries them cannot read them.'],
      ['Quantum-safe', 'On current browsers the keys are also agreed with ML\u2011KEM\u2011768, so a recording made today stays closed even to a future quantum computer.'],
      ['Checked, not assumed', 'Each invite link carries a secret of its own that never reaches the server, and the two devices use it to prove nobody is in between. Both screens also show a security code the cameras can compare.'],
      ['Works in Tor Browser', 'Tor Browser turns off direct connections, so Atonashi’s own relay carries everything, sealed end to end. The server then sees only a Tor address.'],
      ['Honest about the route', 'The page says whether the two devices are connected directly or through a relay.'],
      ['Four words for a call', 'The security code also reads as four short words, to compare out loud. They are not a secret; the passphrase is.'],
      ['Everyone to everyone', 'When everyone in a room sends to everyone, each pair of devices has a key and a security code of its own. The device that opened the room hands out the keys, so compare the codes if you do not trust it.'],
      ['By light', 'Where there is no network, codes on one screen go to the camera of the other device. No server, no Wi\u2011Fi and no Bluetooth has a part in it, so there is nothing to listen in on but the screen itself.']
    ]
  },
  {
    id: 'privacy-traces',
    title: 'Nothing left behind',
    items: [
      ['Nothing stored', 'No upload, no account, no history, and no copy on a server. The browser is told to keep nothing either: not what you type, tick or choose.'],
      ['Clears itself', 'A page left unused for ten minutes warns you, then leaves the room and clears everything. Never during a transfer.'],
      ['Sealed from the server', 'It helps the two browsers find each other. Where a network blocks a direct route, it carries sealed pieces it cannot open, and it never learns a file name or the passphrase.'],
      ['Sealed files and notes', 'Lock files, or a short note, with seven words and send them any way you like, with no room and no server. A note goes inside the link itself, in the part browsers never send. Without the words, nothing that carries them can open them.'],
      ['Split among three', 'The seven words can be split among three people. Any two of them can open what was sealed together, and the words of one alone tell nothing.'],
      ['Made here, kept nowhere', 'A photo, a video, a voice note or a scanned paper is made in the page and never reaches the gallery. The PDF of a scan does not say with what, when or where it was made.'],
      ['Seen once', 'Send a photo, a video, a recording, a text or a message to be seen once: it is shown or played, never saved, and gone when it is closed.'],
      ['Printed, not kept', 'Send a photo, a text or a PDF only to be printed. No file of it is saved there, and it is gone once they press Done or the devices part.'],
      ['A shared page', 'What you write and draw together is only on the screens that have the page open, and gone once the last one closes it. Save keeps a picture of it on your own device, and nowhere else.'],
      ['Quick exit', 'One press, or Esc twice, leaves the room and blanks the tab at once, and Back does not bring it back.']
    ]
  },
  {
    id: 'privacy-safety',
    title: 'Safe both ways',
    items: [
      ['Files ask first', 'You see the names, the sizes and small pictures of what is coming, and no file is sent until you accept.'],
      ['Disguised files caught', 'A program dressed up as a photo or a document is pointed out before you accept it.'],
      ['Hidden details removed', 'Before photos, videos, PDFs and Office files leave, Atonashi takes out the location and the camera, names, dates and edit history inside them, unless you keep them.'],
      ['Black out before sending', 'Cover a face, a name or a number with solid black, or crop, on your own device. Unlike a blur, nothing under it can be brought back.'],
      ['Your address, hidden', 'Tick Hide my address and the other device sees the relay’s address in place of yours.'],
      ['A fingerprint for every file', 'Both screens show the same fingerprint when what arrived is exactly what was sent.'],
      ['Your screen, when you choose', 'Show your screen live to a connected device. Nothing is sent until it presses Watch, you pick what it sees and hears, and Atonashi records nothing of it. A phone, whose browser cannot show its screen live, sends a recording of it to be seen once.'],
      ['Talk live', 'Call one connected device or several, with voice or video. Each one rings first, the call is encrypted all the way, and nothing of it is recorded. Every packet of sound is the same size, so not even that hints at your words. No account, no phone number.'],
      ['Another voice in place of yours', 'In a call and in a voice note they can hear your words in another voice, made on your device. Subtitles are written on the device too, never by a service that listens in.'],
      ['A room, only from inside', 'Watching a room can only be started on the device that is in it, so nobody turns on a camera from afar. The one who watches is heard there only while they hold a button.']
    ]
  }
];

const limits = [
  'To send straight to a device, both need the page open at the same time: nothing waits on a server for later. A sealed file or note can go any other way instead.',
  'To receive very large files, use Chrome or Edge on a computer: they save straight to a folder. Other browsers keep a file in memory until it is complete, up to a limit shown when you choose how to receive.',
  'If the connection drops, the file continues from where it stopped. If a tab is closed, an unfinished file has to be sent again from the start.',
  'Quantum-safe keys need a browser from about 2024 on. With an older one, the passphrase protects the files alone.',
  'Your browser has a history of its own. An invite link you open stands there, though it opens nothing once the room is closed. The join code leaves no link behind, and a private window leaves nothing.',
  'Atonashi clears what it shows and holds, not what you save: that stays where you put it, and your browser may list it among its downloads or remember the folder.',
  'A sealed note’s link cannot delete itself once read: until it ends, after a month at most, anyone with the link and its seven words can open it again. The end is a rule Atonashi keeps, so a program of somebody’s own could still open it later.',
  'In Tor Browser you can watch a screen, but not talk live or show your own: it gives no page the microphone, the camera or the screen.',
  'Atonashi’s relay has a daily allowance that everyone shares, and a call or a screen uses it up much faster than a file. On a day that is used up, networks that need the relay cannot connect until midnight UTC.',
  'A disguised voice is much harder to recognise, not impossible: an accent, and the words somebody chooses, are still theirs.',
  'Whoever films a screen that sends by light can read the codes too. Seal a secret first, and send the sealed file.',
  'What was sent only to be printed is on paper then, and a print window can also make a PDF of it.',
  'Watching a room is no safety device: a connection can break and a battery can run out, so look in yourself as well.',
  'Nothing can stop someone taking a screenshot of what they are shown, or keeping a picture of a page you share.'
];

export default function PrivacySection() {
  return (
    <section id="trust" className="landing-section landing-scroll-anchor">
      <div className="landing-container">
        <div className="section-head" data-reveal>
          <p className="landing-kicker">Privacy</p>
          <h2 className="landing-title mt-4">Every promise, and its limits.</h2>
          <p className="landing-body mt-6 max-w-[40rem]">
            Files, messages, calls and screens go from one device to the other, and that is all. Here is what protects them on the way, and what it cannot do.
          </p>
        </div>

        <HowAFileTravels />

        <div className="privacy-groups">
          {groups.map(({ id, title, items }) => (
            <div key={id} className="privacy-group" data-reveal>
              <h3>{title}</h3>
              <FactLines id={id} items={items} />
            </div>
          ))}
        </div>

        <div className="privacy-limits-panel landing-card landing-card-warm" data-reveal>
          <p className="landing-kicker">Limits</p>
          <h3 className="landing-card-title mt-2">Where the promises end</h3>
          <ul className="privacy-limits mt-5">
            {limits.map((limit) => (
              <li key={limit}>{limit}</li>
            ))}
          </ul>
          <p className="privacy-last landing-card-title">{'Atonashi carries what you send and\u00a0say. It keeps none of\u00a0it.'}</p>
        </div>
      </div>
    </section>
  );
}
