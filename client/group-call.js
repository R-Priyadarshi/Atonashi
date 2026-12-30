// Stage 49: a call of more than two devices ("Talk live", app.js).
//
// Devices that came into a room are connected to the one that made it, never to each other, so
// that one joins them: it gives each device the voices of all the others, mixed into one, and
// their pictures side by side in one. This happens on that device and in its memory only; what
// it gives goes over each connection sealed as in a call of two, and no server hears any of it.

import { beat, unbeat } from './live-relay.js';

/** Everybody's voice for each device, without its own. */
export class VoiceMix {
  /** `ctx`: the page's sound (holdSound); `voice`: this device's microphone track, or null. */
  constructor(ctx, voice) {
    this._ctx = ctx;
    this._own = voice ? ctx.createMediaStreamSource(new MediaStream([voice])) : new GainNode(ctx);
    this._devices = new Map(); // device → { voice, others }
  }

  /** The voices of everybody but `device`, whose own is `voice`: one track, the same each time. */
  without(device, voice) {
    let entry = this._devices.get(device);
    if (!entry) {
      entry = { voice: this._ctx.createMediaStreamSource(new MediaStream([voice])), others: this._ctx.createMediaStreamDestination() };
      this._own.connect(entry.others);
      for (const other of this._devices.values()) {
        other.voice.connect(entry.others);
        entry.voice.connect(other.others);
      }
      this._devices.set(device, entry);
    }
    return entry.others.stream.getAudioTracks()[0];
  }

  remove(device) {
    const entry = this._devices.get(device);
    if (!entry) return;
    this._devices.delete(device);
    entry.voice.disconnect();
    this._own.disconnect(entry.others);
    for (const other of this._devices.values()) other.voice.disconnect(entry.others);
    entry.others.stream.getTracks().forEach((track) => track.stop());
  }

  close() {
    for (const device of [...this._devices.keys()]) this.remove(device);
    this._own.disconnect();
  }
}

const sizeOf = (picture) => [picture.videoWidth ?? picture.width, picture.videoHeight ?? picture.height];

/**
 * How pictures of these sizes ([width, height] each) come out largest side by side, each whole, in a space of
 * `width` by `height`: in how many columns and rows, and how much of that space they take, from its top left. Two
 * or more keep out of its lower right `corner` ([width, height]), where this device's own picture lies.
 */
export function arrange(sizes, width, height, corner) {
  const several = sizes.length > 1;
  const [aside, below] = (several && corner) || [0, 0];
  let best = { columns: 1, rows: Math.max(1, sizes.length), width, height };
  let most = 0;
  // All of it, or with a strip for the corner left out: at the foot, or at the side.
  for (const [wide, high] of aside ? [[width, height], [width, height - below], [width - aside, height]] : [[width, height]]) {
    for (let columns = 1; columns <= sizes.length; columns += 1) {
      const rows = Math.ceil(sizes.length / columns);
      const [w, h] = [wide / columns, high / rows];
      const shown = sizes.map((size) => size.map((side) => side * Math.min(w / size[0], h / size[1])));
      const covered = aside && shown.some((size, i) => ((i % columns) + 0.5) * w + size[0] / 2 > width - aside + 0.5
        && (Math.floor(i / columns) + 0.5) * h + size[1] / 2 > height - below + 0.5);
      const area = covered ? 0 : shown.reduce((sum, size) => sum + size[0] * size[1], 0);
      if (area > most * 1.001) [best, most] = [{ columns, rows, width: wide, height: high }, area];
    }
  }
  return best;
}

// The shape a call is shown in (.call-media). It stays the same whoever comes and goes: not every
// browser follows a picture that changes its shape on the way.
const WIDTH = 960;
const HEIGHT = 720;
// What a device's own picture takes of its corner there (.is-group .call-self).
const OWN = Object.freeze([WIDTH / 4, HEIGHT / 4]);

/** Everybody's camera for each device, without its own, side by side in one picture. */
export class PictureWall {
  constructor() {
    this._pictures = new Map(); // device → the element that shows its camera
    this._walls = new Map(); // device → { draw, track, corner }
    this._draw = (spare) => { if (spare) for (const [device, wall] of this._walls) this._paint(device, wall); };
    beat(this._draw);
  }

  /** `pictures`: a Map from each device whose camera is on to the element that shows it. */
  show(pictures) {
    this._pictures = pictures;
  }

  /**
   * The cameras of everybody but `device`, as one track; null while none of them is on. While its own is on
   * that device shows it in the lower right `corner`.
   */
  without(device, corner = true) {
    if (![...this._pictures.keys()].some((other) => other !== device)) return null;
    let wall = this._walls.get(device);
    if (!wall) {
      const canvas = document.createElement('canvas');
      canvas.width = WIDTH;
      canvas.height = HEIGHT;
      wall = { draw: canvas.getContext('2d', { alpha: false }), track: canvas.captureStream().getVideoTracks()[0], corner };
      this._walls.set(device, wall);
      this._paint(device, wall);
    }
    return wall.track;
  }

  remove(device) {
    const wall = this._walls.get(device);
    if (!wall) return;
    this._walls.delete(device);
    wall.track.stop();
    wall.draw.canvas.width = 0;
  }

  close() {
    unbeat(this._draw);
    for (const device of [...this._walls.keys()]) this.remove(device);
    this._pictures = new Map();
  }

  // Row by row, each picture whole in its part. A last row that is not full stands in the middle, but beside
  // the device's own picture.
  _paint(device, { draw, corner }) {
    const shown = [...this._pictures].filter(([other, picture]) => other !== device && sizeOf(picture)[0]).map(([, picture]) => picture);
    draw.fillStyle = '#000';
    draw.fillRect(0, 0, WIDTH, HEIGHT);
    const own = corner && this._pictures.has(device) ? OWN : undefined;
    const { columns, rows, width, height } = arrange(shown.map(sizeOf), WIDTH, HEIGHT, own);
    shown.forEach((picture, i) => {
      const [w, h] = sizeOf(picture);
      const scale = Math.min(width / columns / w, height / rows / h);
      const row = Math.floor(i / columns);
      const inRow = own ? columns : Math.min(columns, shown.length - row * columns);
      const middle = width / 2 + ((i % columns) - (inRow - 1) / 2) * (width / columns);
      draw.drawImage(picture, middle - (w * scale) / 2, ((row + 0.5) * height) / rows - (h * scale) / 2, w * scale, h * scale);
    });
  }
}
