import { useRef } from 'react';
import { Person, Plan, TripMap, Voice } from './Drawings';
import { Everyone, HoldToTalk, Light, Print, Room, Scan } from './MorePictures';
import usePlay from '../usePlay';

// A message, in the words and the order of the app's own row for it: which way it went, what it
// says, and what can be done with it.
const Message = ({ way, children }) => (
  <li>
    <span className="live-tag" data-way={way}>{way === 'in' ? 'IN' : 'OUT'}</span>
    {children}
  </li>
);

// A moment of each, from a trip two people are planning.
const PICTURES = {
  message: (
    <ul className="live-messages">
      <Message way="in"><span>Our train leaves at 6:40.</span><b>Copy</b></Message>
      <Message way="out"><span>Perfect. I will bring the map.</span><i /></Message>
      {/* One to be read once: it waits, it is read, and it is gone. */}
      <Message way="in">
        <span className="live-once">
          <span>A message to read once<b>Read</b></span>
          <span>The door code is 4821.<b>Close</b></span>
          <span>Read once. Nothing of it was kept.</span>
        </span>
      </Message>
    </ul>
  ),
  call: ['ana', 'dev'].map((who) => (
    <div key={who} className="live-face">
      <Person who={who} />
      <Voice who={who} />
    </div>
  )),
  hold: <HoldToTalk />,
  room: <Room />,
  // The screen, and the phone it is watched on.
  screen: (
    <>
      <TripMap />
      <div className="live-phone"><TripMap /></div>
    </>
  ),
  board: <Plan />,
  scan: <Scan />,
  print: <Print />,
  light: <Light />,
  everyone: <Everyone />
};

function Picture({ of }) {
  const ref = useRef(null);
  const play = usePlay(ref, 0.6);
  return <div ref={ref} className="live-picture" data-of={of} data-play={play} aria-hidden="true">{PICTURES[of]}</div>;
}

// What two connected devices can do besides sending files: the Live card, in its order. Every line
// here is something the app does today.
const live = [
  ['message', 'Messages', 'Type or paste text or a link, and it arrives at once, with Copy, and Open link for a web address. Tick Read once and it is gone from their screen when they close it.'],
  ['call', 'Talk live', 'Voice or video, on a phone or a computer, with one device or several at once. Each one rings, and nothing is sent to it until it answers. Mute, turn the camera on, disguise your voice, and in Chrome on a computer have it written down as subtitles, which both of you can read.'],
  ['hold', 'Hold to talk', 'Like a walkie-talkie. They answer once, and from then on they hear you at once while you hold the button, and only then. Several devices can be on it together.'],
  ['room', 'Watch a room', 'Leave one device in a room, and see and hear it live on another: a baby asleep, a pet, the door. You are told when it gets loud, and you can speak into the room.'],
  ['screen', 'Show my screen', 'On a computer, a screen, a window or a tab, with its sound in Chrome and Edge. Nothing is sent until the other device presses Watch. A phone sends a recording of its screen instead, to be seen once.'],
  ['board', 'Write and draw', 'One page for all of you, empty or with a picture on it: draw, write and point on it together, during a call too. It is gone once the last one closes it.']
];

const facts = [
  ['Straight between the two', 'Sound and picture go from one device to the other. Where a network blocks that, Atonashi’s relay passes them on, sealed so that it can neither hear nor see them.'],
  ['Checked like the rest', 'Calls and screens travel inside the connection the security code checks, so nobody can sit in between.'],
  ['Your browser asks first', 'The microphone, the camera and the screen are used only once you allow it, and only while the call or the showing lasts.'],
  ['Nothing recorded', 'No copy of a call, a screen, a message or a page is made, on a server or in the browser.']
];

// And the other ways in and out, of the Send card and the start page.
const ways = [
  ['scan', 'Scan a paper', 'Hold the camera over it, and each page is found, taken and laid flat by itself. Several become one PDF, made on your device, which says nothing of when or where.'],
  ['print', 'Print, but keep nothing', 'Send a photo, a text or a PDF to be printed there. No file of it is saved, and it is gone when they press Done or the devices part.'],
  ['light', 'Send by light', 'Where there is no network at all, one screen flashes codes and the camera of the other device reads them: a text, a key or a small file, up to 2 MB.'],
  ['everyone', 'Everyone sends to everyone', 'With several devices in a room, each that joins in can send to every other, talk with it and show it its screen, not only the one that opened the room.']
];

export const Head = ({ kicker, title, children }) => (
  <div className="section-head" data-reveal>
    <p className="landing-kicker">{kicker}</p>
    <h2 className="landing-title mt-4">{title}</h2>
    <p className="landing-body mt-6 max-w-[40rem]">{children}</p>
  </div>
);

const Cards = ({ of, parts }) => (
  <div className="live-grid" data-of={of}>
    {parts.map(([picture, title, text]) => (
      <article key={title} className="live-part" data-reveal>
        <Picture of={picture} />
        <h3>{title}</h3>
        <p>{text}</p>
      </article>
    ))}
  </div>
);

export function WaysSection() {
  return (
    <section id="ways" className="landing-section landing-scroll-anchor">
      <div className="landing-container">
        <Head kicker="Paper and light" title="More ways to send.">
          A sheet of paper becomes a file, a file becomes nothing but paper, and where there is no network, light is enough.
        </Head>
        <Cards of="ways" parts={ways} />
      </div>
    </section>
  );
}

export default function LiveSection() {
  return (
    <section id="live" className="landing-section landing-scroll-anchor">
      <div className="landing-container">
        <Head kicker="Live" title="More than files.">
          Two connected devices can also write, talk, show a screen, watch a room and draw together, encrypted all the way. Nothing of it is recorded or kept.
        </Head>
        <Cards of="live" parts={live} />

        <dl className="fact-lines fact-lines-four" data-reveal>
          {facts.map(([term, text]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
