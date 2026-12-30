/**
 * ATONASHI — The thread between the devices (Stage 53)
 *
 * The mark of the app is two devices and the line between them. At the head of the dashboard and in a call,
 * that line is drawn as it is at this moment. It grows out of this device when a room opens, the other device's
 * half comes to meet it, and the two are one line once they are connected. What is sent runs along it, faster
 * where it really goes faster, and a voice swings it, from the side it is spoken on, as loud as it is.
 *
 * Nothing on it moves that does not happen: with nothing on its way it is a still line, and nothing is drawn.
 * The line is the page's (app.css); here is what moves on it. A device set to less motion gets the line alone.
 */

const WAYS = ['out', 'in'];
// A page that was away for a moment goes on from where it was.
const LONGEST_STEP_S = 0.05;
// Below this there is silence, and a line that swings by less is at rest. It then listens again so often.
const SILENT = 0.03;
const AT_REST = 0.002;
const LISTEN_MS = 120;
// How fast a voice runs along the line, and how long its waves are, one side's a little longer than the other's.
const VOICE_PX_S = 240;
const VOICE_WAVES_PX = [34, 41];
const VOICE_STEP_PX = 3;
// So many loudnesses a second are kept, for as long as a voice takes along the line. It rises with a voice and dies
// away like a string, by so much of the way each time.
const HEARD_HZ = 60;
const RISES = 0.17;
const DIES = 0.06;
const MESSAGE_PX_S = 460;

/** How fast what is sent runs, in pixels a second, and how far apart, by the bytes a second it goes at. */
export function pace(rate) {
  const doublings = Math.max(0, Math.log2(Math.max(rate, 1) / (64 * 1024)));
  return { speed: Math.min(130 + 42 * doublings, 560), gap: Math.max(88 - 6 * doublings, 26) };
}

/** How far a sound of this strength (its root mean square) swings the line, 0 to 1: soft speech is seen too. */
export function swing(strength) {
  return Math.min(1, 1.9 * Math.sqrt(Math.max(0, strength)));
}

/** Listens to a sound of the page: `now()` is how far it swings the line at this moment. */
export function listen(ctx, source) {
  const ear = new AnalyserNode(ctx, { fftSize: 1024 });
  const heard = new Float32Array(ear.fftSize);
  source.connect(ear);
  return {
    now() {
      ear.getFloatTimeDomainData(heard);
      return swing(Math.sqrt(heard.reduce((sum, sample) => sum + sample * sample, 0) / heard.length));
    },
    stop: () => source.disconnect(ear),
  };
}

export class Thread {
  /** Draws on `canvas`. `onarrive` hears of each thing that has reached the other end, or this one. */
  constructor(canvas, { onarrive = () => {} } = {}) {
    this._canvas = canvas;
    this._onarrive = onarrive;
    this._less = matchMedia('(prefers-reduced-motion: reduce)');
    this._runs = { out: { rate: 0, next: 0, on: [], ...pace(0) }, in: { rate: 0, next: 0, on: [], ...pace(0) } };
    this._held = false;
    this._voices = null;
    this._heard = [[], []];
    this._due = 0;
    this._last = 0;
    this._inView = true;
    this._wake = this._wake.bind(this);
    this._less.addEventListener('change', this._wake);
    this._watching = [];
    this.moved();
  }

  /** Whether something on it moves. */
  get moving() {
    return !!this._frame;
  }

  /** The canvas is in another window now (small-window.js): one that is out of sight draws and measures nothing. */
  moved() {
    this._window = this._canvas.ownerDocument.defaultView;
    this._frame = null;
    this._listening = 0;
    for (const watching of this._watching) watching.disconnect();
    this._watching = [
      new this._window.ResizeObserver(this._wake),
      new this._window.IntersectionObserver((entries) => {
        this._inView = entries.at(-1).isIntersecting;
        this._wake();
      }),
    ];
    for (const watching of this._watching) watching.observe(this._canvas);
    this._wake();
  }

  /** So many bytes a second go this way; none, and what is still on its way runs out at the other end. */
  flow(way, rate) {
    const run = this._runs[way];
    if (rate > 0) Object.assign(run, pace(rate), run.rate ? {} : { next: 0 });
    run.rate = rate;
    this._wake();
  }

  /** Paused: what is on its way stands where it is. */
  hold(on) {
    if (this._held === on) return;
    this._held = on;
    this._wake();
  }

  /** One thing goes across: a message, or the ring of a call, which no pause holds. */
  send(way, ring = false) {
    if (this._less.matches || !this._inView) return;
    this._runs[way].on.push({ at: 0, one: true, ring });
    this._wake();
  }

  /** `hear` says how loud this side and the other are, each 0 to 1; without it nobody talks. */
  voices(hear) {
    this._voices = hear;
    this._heard = [[], []];
    this._wipe();
    this._wake();
  }

  /** The connection is gone, and what was on its way with it. */
  clear() {
    for (const way of WAYS) Object.assign(this._runs[way], { rate: 0, next: 0, on: [] });
    this._wipe();
  }

  // Whether something is on its way, and not held.
  get _goes() {
    return WAYS.some((way) => this._runs[way].on.some(({ ring }) => ring || !this._held) || (this._runs[way].rate && !this._held));
  }

  _wake() {
    this._window.clearTimeout(this._listening);
    if (!this._frame && (this._goes || this._voices)) this._next();
  }

  _next() {
    // One that was asked of the window before is no longer it.
    const frame = {};
    this._frame = frame;
    this._window.requestAnimationFrame((now) => {
      if (this._frame === frame) this._tick(now);
    });
  }

  _tick(now) {
    this._frame = null;
    const { clientWidth: width, clientHeight: height } = this._canvas;
    if (this._less.matches || !this._inView || !width) {
      for (const way of WAYS) this._runs[way].on = [];
      this._wipe();
      return;
    }
    const step = Math.min(LONGEST_STEP_S, Math.max(0, now - this._last) / 1000);
    this._last = now;
    for (const way of WAYS) this._move(way, step, width);
    const talking = this._hear(step, width);
    this._draw(width, height, now / 1000);
    if (talking || this._goes) this._next();
    else if (this._voices) this._listening = this._window.setTimeout(this._wake, LISTEN_MS);
  }

  _move(way, step, width) {
    const run = this._runs[way];
    for (const thing of run.on) if (thing.ring || !this._held) thing.at += (thing.one ? MESSAGE_PX_S : run.speed) * step;
    if (run.rate && !this._held) {
      run.next -= run.speed * step;
      while (run.next <= 0) {
        run.on.push({ at: -run.next });
        run.next += run.gap;
      }
    }
    const before = run.on.length;
    run.on = run.on.filter((thing) => thing.at < width);
    if (run.on.length < before) this._onarrive(way);
  }

  // Keeps how loud each side was, the latest first, and says whether the line still swings.
  _hear(step, width) {
    if (!this._voices) return false;
    const loud = this._voices().map((is) => (is < SILENT ? 0 : is));
    for (this._due += step * HEARD_HZ; this._due >= 1; this._due -= 1) {
      this._heard.forEach((heard, side) => {
        const before = heard[0] || 0;
        const is = before + (loud[side] - before) * (loud[side] > before ? RISES : DIES);
        heard.unshift(is < AT_REST ? 0 : is);
        heard.length = Math.min(heard.length, 1 + Math.ceil((width / VOICE_PX_S) * HEARD_HZ));
      });
    }
    return loud.some(Boolean) || this._heard.some((heard) => heard.some(Boolean));
  }

  _wipe() {
    this._canvas.getContext('2d').clearRect(0, 0, this._canvas.width, this._canvas.height);
  }

  _draw(width, height, time) {
    const canvas = this._canvas;
    const sharp = Math.min(this._window.devicePixelRatio || 1, 3);
    if (canvas.width !== Math.round(width * sharp) || canvas.height !== Math.round(height * sharp)) {
      canvas.width = Math.round(width * sharp);
      canvas.height = Math.round(height * sharp);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(sharp, 0, 0, sharp, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.lineCap = 'round';
    const style = this._window.getComputedStyle(canvas);
    const color = (name) => style.getPropertyValue(name).trim();
    const colors = { out: color('--accent'), in: color('--mint'), light: color('--spark') };
    if (this._voices) this._drawVoices(ctx, width, height / 2, time, colors);
    const both = WAYS.every((way) => this._runs[way].on.some((thing) => !thing.one));
    for (const way of WAYS) this._drawRun(ctx, width, height / 2, way, both, colors);
  }

  _drawRun(ctx, width, middle, way, both, colors) {
    const { speed, on } = this._runs[way];
    const tail = 12 + speed / 14;
    // What goes both ways at once passes on two lanes.
    let y = middle;
    if (both) y += way === 'out' ? -4 : 4;
    const x = (at) => (way === 'out' ? at : width - at);
    const dot = (at, r, color, seen) => {
      ctx.globalAlpha = seen;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x(at), y, r, 0, 2 * Math.PI);
      ctx.fill();
    };
    for (const { at, one } of on) {
      const seen = Math.min(1, at / 16, (width - at) / 10);
      if (!one) {
        // A light with its tail behind it.
        const end = Math.max(0, at - tail);
        const fades = ctx.createLinearGradient(x(end), 0, x(at), 0);
        fades.addColorStop(0, 'transparent');
        fades.addColorStop(1, colors[way]);
        ctx.globalAlpha = seen;
        ctx.strokeStyle = fades;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(x(end), y);
        ctx.lineTo(x(at), y);
        ctx.stroke();
      }
      dot(at, one ? 10 : 6, colors[way], 0.24 * seen);
      dot(at, one ? 4.5 : 2.6, one ? colors[way] : colors.light, seen);
    }
    ctx.globalAlpha = 1;
  }

  // Each voice leaves its own end and is softer or louder all along the line, as it was when it was spoken.
  _drawVoices(ctx, width, middle, time, colors) {
    const [mine, theirs] = this._heard;
    const high = middle - 3;
    const loudAt = (heard, away) => heard[Math.round((away / VOICE_PX_S) * HEARD_HZ)] || 0;
    const waves = VOICE_WAVES_PX.map((long) => (2 * Math.PI) / long);
    const shades = ctx.createLinearGradient(0, 0, width, 0);
    shades.addColorStop(0, colors.out);
    shades.addColorStop(1, colors.in);
    ctx.strokeStyle = shades;
    // A string that swings is seen at both turns: the line, and its shadow on the other side.
    for (const [side, seen, wide] of [[1, 1, 2.25], [-0.62, 0.38, 1.5]]) {
      ctx.globalAlpha = seen;
      ctx.lineWidth = wide;
      ctx.beginPath();
      for (let x = 0; x <= width; x += VOICE_STEP_PX) {
        // Both ends are held.
        const free = Math.min(1, x / 22, (width - x) / 22);
        const from = loudAt(mine, x) * Math.sin(waves[0] * (x - VOICE_PX_S * time));
        const to = loudAt(theirs, width - x) * Math.sin(waves[1] * (x + VOICE_PX_S * time));
        ctx.lineTo(x, middle + side * high * free * Math.max(-1, Math.min(1, from + to)));
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}
