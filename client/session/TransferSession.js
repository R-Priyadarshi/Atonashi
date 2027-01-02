/**
 * One transfer that is coming in
 *
 * It takes the chunks in order and gives them out as one stream. An END closes that stream and an
 * ABORT breaks it, so that half a file never passes for a whole one. What the reader has not taken
 * yet waits in a queue with a limit.
 */

// The receive queue is bounded in bytes. Every queued chunk is charged at least this
// much, so the bound also limits how many chunks can wait: without it a peer could
// queue millions of empty or one-byte chunks and never reach the byte limit.
const QUEUE_HIGH_WATER_BYTES = 4 * 1024 * 1024;
const MIN_QUEUED_CHUNK_COST_BYTES = 4096;

function queuedChunkCost(chunk) {
  const size = (chunk && chunk.byteLength) ? chunk.byteLength : 0;
  return Math.max(size, MIN_QUEUED_CHUNK_COST_BYTES);
}

class TransferSession {
  /**
   * @param {Uint8Array} transferId the very array SessionManager has, not a copy of it
   */
  constructor(transferId) {
    if (!(transferId instanceof Uint8Array) || transferId.length !== 8) {
      throw new Error('Invalid transferId');
    }

    this.transferId = transferId;

    this.stream = null;
    this.controller = null;

    this.expectedChunkIndex = 0;

    // Optional per-transfer metadata (sent once after START).
    this.metaFlags = 0;
    this.metaBytes = null;

    /**
     * Optional callback invoked on META.
     * ({ flags: number, meta: Uint8Array }) => void
     */
    this.onMeta = null;

    this.started = false;
    this.destroyed = false;
    this.completed = false;
  }

  /**
   * Called exactly once on MSG_START
   */
  handleStart() {
    if (this.started || this.destroyed) return;

    this.started = true;
    this.expectedChunkIndex = 0;

    // The queue has a limit in bytes. WebRTC cannot be told to wait, but a reader that stops does
    // not fill the memory either.
    this.stream = new ReadableStream({
      start: (controller) => {
        this.controller = controller;
      },
      cancel: () => {
        // Consumer cancellation = abort
        this._abort('consumer cancelled');
      },
    }, {
      highWaterMark: QUEUE_HIGH_WATER_BYTES,
      size: queuedChunkCost,
    });
  }

  /**
   * Consumer-facing stream
   */
  getStream() {
    return this.stream;
  }

  /**
   * Handle incoming data chunk
   */
  handleChunk(chunkIndex, payload) {
    if (this.destroyed || !this.started || !this.controller) return;

    if (chunkIndex !== this.expectedChunkIndex) {
      this._abort('chunk order mismatch');
      return;
    }

    // A reader that does not keep up ends the transfer.
    const desired = this.controller.desiredSize;
    if (desired !== null && desired !== undefined) {
      if (desired < queuedChunkCost(payload)) {
        this._abort('receiver backpressure overflow');
        return;
      }
    }

    try {
      this.controller.enqueue(payload);
      this.expectedChunkIndex++;
    } catch {
      this._abort('enqueue failed');
    }
  }

  /**
   * Handle optional transfer metadata (one-shot, after START).
   */
  handleMeta(flags, metaBytes) {
    if (this.destroyed || !this.started) return;

    if (this.metaBytes) {
      this._abort('duplicate meta');
      return;
    }

    if (!(metaBytes instanceof Uint8Array)) {
      this._abort('invalid meta payload');
      return;
    }

    this.metaFlags = (flags & 0xff) >>> 0;
    this.metaBytes = metaBytes;

    if (this.onMeta) {
      try {
        this.onMeta({ flags: this.metaFlags, meta: metaBytes });
      } catch {
        // Observer failures must never affect transfer lifecycle.
      }
    }
  }

  getMeta() {
    if (!this.metaBytes) return null;
    return { flags: this.metaFlags, meta: this.metaBytes };
  }

  /**
   * Handle clean transfer completion
   */
  handleEnd(totalChunks) {
    if (this.destroyed || !this.started) return;

    if (totalChunks !== this.expectedChunkIndex) {
      this._abort('chunk count mismatch');
      return;
    }

    this.completed = true;
    this._close();
  }

  /**
   * Handle abort (sender abort or channel death)
   */
  handleAbort(reason = 'aborted') {
    if (this.destroyed) return;
    this._abort(reason);
  }

  /**
   * Ends the transfer because everything does (SessionManager). To its reader this is an abort.
   */
  destroy() {
    if (this.destroyed) return;
    this._abort('destroyed');
  }

  /* ---------- Internal termination ---------- */

  _close() {
    if (this.destroyed) return;
    this.destroyed = true;

    if (this.controller) {
      try {
        this.controller.close();
      } catch { }
      this.controller = null;
    }

    this._reset();
  }

  _abort(reason) {
    if (this.destroyed) return;
    this.destroyed = true;

    if (this.controller) {
      try {
        this.controller.error(new Error(reason));
      } catch { }
      this.controller = null;
    }

    this._reset();
  }

  _reset() {
    this.stream = null;
    this.started = false;
    this.completed = false;
    this.expectedChunkIndex = 0;
    this.metaFlags = 0;
    this.metaBytes = null;
    this.onMeta = null;
  }
}

export { TransferSession };
