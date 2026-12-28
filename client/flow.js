/**
 * ATONASHI — What is on its way (Stage 51)
 *
 * A browser sends what a page hands it as fast as it dares. Handed megabytes at once, a fresh
 * connection loses packets by the hundred, in the queue of a router or inside the browser
 * itself, and then takes seconds to recover. So what a connection has on its way, handed over
 * and not yet confirmed by the other device, follows what it has been seen to carry: what goes
 * in one round trip, and a little on top, so that neither page runs out of work and a line that
 * can do better is noticed. A short line has little on its way, a long one megabytes after some
 * round trips, and a message or a pause never waits behind more than that.
 *
 * One Flow for each connection, and one Share for each thing that is sent. Towards a device that
 * confirms only now and then a Share has no Flow, and keeps to a fixed number of chunks (Stage 22).
 * So it does through the relay, where every confirmation counts as a message, except while a page
 * is drawn on beside the files (Stage 52): a line would wait behind megabytes.
 *
 * Numbers only: how many bytes each chunk on its way has, and when it left.
 */

// On top of what the road itself holds: a chunk on each device, what goes in the time both pages
// may need between one chunk and the next, and on a long road up to two chunks more, which would
// otherwise take long to fill.
const SPARE_BYTES = 128 * 1024;
const SPARE_MS = 12;
const LONG_MS = 50;
const LONG_BYTES_MS = 1024;
// The most, for each millisecond of road, and however short that is. Chrome throws away what
// exceeds some 790 KB before it has left the computer, and a browser's own inbox is smaller still.
const MOST_BYTES_MS = 32 * 1024;
const MOST_NEAR_BYTES = 384 * 1024;
// How long the best speed seen counts: so many round trips, and at least a second. It outlives
// the careful start a browser makes after every break, and messages: less than this on its way
// says nothing of what a line can do.
const SPEED_TRIPS = 10;
const SPEED_LEAST_MS = 1000;
const SPEED_LEAST_BYTES = 32 * 1024;
// The road is measured by the answer to the frame that announces a transfer, and while one goes
// on, after so many round trips but at least and at most so often, by a chunk with half as much
// on its way: the queue this side makes would count as road.
const TRIPS = 100;
const TRIP_LEAST_MS = 5000;
const TRIP_MOST_MS = 30_000;
// A page has other things to do as well: what took less than so many times as long as it should
// have did not take longer.
const WAVER = 1.5;
// The most a round trip counts for, so that no queue grows beyond about a second.
const MAX_TRIP_MS = 1000;
// Each time it is handed something, a browser sends no more than four packets, and the rest as the
// other browser confirms them. So that chunks on an empty road do not take several round trips,
// each is followed by a few frames that say nothing, until the first of them is confirmed. On a
// road shorter than this it is no use.
const AT_ONCE_BYTES = 4 * 1160;
const PUSH_LEAST_MS = 20;

class Flow {
  constructor(now = () => performance.now(), later = (wake, ms) => setTimeout(wake, ms)) {
    this._now = now;
    this._later = later;
    this._waiting = new Set();
    this._relay = false;
    this._follows = true;
    // While the road fills: when the next chunk is due, and what wakes those that wait for it.
    this._due = 0;
    this._timer = null;
    this._out = 0;
    // When the road was empty last, how many bytes it has taken since, and by when all of them
    // have arrived.
    this._emptyAt = 0;
    this._since = 0;
    this._emptyBy = 0;
    this._confirmedAt = 0;
    this._lastTrip = 0;
    this._speedSince = 0;
    this.forget();
  }

  /** The road may be another one now: nothing is known of it. */
  forget() {
    this._trip = Infinity;
    this._tripUntil = Infinity;
    // What one chunk said of a road that became longer.
    this._longer = 0;
    // Bytes a millisecond: the best of late, and of as long before.
    this._speed = 0;
    this._speedBefore = 0;
    // Whether the road fills: see _room().
    this._fills = false;
    // Whether frames that say nothing follow a chunk.
    this._pushes = false;
  }

  /** `beside`: a page is open on both devices, and the other one confirms every chunk meanwhile. */
  through(relay, beside) {
    this._relay = relay;
    const follows = !relay || beside;
    if (this._follows === follows) return;
    this._follows = follows;
    this.forget();
    this._wake();
  }

  get _best() {
    return Math.max(this._speed, this._speedBefore);
  }

  /** What the road itself holds when it is full. */
  get _road() {
    return this._best * Math.min(this._trip, MAX_TRIP_MS);
  }

  /** How many bytes may be on their way now. */
  get window() {
    if (this._trip === Infinity) return SPARE_BYTES;
    if (this._now() >= this._tripUntil) return Math.max(SPARE_BYTES, this._road / 2);
    const trip = Math.min(this._trip, MAX_TRIP_MS);
    const most = Math.max(MOST_NEAR_BYTES, trip * MOST_BYTES_MS);
    const spare = Math.max(this._best * SPARE_MS, Math.min(SPARE_BYTES, (trip - LONG_MS) * LONG_BYTES_MS));
    return Math.min(most, this._road + spare + SPARE_BYTES);
  }

  // The answer to an announcement. Both pages are busy just then, so it can say that the road is
  // shorter or as it was, but not that it is longer: chunks have to.
  _answered(trip) {
    if (trip < WAVER * this._trip) this._measured(Math.min(this._trip, trip));
  }

  _measured(trip) {
    this._trip = trip;
    this._tripUntil = this._now() + Math.min(TRIP_MOST_MS, Math.max(TRIP_LEAST_MS, TRIPS * trip));
  }

  // A road that has run empty is filled at the best speed seen, two chunks ahead at most: a burst
  // would wait in a router's queue, or be lost there. So it is after a break, after a page was busy
  // for longer than a round trip, and once the road was measured.
  _room(bytes) {
    if (this._out === 0 || !this._follows) return true;
    if (this._out + bytes > this.window) return false;
    const early = this._fills ? this._due - this._now() : 0;
    // Time alone brings its turn, and otherwise a confirmation does.
    if (early > 0 && this._timer === null) {
      this._timer = this._later(() => { this._timer = null; this._wake(); }, Math.ceil(early));
    }
    return early <= 0;
  }

  _took(bytes) {
    if (!this._follows) {
      this._out += bytes;
      return { bytes };
    }
    const at = this._now();
    // A busy page may not have confirmed yet what has arrived.
    const empty = this._out === 0 || at > this._emptyBy;
    if (empty) {
      this._emptyAt = at;
      this._since = 0;
      // The break itself says nothing of the speed.
      this._speedSince += at - this._confirmedAt;
      this._confirmedAt = at;
      // Nor does the first chunk after it say anything of the road, for the browser starts
      // carefully, and that may take several round trips.
      this._tripUntil = Math.max(this._tripUntil, at + 2 * this._trip);
      this._fills = this._best > 0;
      // Whatever went before, nothing is ahead.
      this._due = -Infinity;
      this._pushes = !this._relay && this._fills && this._trip >= PUSH_LEAST_MS;
    }
    if (this._fills) this._due = Math.max(this._due, at - SPARE_BYTES / this._best) + bytes / this._best;
    this._since += bytes;
    this._out += bytes;
    const ahead = Math.min(this._out, this._since);
    this._emptyBy = at + SPARE_MS + Math.max(this._trip, ahead / this._best);
    if (ahead + bytes > this._road + SPARE_BYTES) this._fills = false;
    // Everything on its way, this chunk included, arrives between the last confirmation and its
    // own. When a page was busy, confirmations come in a bunch and that looks shorter than it is:
    // it counts as no less than the round trip before.
    return { bytes, at, pushes: this._pushes, ahead, since: this._confirmedAt, least: this._lastTrip };
  }

  _confirmed(chunk) {
    this._out -= chunk.bytes;
    // What went while the road was not followed says nothing of it.
    if (chunk.at === undefined) return;
    const now = this._now();
    const trip = now - chunk.at;
    const late = Math.max(SPEED_LEAST_MS, SPEED_TRIPS * Math.min(this._trip, MAX_TRIP_MS));
    if (chunk.ahead >= SPEED_LEAST_BYTES && now - this._speedSince >= late) {
      this._speedBefore = this._speed;
      this._speed = 0;
      this._speedSince = now;
    }
    this._speed = Math.max(this._speed, chunk.ahead / Math.max(1, now - chunk.since, chunk.least));
    if (this._trip === Infinity) this._measured(trip);
    else if (chunk.at >= this._tripUntil) {
      // In front of a slow line there is a queue even now. The chunk did not wait in it if the line
      // was idle: if all that was on its way took longer than the line needs for it. How long it
      // keeps the line busy itself is no road either.
      const idle = now - chunk.since > WAVER * chunk.ahead / this._best;
      const road = idle ? trip - chunk.bytes / this._best : 0;
      if (road > this._trip && this._longer === 0) {
        // Or a page was busy: a chunk that goes from now on has to say so too.
        this._longer = road;
        this._tripUntil = now;
      } else {
        this._measured(Math.max(this._trip, Math.min(road, this._longer)));
        this._longer = 0;
        this._fills = true;
      }
    }
    this._trip = Math.min(this._trip, trip);
    this._lastTrip = trip;
    this._confirmedAt = now;
    if (chunk.at >= this._emptyAt) this._pushes = false;
  }

  /** Whoever has least on its way for its weight looks first whether there is room again. */
  _wake() {
    if (this._waiting.size === 0) return;
    const waiting = [...this._waiting].sort((a, b) => a.bytes / a.weight - b.bytes / b.weight);
    this._waiting.clear();
    for (const share of waiting) share._open();
  }
}

class Share {
  /**
   * `most`: chunks it may have on its way, 0 for a device that confirms nothing.
   * `ahead`: one chunk of it goes whatever else is on its way (a message, an offer).
   */
  constructor({ flow = null, most = 0, weight = 1, ahead = false } = {}) {
    this.weight = weight;
    this.bytes = 0;
    this.confirmedBytes = 0;
    this._flow = flow;
    this._most = most;
    this._ahead = ahead;
    this._chunks = [];
    this._confirmed = 0;
    this._beganAt = -1;
    this._resume = null;
  }

  /** It is announced, and the other device answers that at once. */
  begin() {
    if (this._flow && this._flow._out === 0) this._beganAt = this._flow._now();
  }

  /** Whether `bytes` more may go now. */
  room(bytes) {
    if (this._most === 0) return true;
    if (this._chunks.length >= this._most) return false;
    return !this._flow || (this._ahead && this.bytes === 0) || this._flow._room(bytes);
  }

  /** Resolves when it is worth asking again. */
  wait() {
    if (this._flow) this._flow._waiting.add(this);
    return new Promise((resolve) => { this._resume = resolve; });
  }

  _open() {
    if (this._resume) this._resume();
    this._resume = null;
  }

  /** A chunk is handed over. Returns how many frames that say nothing are to follow it. */
  take(bytes) {
    if (this._most === 0) return 0;
    const chunk = this._flow ? this._flow._took(bytes) : { bytes };
    this.bytes += bytes;
    this._chunks.push(chunk);
    return chunk.pushes ? Math.ceil(bytes / AT_ONCE_BYTES) - 1 : 0;
  }

  /**
   * The other device has the first `chunks` of it; none yet is its answer to the announcement.
   * What it says is never taken for more than was sent, and never takes back what it said before.
   */
  confirm(chunks) {
    if (!Number.isInteger(chunks)) return;
    if (chunks === 0 && this._flow && this._beganAt >= 0) this._flow._answered(this._flow._now() - this._beganAt);
    this._beganAt = -1;
    let more = Math.min(chunks - this._confirmed, this._chunks.length);
    if (more <= 0) return;
    for (; more > 0; more--) {
      const chunk = this._chunks.shift();
      this._confirmed += 1;
      this.bytes -= chunk.bytes;
      this.confirmedBytes += chunk.bytes;
      if (this._flow) this._flow._confirmed(chunk);
    }
    if (this._flow) this._flow._wake();
    else this._open();
  }

  /** Nothing more is expected of it: what it had on its way leaves room for others. */
  close() {
    if (this._flow) {
      this._flow._waiting.delete(this);
      this._flow._out -= this.bytes;
      this._flow._wake();
    }
    this._flow = null;
    this.bytes = 0;
    this._chunks = [];
    this._open();
  }
}

export { Flow, Share };
