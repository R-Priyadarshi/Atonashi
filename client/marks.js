/**
 * ATONASHI — The drawings of the dashboard (Stage 53)
 *
 * What a button or a card does, drawn out of what the app's mark is made of: two devices, the line between them and
 * the ring of a room. This device is in the accent's colour, the other one in mint, here as everywhere on the page.
 * An element says which drawing it has (`data-mark`) and gets it here; its words stay its own, so a drawing is never
 * read out and never needed.
 *
 * A drawing plays once: when it first comes into view, and when its button or card is pointed at, reached with the
 * keyboard or pressed. How each part of one moves is in app.css; a device set to less motion sees them finished.
 */

const SVG = 'http://www.w3.org/2000/svg';

const ring = (x, y, r) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const box = (x, y, w, h, r) => `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`;

// Sound going out to the right of a point, `r` away from it.
function arc(x, y, r) {
  const [across, down] = [r * Math.cos(0.62), r * Math.sin(0.62)].map((n) => n.toFixed(1));
  return `M${x + Number(across)} ${y - down}A${r} ${r} 0 0 1 ${x + Number(across)} ${y + Number(down)}`;
}

// A string between two points that swings: held at both ends, widest in the middle.
function string(from, to, y, high, times) {
  const points = Array.from({ length: 81 }, (_, i) => {
    const part = i / 80;
    const at = y - high * Math.sin(Math.PI * part) ** 0.8 * Math.sin(2 * Math.PI * times * part);
    return `${(from + (to - from) * part).toFixed(1)} ${at.toFixed(1)}`;
  });
  return `M${points.join('L')}`;
}

// Each part: how it looks and moves (app.css), and its line. `n` is when it moves, `by` from how far away.
const MARKS = {
  // Live
  talk: [
    ['full here', ring(6, 22, 3.2)], ['full there', ring(66, 22, 3.2)],
    ['here swings', string(12, 60, 22, 14, 2.5)],
  ],
  hold: [
    ['', ring(20, 22, 13)], ['full here presses', ring(20, 22, 6.5)],
    ['here lights', arc(20, 22, 21)], ['here lights', arc(20, 22, 29), { n: 1 }], ['here lights', arc(20, 22, 37), { n: 2 }],
  ],
  room: [
    ['', box(4, 5, 38, 34, 3.5)],
    ['full there lights', 'M31.4 10.6a5.6 5.6 0 1 0 4.9 7.9a4.7 4.7 0 0 1-4.9-7.9z'],
    ['', 'M9.5 34V24M9.5 31h27v3M20 31c0-4 2.5-5.5 6-5.5h4.5c3.5 0 6 1.5 6 5.5'], ['', ring(14.7, 27.3, 2.4)],
    ['here dots', 'M46 22h6'], ['', box(55, 9, 14, 26, 3)],
    ['full there lights', ring(62, 20, 2.6), { n: 2 }],
  ],
  screen: [
    ['', box(4, 6, 38, 25, 3)], ['', 'M1 36h44'],
    ['soft here', box(9, 11, 17, 11, 1.5)], ['here', 'M30 13.5h7M30 18h5M9 26h13'],
    ['', box(53, 6, 16, 30, 3.5)],
    ['soft there comes', box(56.5, 12, 9, 6.5, 1.2), { by: [-30, 0] }], ['there draws', 'M56.5 23h9M56.5 27h6', { n: 2 }],
  ],
  draw: [
    ['', box(8, 4, 56, 36, 3.5)],
    ['here draws slow', 'M16 29c5-13 11-15 13-8s5 10 10 1 8-10 11-4 4 7 6 3'],
    ['full there lights', ring(56.5, 20.5, 2.6), { n: 4 }],
  ],
  message: [
    ['', 'M12 5h48a4 4 0 0 1 4 4v19a4 4 0 0 1-4 4H27l-10 8v-8h-5a4 4 0 0 1-4-4V9a4 4 0 0 1 4-4z'],
    ['here draws', 'M17 14.5h36'], ['here draws', 'M17 22.5h21', { n: 2 }],
  ],
  recording: [
    ['', box(25, 2, 22, 40, 4.5)], ['', 'M33.5 37.5h5'],
    ['here draws slow', ring(36, 20, 7)], ['full here lights', ring(36, 20, 3), { n: 1 }],
  ],

  // Two halves of the mark, side by side: who opens the room, and who comes into it.
  start: [
    ['full here', ring(6, 22, 3.2)], ['here draws', 'M12 22h9'], ['here draws slow', ring(36, 22, 14.5)],
    ['full here presses', ring(36, 22, 3.4), { n: 1 }],
    ['dots', 'M52 22h9'], ['', ring(66, 22, 3.2)],
  ],
  join: [
    ['full there', ring(6, 22, 3.2)], ['there', 'M12 22h9'], ['there', ring(36, 22, 14.5)], ['full there', ring(36, 22, 3.4)],
    ['here draws back', 'M51 22h9'], ['full here comes', ring(66, 22, 3.2), { by: [6, 0] }],
  ],
  swap: [
    ['', box(4, 4, 21, 36, 4)], ['', box(47, 4, 21, 36, 4)],
    ['full here lights', `${box(8.5, 12, 4.5, 4.5, 1)}${box(16, 12, 4.5, 4.5, 1)}${box(8.5, 19.5, 4.5, 4.5, 1)}`],
    ['full there lights', `${box(51.5, 12, 4.5, 4.5, 1)}${box(59, 12, 4.5, 4.5, 1)}${box(59, 19.5, 4.5, 4.5, 1)}`, { n: 2 }],
    ['here draws', 'M30 17h12m-3.5-3.5 3.5 3.5-3.5 3.5'], ['there draws', 'M42 27H30m3.5-3.5L30 27l3.5 3.5', { n: 2 }],
  ],

  // No room, no network
  seal: [
    ['', box(11, 6, 50, 33, 3.5)], ['draws', 'M12.5 8.5L36 26 59.5 8.5'],
    ['full here presses', ring(36, 26.5, 5.5), { n: 2 }],
  ],
  light: [
    ['', box(4, 6, 32, 25, 3)], ['', 'M14 37h12'],
    ['full here flickers', `${box(9.5, 11, 5, 5, 1)}${box(17.5, 21, 5, 5, 1)}${box(25.5, 11, 5, 5, 1)}`],
    ['soft here flickers', `${box(17.5, 11, 5, 5, 1)}${box(9.5, 21, 5, 5, 1)}${box(25.5, 21, 5, 5, 1)}`, { n: 2 }],
    ['here lights', 'M41 12l6 3.5M41 18.5h7M41 25l6-3.5', { n: 1 }],
    ['', ring(60, 18.5, 9)], ['full there lights', ring(60, 18.5, 3.5), { n: 3 }],
  ],

  // Where received files go
  folder: [
    ['', 'M10 13.5h15l4 5h30a3 3 0 0 1 3 3V37a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3z'],
    ['there comes', 'M33 13.5V6.5a2 2 0 0 1 2-2h17a2 2 0 0 1 2 2v7M38 10h11', { by: [0, -9] }],
  ],
  tray: [
    ['', 'M10 27v10a3 3 0 0 0 3 3h46a3 3 0 0 0 3-3V27'],
    ['there comes', `${box(26, 4, 20, 27, 2.5)}M31 11.5h10M31 17h10M31 22.5h6`, { by: [0, -9] }],
  ],
  test: [
    ['dots', box(26, 4, 20, 27, 2.5)], ['there draws', 'M31 18l3.5 3.5 7-8', { n: 1 }], ['', 'M12 40h48'],
  ],

  // Where a camera's picture will be: its lens is alight while the browser is asked for one, and a line goes across
  // it once there will be none.
  camera: [
    ['', 'M13 11h9.7l3.3-5a2.6 2.6 0 0 1 2.2-1.2h15.6A2.6 2.6 0 0 1 46 6l3.3 5H59a4 4 0 0 1 4 4v21a4 4 0 0 1-4 4H13a4 4 0 0 1-4-4V15a4 4 0 0 1 4-4z'],
    ['', ring(36, 24.5, 9)], ['full here looks', ring(36, 24.5, 3.6)],
    ['draws across gap', 'M12.5 1.5l47 41'], ['draws across', 'M12.5 1.5l47 41'],
  ],
};

// The devices at the two ends of the thread, and in the list of those nearby.
const DEVICES = {
  computer: [['edge', box(11, 5, 50, 33, 3.5)], ['soft', box(11, 5, 50, 33, 3.5)], ['', 'M4 44.5h64']],
  tablet: [['edge', box(17, 3, 38, 45, 4.5)], ['soft', box(17, 3, 38, 45, 4.5)], ['', 'M33 43.5h6']],
  phone: [['edge', box(24, 2, 24, 47, 5)], ['soft', box(24, 2, 24, 47, 5)], ['', 'M33 7h6']],
};

function svgOf(parts, high) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', `0 0 72 ${high}`);
  svg.setAttribute('focusable', 'false');
  for (const [look, line, { n = 0, by = null } = {}] of parts) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', line);
    path.setAttribute('class', look);
    if (/draws/.test(look)) path.setAttribute('pathLength', '1');
    if (n) path.style.setProperty('--n', n);
    if (by) {
      path.style.setProperty('--dx', `${by[0]}px`);
      path.style.setProperty('--dy', `${by[1]}px`);
    }
    svg.append(path);
  }
  return svg;
}

/** What the name of a device says it is: "iPhone · Safari" is a phone. */
export function deviceKind(name) {
  if (/iphone|phone/i.test(name)) return 'phone';
  return /ipad|tablet/i.test(name) ? 'tablet' : 'computer';
}

/** A device in line, for `kind` one of phone, tablet and computer. */
export function drawDevice(kind) {
  const drawn = document.createElement('span');
  drawn.className = 'drawn-device';
  drawn.dataset.kind = kind;
  drawn.append(svgOf(DEVICES[kind], 51));
  return drawn;
}

function play(mark) {
  if (mark.classList.contains('is-playing')) return;
  mark.classList.add('is-playing');
  Promise.allSettled(mark.getAnimations({ subtree: true }).map((one) => one.finished))
    .then(() => mark.classList.remove('is-playing'));
}

/** Draws every mark the page asks for, and plays each at its moments. */
export function drawMarks(page = document) {
  const seen = new IntersectionObserver((entries) => {
    entries.filter((entry) => entry.isIntersecting).forEach(({ target }, i) => {
      seen.unobserve(target);
      // Those that come into view together play one after another.
      setTimeout(play, 260 + 110 * i, target);
    });
  }, { threshold: 1 });
  for (const owner of page.querySelectorAll('[data-mark]')) {
    const mark = document.createElement('span');
    mark.className = 'mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.append(svgOf(MARKS[owner.dataset.mark], 44));
    owner.prepend(mark);
    seen.observe(mark);
    owner.addEventListener('pointerenter', ({ pointerType }) => { if (pointerType === 'mouse') play(mark); });
    for (const moment of ['pointerdown', 'focusin']) owner.addEventListener(moment, () => play(mark));
  }
}

export const MARK_NAMES = Object.freeze(Object.keys(MARKS));
