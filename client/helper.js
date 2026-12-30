/**
 * ATONASHI — Work that would hold the page up, done beside it (Stage 53).
 *
 * `Helper` is the page's side: it hands jobs to a worker. Where a browser starts none, or it cannot
 * be fetched, the same work is done in the page. `answer` is the worker's side.
 */

export class Helper {
  /** `start()` makes the worker, and `work(job)` is what it does. */
  constructor(start, work) {
    this.work = work;
    this.waiting = new Map();
    this.jobs = 0;
    try {
      this.worker = start();
      this.worker.onmessage = ({ data: { id, answer: result, error } }) => {
        const job = this.waiting.get(id);
        this.waiting.delete(id);
        if (job && error) job.reject(new Error(error));
        else if (job) job.resolve(result);
      };
      this.worker.onerror = () => {
        this.ready = Promise.resolve(false);
        for (const job of this.waiting.values()) job.reject(new Error('The worker stopped'));
        this.waiting.clear();
      };
      // It runs once an empty job has come back.
      this.ready = this.post({}).then(() => true, () => false);
    } catch {
      this.ready = Promise.resolve(false);
    }
  }

  post(job) {
    this.jobs += 1;
    return new Promise((resolve, reject) => {
      this.waiting.set(this.jobs, { resolve, reject });
      this.worker.postMessage({ id: this.jobs, ...job }, job.picture ? [job.picture.data.buffer] : []);
    });
  }

  async do(job) {
    if (await this.ready) return this.post(job);
    return (await this.work(job)).answer;
  }
}

/**
 * In the worker: each message is { id, ...job }, and what `work(job)` makes of it goes back with
 * its id. `work` gives { answer, moved }: the answer, and which buffers go with it uncopied.
 */
export function answer(work) {
  self.onmessage = async ({ data }) => {
    const { id, ...job } = data || {};
    try {
      const { answer: result, moved } = await work(job);
      self.postMessage({ id, answer: result }, moved);
    } catch (err) {
      self.postMessage({ id, error: String((err && err.message) || err) });
    }
  };
}
