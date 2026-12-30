import { Person, Voice } from './Drawings';

// Six more moments of the app, drawn as the others are (Drawings): by light and shade, without
// outlines. What each shows without motion is how it ends; how it gets there is in index.css.

const Frame = ({ children, className }) => (
  <svg className={`moment ${className}`} viewBox="0 0 320 180" focusable="false">{children}</svg>
);

// The walkie-talkie: a thumb on the button of one phone, and the voice out of the other.
export function HoldToTalk() {
  return (
    <>
      <div className="hold-phone">
        <span className="hold-face"><Person who="dev" /></span>
        <b>Walkie-talkie</b>
        <span className="hold-key"><span>Hold to talk</span><span>Talking. Let go to stop</span></span>
      </div>
      <div className="hold-other">
        <span className="hold-face"><Person who="ana" /></span>
        <Voice who="ana" />
      </div>
      <Frame className="hold-hand">
        <path className="hold-sound" d="M296 56c5 8 5 20 0 28" />
        <path className="hold-sound" d="M306 48c8 13 8 31 0 44" />
        <g className="hold-thumb">
          <path d="M112 186c3-13 1-24-5-33-6-10-4-19 5-21 10-3 19 4 25 14 8 13 21 24 33 40z" fill="#f6c9a6" />
          <path d="M126 186c4-14 1-27-6-38 1-6 5-10 11-10 3 2 5 5 7 8 8 13 21 24 33 40z" fill="#9a5c49" />
          <path d="M109 139c1-5 7-7 12-4 4 3 7 7 8 11-7 2-19 1-20-7z" fill="#fde9dc" />
        </g>
      </Frame>
    </>
  );
}

// A room at night, as the device left in it sees it. The small one breathes, and stirs once.
const Nursery = () => (
  <Frame className="nursery">
    <rect width="320" height="180" fill="url(#night-wall)" />
    <path d="M0 148h320v32H0z" fill="#0b1428" />
    <path d="M30 18h62v74H30z" fill="url(#night-sky)" />
    <circle cx="70" cy="42" r="11" fill="#fdf3d6" />
    <path d="M70 31a11 11 0 0 1 0 22 14 14 0 0 0 0-22z" fill="#d9c79c" />
    <path d="M42 36h2v2h-2zM50 58h2v2h-2zM82 66h2v2h-2zM38 74h2v2h-2z" fill="#dfe9f7" />
    <path d="M59.5 18h3v74h-3zM30 53.5h62v3H30z" fill="#1a2c50" />
    <path d="M26 92h70v5H26z" fill="#2c4270" />
    <path d="M92 18l150 130H128L30 92h62z" fill="#cfe0f5" opacity="0.07" />
    <g className="nursery-mobile">
      <path d="M212 0v22M184 24q28-7 56 0M186 24v14M212 22v20M238 24v12" fill="none" stroke="#5a75a6" strokeWidth="1.5" />
      <path d="M186 36l2.6 5.4 5.9.8-4.3 4.1 1.1 5.9-5.3-2.9-5.3 2.9 1.1-5.9-4.3-4.1 5.9-.8z" fill="#f2cf7d" />
      <path d="M216 42a8 8 0 1 0 3 12 7 7 0 0 1-3-12z" fill="#f7e7bd" />
      <path d="M238 34l2.6 5.4 5.9.8-4.3 4.1 1.1 5.9-5.3-2.9-5.3 2.9 1.1-5.9-4.3-4.1 5.9-.8z" fill="#f2cf7d" />
    </g>
    <path d="M126 84h5v66h-5zM289 84h5v66h-5zM131 90h158v5H131z" fill="#7a5136" />
    <path d="M139 95h3v44h-3zM155 95h3v44h-3zM171 95h3v44h-3zM187 95h3v44h-3zM203 95h3v44h-3zM219 95h3v44h-3zM235 95h3v44h-3zM251 95h3v44h-3zM267 95h3v44h-3z" fill="#5b3a28" />
    <path d="M131 124h158v18H131z" fill="#dfe6f2" />
    <path d="M138 126c0-9 7-13 20-13s24 4 24 13z" fill="#f4f7fc" />
    <g className="nursery-baby">
      <circle cx="163" cy="112" r="14.5" fill="#f3c3a2" />
      <path d="M163 97.5a14.5 14.5 0 0 1 9 26c-2-9-1-19-9-26z" fill="#b9775f" />
      <path d="M150 105c2-8 9-11.5 16-9.5 6 1.5 10 6 11 11-8-4.5-18-6-27-1.5z" fill="#5a3426" />
      <path d="M154 113.5q2.5 2.2 5 0M167 113.5q2.5 2.2 5 0" fill="none" stroke="#3b1f18" strokeWidth="1.3" strokeLinecap="round" />
      <ellipse className="nursery-mouth" cx="163" cy="120" rx="1.9" ry="1.1" fill="#8d3c3b" />
    </g>
    <g className="nursery-blanket">
      <path d="M172 126c6-12 28-19 52-17 26 2 48 5 62 17v14H172z" fill="#4f8f9e" />
      <path d="M212 109c24 0 56 3 74 17v14h-62c0-13-3-23-12-31z" fill="#2c5d70" />
      <path d="M172 126c6-12 28-19 52-17l3 .3c-20 1-38 8-44 19.7v11h-11z" fill="#8fc3cb" />
    </g>
    <path d="M126 134h168v6H126z" fill="#a8734c" />
    <path d="M136 98h3.5v38H136zM152 98h3.5v38H152zM184 98h3.5v38H184zM200 98h3.5v38H200zM216 98h3.5v38H216zM232 98h3.5v38H232zM248 98h3.5v38H248zM264 98h3.5v38H264zM280 98h3.5v38H280z" fill="#c98f62" opacity="0.92" />
    <path d="M122 94h176v6H122z" fill="#d9a679" />
    <path d="M122 82h7v76h-7zM291 82h7v76h-7z" fill="#d9a679" />
    <path d="M126 82h3v76h-3zM295 82h3v76h-3z" fill="#8a5a3b" />
  </Frame>
);

export function Room() {
  return (
    <>
      <Nursery />
      <div className="live-phone room-phone">
        <Nursery />
        <span className="room-level"><i /></span>
      </div>
    </>
  );
}

// A letter, as it lies on the table and as it is on its page.
const Letter = () => (
  <>
    <rect width="100" height="132" fill="#fbfaf4" />
    <path d="M12 17h36" stroke="#1d3345" strokeWidth="5" />
    <path d="M12 33h76M12 42h76M12 51h52M12 66h76M12 75h70M12 84h76M12 93h34" stroke="#98a2aa" strokeWidth="2.8" />
    <path d="M14 115c4-8 8-13 11-14 3 0 1 9-2 15 5-8 9-9 9-4 0 3 3 3 6-2 1 5 4 5 8 1 3 2 6 1 9-1" fill="none" stroke="#0b5cad" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="78" cy="111" r="10" fill="none" stroke="#c0262d" strokeWidth="1.8" />
    <path d="M72 111h12M74 107h8M74 115h8" stroke="#c0262d" strokeWidth="1.5" />
  </>
);

// The paper on a table is found, held still, and laid flat as a page of a file.
export function Scan() {
  return (
    <>
      <Frame className="scan-table">
        <rect width="320" height="180" fill="url(#table-wood)" />
        <path d="M0 37c70-9 150 7 320-6M0 92c90 10 180-10 320 4M0 143c60-7 190 11 320-4" fill="none" stroke="#3f2413" strokeWidth="1.4" opacity="0.45" />
        <circle cx="22" cy="166" r="33" fill="#2b1609" opacity="0.35" />
        <circle cx="18" cy="160" r="32" fill="#e9e4da" />
        <path d="M18 128a32 32 0 0 1 0 64z" fill="#b7ad9d" />
        <circle cx="18" cy="160" r="25" fill="#3b1d10" />
        <path d="M18 135a25 25 0 0 1 21 38c-6-2-19-18-21-38z" fill="#6b3a1f" />
        <path d="M53 41l102-13 13.2 124.1-102 13z" fill="#1c0d05" opacity="0.45" />
        <g transform="matrix(1.02 -.13 .1 .94 46 34)"><Letter /></g>
        <g className="scan-found">
          <path d="M46 34l102-13 13.2 124.1-102 13z" />
          <circle cx="46" cy="34" r="4.5" /><circle cx="148" cy="21" r="4.5" /><circle cx="161.2" cy="145.1" r="4.5" /><circle cx="59.2" cy="158.1" r="4.5" />
        </g>
        <rect className="scan-flash" width="320" height="180" fill="#fff" opacity="0" />
        <g className="scan-page">
          <path d="M209 25h84v112h-84z" fill="#1c0d05" opacity="0.4" />
          <g transform="translate(206 20) scale(.84)"><Letter /></g>
        </g>
      </Frame>
      <span className="scan-name" translate="no">scan-1.pdf</span>
    </>
  );
}

// Something to print, and not to keep: the paper comes out, and the line says that it is gone.
export function Print() {
  return (
    <>
      <ul className="live-messages print-line">
        <li>
          <span className="live-tag" data-way="in">IN</span>
          <span className="live-once">
            <span>Something to print, not to keep<b>Print</b></span>
            <span>Printed, and let go</span>
          </span>
        </li>
      </ul>
      <Frame className="printer">
        <path d="M101 52h118l5 26H96z" fill="#fbfaf4" />
        <path d="M170 52h49l5 26h-50z" fill="#d3d0c5" />
        <path d="M78 74h164a10 10 0 0 1 10 10v36a10 10 0 0 1-10 10H78a10 10 0 0 1-10-10V84a10 10 0 0 1 10-10z" fill="#dce3ea" />
        <path d="M170 74h72a10 10 0 0 1 10 10v36a10 10 0 0 1-10 10h-84c10-16 14-36 12-56z" fill="#9aa8b6" />
        <path d="M68 90h184v3H68z" fill="#6f7f8f" opacity="0.45" />
        <path d="M90 104h140a5 5 0 0 1 0 10H90a5 5 0 0 1 0-10z" fill="#111c27" />
        <circle className="print-lamp" cx="236" cy="83" r="2.8" fill="#34d399" />
        <svg x="96" y="109" width="128" height="71" viewBox="0 0 128 71">
          <g className="print-sheet">
            <path d="M4 0h120v61H4z" fill="#fbfaf4" />
            <svg x="12" y="0" width="104" height="53" viewBox="0 0 120 61" preserveAspectRatio="xMidYMid slice"><use href="#photo-light" width="120" height="90" /></svg>
            <path d="M4 0h120v7H4z" fill="#0a121a" opacity="0.35" />
          </g>
        </svg>
      </Frame>
    </>
  );
}

// Three codes that a camera can read, the last of them this page's address.
const CODES = [
  'M0 0.5h7m4 0h3m4 0h7M0 1.5h1m5 0h1m1 0h1m1 0h1m3 0h2m2 0h1m5 0h1M0 2.5h1m1 0h3m1 0h1m2 0h1m1 0h2m2 0h2m1 0h1m1 0h3m1 0h1M0 3.5h1m1 0h3m1 0h1m1 0h2m1 0h3m1 0h2m1 0h1m1 0h3m1 0h1M0 4.5h1m1 0h3m1 0h1m4 0h1m4 0h1m1 0h1m1 0h3m1 0h1M0 5.5h1m5 0h1m1 0h1m1 0h1m1 0h1m2 0h1m2 0h1m5 0h1M0 6.5h7m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h7M11 7.5h2m2 0h1M0 8.5h5m1 0h5m2 0h2m2 0h1m1 0h1m1 0h1m1 0h1M1 9.5h1m1 0h3m2 0h2m1 0h1m1 0h1m2 0h2m1 0h1m3 0h1M2 10.5h1m3 0h1m2 0h1m3 0h6m1 0h2m1 0h2M0 11.5h1m2 0h2m2 0h5m4 0h3m4 0h1M0 12.5h2m2 0h6m1 0h5m1 0h2m1 0h4M0 13.5h4m1 0h1m1 0h1m2 0h2m1 0h1m2 0h2m1 0h1m1 0h2M0 14.5h1m2 0h1m1 0h4m4 0h6m2 0h1m1 0h2M0 15.5h1m2 0h3m2 0h1m1 0h2m2 0h2m2 0h1M0 16.5h1m1 0h1m2 0h5m3 0h1m2 0h8M8 17.5h1m1 0h2m3 0h2m3 0h3m1 0h1M0 18.5h7m1 0h1m3 0h1m3 0h1m1 0h1m1 0h1m2 0h2M0 19.5h1m5 0h1m2 0h2m5 0h1m3 0h1M0 20.5h1m1 0h3m1 0h1m1 0h3m2 0h11M0 21.5h1m1 0h3m1 0h1m1 0h2m1 0h1m1 0h1m1 0h1m2 0h1m1 0h1m1 0h3M0 22.5h1m1 0h3m1 0h1m1 0h3m2 0h2m1 0h1m4 0h2m1 0h1M0 23.5h1m5 0h1m1 0h3m4 0h2m1 0h3m3 0h1M0 24.5h7m1 0h2m2 0h3m3 0h2m1 0h4',
  'M0 0.5h7m1 0h1m5 0h3m1 0h7M0 1.5h1m5 0h1m1 0h1m2 0h2m5 0h1m5 0h1M0 2.5h1m1 0h3m1 0h1m1 0h2m2 0h1m1 0h2m2 0h1m1 0h3m1 0h1M0 3.5h1m1 0h3m1 0h1m1 0h3m2 0h1m1 0h1m2 0h1m1 0h3m1 0h1M0 4.5h1m1 0h3m1 0h1m2 0h2m1 0h5m1 0h1m1 0h3m1 0h1M0 5.5h1m5 0h1m1 0h3m1 0h3m3 0h1m5 0h1M0 6.5h7m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h7M10 7.5h1m1 0h1m2 0h2M0 8.5h2m2 0h3m3 0h3m6 0h1m1 0h4M1 9.5h2m1 0h1m2 0h2m2 0h5m1 0h1m2 0h3M4 10.5h9m2 0h3M1 11.5h1m2 0h2m1 0h3m1 0h1m2 0h1m3 0h1m3 0h3M1 12.5h1m4 0h2m4 0h1m1 0h2m1 0h3m2 0h1m1 0h1M0 13.5h1m2 0h3m1 0h5m1 0h4m2 0h5M5 14.5h2m4 0h1m3 0h1m1 0h1m1 0h1m2 0h1M3 15.5h3m1 0h1m1 0h2m4 0h1m2 0h2m1 0h4M0 16.5h2m1 0h1m2 0h1m1 0h1m7 0h5m1 0h3M8 17.5h1m2 0h1m1 0h2m1 0h1m3 0h1m3 0h1M0 18.5h7m3 0h4m2 0h1m1 0h1m1 0h3M0 19.5h1m5 0h1m1 0h1m1 0h3m1 0h1m1 0h1m3 0h1m1 0h2M0 20.5h1m1 0h3m1 0h1m1 0h1m3 0h1m3 0h5m1 0h2M0 21.5h1m1 0h3m1 0h1m4 0h1m1 0h3m1 0h3m1 0h4M0 22.5h1m1 0h3m1 0h1m2 0h1m1 0h2m3 0h1m1 0h2m3 0h1M0 23.5h1m5 0h1m1 0h2m1 0h2m1 0h2m1 0h1m2 0h1m1 0h2M0 24.5h7m1 0h5m2 0h1m6 0h3',
  'M0 0.5h7m1 0h4m1 0h1m4 0h7M0 1.5h1m5 0h1m4 0h4m3 0h1m5 0h1M0 2.5h1m1 0h3m1 0h1m2 0h1m1 0h1m1 0h1m4 0h1m1 0h3m1 0h1M0 3.5h1m1 0h3m1 0h1m3 0h2m1 0h1m1 0h2m1 0h1m1 0h3m1 0h1M0 4.5h1m1 0h3m1 0h1m3 0h3m1 0h1m3 0h1m1 0h3m1 0h1M0 5.5h1m5 0h1m2 0h1m1 0h1m6 0h1m5 0h1M0 6.5h7m1 0h1m1 0h1m1 0h1m1 0h1m1 0h1m1 0h7M8 7.5h2m2 0h2M0 8.5h2m1 0h2m1 0h1m2 0h1m2 0h1m1 0h1m1 0h1m1 0h1m5 0h1M2 9.5h1m2 0h1m1 0h2m1 0h1m3 0h2m1 0h1m1 0h5M3 10.5h2m1 0h4m2 0h2m1 0h1m2 0h4m2 0h1M2 11.5h2m1 0h1m2 0h1m5 0h1m1 0h3m2 0h4M0 12.5h1m2 0h1m1 0h3m1 0h2m1 0h1m3 0h1m1 0h2m4 0h1M0 13.5h3m4 0h2m1 0h1m1 0h5m3 0h1m2 0h1M0 14.5h2m4 0h2m4 0h4m1 0h1m2 0h5M0 15.5h1m2 0h2m3 0h4m3 0h3m1 0h1m1 0h2m1 0h1M0 16.5h1m4 0h2m1 0h2m1 0h1m1 0h1m1 0h6m1 0h2M8 17.5h1m1 0h1m3 0h3m3 0h1m1 0h2M0 18.5h7m3 0h2m2 0h1m1 0h1m1 0h1m1 0h1m3 0h1M0 19.5h1m5 0h1m2 0h2m2 0h1m1 0h2m3 0h1M0 20.5h1m1 0h3m1 0h1m1 0h3m1 0h1m2 0h6M0 21.5h1m1 0h3m1 0h1m1 0h1m2 0h1m1 0h6m4 0h2M0 22.5h1m1 0h3m1 0h1m3 0h4m1 0h1m1 0h1m2 0h5M0 23.5h1m5 0h1m1 0h4m7 0h2m1 0h3M0 24.5h7m1 0h2m1 0h2m3 0h2m3 0h1m2 0h1'
];

const Codes = () => CODES.map((code) => <path key={code} className="light-code" d={code} stroke="#0a1420" />);

// One screen shows codes, and the camera of the other device reads them. No network has a part in it.
export function Light() {
  return (
    <Frame className="light">
      <path d="M156 22l72 12v112l-72 12z" fill="url(#code-light)" />
      <rect x="16" y="12" width="156" height="156" rx="12" fill="#04090f" />
      <rect x="16.5" y="12.5" width="155" height="155" rx="11.5" fill="none" stroke="#5b7086" />
      <rect x="22" y="18" width="144" height="144" rx="7" fill="#fff" />
      <svg x="32" y="28" width="124" height="124" viewBox="0 0 25 25" shapeRendering="crispEdges"><Codes /></svg>
      <g transform="translate(6)">
        <rect x="214" y="16" width="84" height="148" rx="14" fill="#04090f" />
        <rect x="214.5" y="16.5" width="83" height="147" rx="13.5" fill="none" stroke="#5b7086" />
        <rect x="219" y="21" width="74" height="138" rx="10" fill="#16283a" />
        <g transform="rotate(-4 256 72)">
          <rect x="230" y="46" width="52" height="52" rx="2" fill="#fff" />
          <svg x="233.5" y="49.5" width="45" height="45" viewBox="0 0 25 25"><Codes /></svg>
        </g>
        <path d="M226 50v-8h8M278 42h8v8M286 94v8h-8M234 102h-8v-8" fill="none" stroke="#62d9ff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="229" y="124" width="54" height="6" rx="3" fill="#2c4357" />
        <svg x="229" y="124" width="54" height="6"><rect className="light-fill" width="54" height="6" rx="3" fill="#6ee7b7" /></svg>
        <path className="light-done" d="M249 143l5 5 10-10" fill="none" stroke="#6ee7b7" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" pathLength="1" />
      </g>
    </Frame>
  );
}

// Four devices round a table, seen from above. The one at the head opened the room, and the other
// three reach it; then they reach each other, and a photo goes between two of them.
const SEATS = [[160, 24, 180], [284, 90, 270], [160, 156, 0], [36, 90, 90]];
const ROADS = ['M160 47v86', 'M193 32C224 40 248 50 268 62', 'M127 32C96 40 72 50 52 62', 'M59 90h202', 'M268 118c-20 14-46 24-75 31', 'M52 118c20 14 46 24 75 31'];

export function Everyone() {
  return (
    <Frame className="everyone">
      <ellipse cx="160" cy="98" rx="150" ry="100" fill="#060d16" opacity="0.6" />
      <ellipse cx="160" cy="91" rx="150" ry="98" fill="url(#table-round)" />
      <path d="M160-7c83 0 150 44 150 98s-67 98-150 98c60-20 84-60 84-98s-24-78-84-98z" fill="#8a5f3d" opacity="0.28" />
      {ROADS.map((road, index) => <path key={road} className="everyone-road" data-first={index < 3 ? '' : undefined} d={road} pathLength="1" />)}
      {SEATS.map(([x, y, turn], index) => (
        <g key={index} transform={`translate(${x} ${y}) rotate(${turn})`}>
          <rect x="-27" y="-14" width="56" height="33" rx="6" fill="#1c0d05" opacity="0.35" />
          <rect x="-28" y="-17" width="56" height="34" rx="6" fill="#0b121a" />
          <rect x="-24.5" y="-13.5" width="49" height="27" rx="3" fill={index ? '#17405a' : '#0f6f8c'} />
          <path d="M8-13.5h13.5a3 3 0 0 1 3 3v21a3 3 0 0 1-3 3H0z" fill="#fff" opacity="0.07" />
          {index % 2 === 1 && <svg className="everyone-photo" data-at={index} x="-18" y="-11" width="36" height="22" viewBox="0 0 120 73"><use href="#photo-coast" width="120" height="90" /></svg>}
        </g>
      ))}
      <g className="everyone-going"><rect x="-15" y="-11.5" width="30" height="23" rx="2" fill="#fff" /><svg x="-13" y="-9.5" width="26" height="19" viewBox="0 0 120 88"><use href="#photo-coast" width="120" height="90" /></svg></g>
    </Frame>
  );
}
