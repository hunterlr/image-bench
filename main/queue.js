/* 批量队列：worker_threads 池 + 逐条派发 + 可取消。
 * sharp 不提供单张内部进度，所以进度按「已完成张数」算，不给假百分比。 */
const { Worker } = require('worker_threads');
const path = require('path');

const WORKER_FILE = path.join(__dirname, '..', 'worker', 'worker.js');

class Queue {
  /**
   * @param {object} cfg { entries, params, plan, jobs, threads, onEvent }
   */
  constructor(cfg) {
    this.params = cfg.params;
    this.plan = cfg.plan;
    this.jobs = Math.max(1, Math.min(cfg.jobs || 2, 4));
    this.threads = Math.max(1, cfg.threads || 3);
    this.onEvent = cfg.onEvent || (() => {});

    this.pending = cfg.entries.map((e, i) => ({ ...e, id: e.id || `f${i}` }));
    this.total0 = this.pending.length;
    this.running = new Map(); /* id -> { worker, entry } */
    this.workers = [];
    this.done = 0;
    this.failed = 0;
    this.cancelled = 0;
    this.inBytes = 0;
    this.outBytes = 0;
    this.startedAt = 0;
    this.stopped = false;
    this.disposed = false;
  }

  start() {
    if (!this.pending.length) {
      const totals = this.totals();
      this.onEvent({ type: 'finish', ...totals });
      return Promise.resolve(totals);
    }
    this.startedAt = Date.now();
    this.onEvent({ type: 'begin', total: this.total0 });

    return new Promise((resolve) => {
      this.resolve = resolve;
      for (let i = 0; i < Math.min(this.jobs, this.pending.length); i += 1) this.#spawn();
      this.#pump();
    });
  }

  #spawn() {
    const worker = new Worker(WORKER_FILE, { env: { BENCH_THREADS: String(this.threads) } });
    worker.on('message', (msg) => this.#onMessage(worker, msg));
    worker.on('error', (err) => this.#onCrash(worker, err));
    this.workers.push(worker);
  }

  /* 每个 worker 同时只跑一张；派发的路径规划失败则同一 worker 继续取下一条 */
  #pump() {
    if (!this.stopped) {
      const busy = new Set([...this.running.values()].map((r) => r.worker));
      for (const worker of this.workers) {
        if (busy.has(worker)) continue;
        let entry;
        while ((entry = this.pending.shift())) {
          try {
            const output = this.plan(entry);
            this.running.set(entry.id, { worker, entry });
            this.onEvent({ type: 'start', id: entry.id, name: entry.name });
            worker.postMessage({ id: entry.id, input: entry.path, output, ...this.params });
            break;
          } catch (err) {
            this.#settle(entry, { ok: false, code: 'PATH', message: String((err && err.message) || err) });
          }
        }
      }
    }
    this.#finishIfIdle();
  }

  #onMessage(worker, msg) {
    if (!msg || msg.ready) return;
    const slot = this.running.get(msg.id);
    if (!slot || slot.worker !== worker) return;
    this.running.delete(msg.id);
    this.#settle(slot.entry, msg);
    this.#pump();
  }

  #settle(entry, res) {
    if (res.ok) {
      this.done += 1;
      this.inBytes += res.inBytes || 0;
      this.outBytes += res.outBytes || 0;
    } else {
      this.failed += 1;
    }
    this.onEvent({
      type: res.ok ? 'done' : 'fail',
      id: entry.id,
      name: entry.name,
      completed: this.done + this.failed,
      total: this.total0,
      ...this.totals(),
      result: res,
    });
  }

  /* worker 抛异常（含原生层崩溃）：记失败并补一个 worker，保证整批不卡死 */
  #onCrash(worker, err) {
    const hit = [...this.running.entries()].find(([, slot]) => slot.worker === worker);
    if (hit) {
      const [id, slot] = hit;
      this.running.delete(id);
      this.#settle(slot.entry, { ok: false, code: 'WORKER_CRASH', message: String((err && err.message) || err) });
    }
    this.workers = this.workers.filter((w) => w !== worker);
    worker.terminate().catch(() => {});
    if (!this.stopped && this.pending.length && this.workers.length) this.#spawn();
    this.#pump();
  }

  cancel() {
    if (this.stopped) return;
    this.stopped = true;
    const skipped = this.pending.splice(0).length;
    this.cancelled += skipped;
    this.onEvent({ type: 'cancel', skipped, ...this.totals() });
    if (!this.running.size) this.#dispose();
  }

  #finishIfIdle() {
    if (this.running.size || this.pending.length) return;
    this.#dispose();
  }

  #dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.workers.forEach((w) => w.terminate().catch(() => {}));
    const totals = this.totals();
    this.onEvent({ type: 'finish', ...totals });
    if (this.resolve) this.resolve(totals);
  }

  totals() {
    const completed = this.done + this.failed;
    const remaining = this.pending.length + this.running.size;
    const per = completed ? (Date.now() - this.startedAt) / completed : 0;
    return {
      done: this.done,
      failed: this.failed,
      cancelled: this.cancelled,
      remaining,
      inBytes: this.inBytes,
      outBytes: this.outBytes,
      etaMs: Math.round(per * remaining),
    };
  }
}

module.exports = { Queue };
