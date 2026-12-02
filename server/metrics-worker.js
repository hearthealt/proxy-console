import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { setTimeout as delay } from 'node:timers/promises';
import { Metrics } from './metrics.js';
import { HttpError } from './errors.js';

const day = 86400000;

export function requestRetention(value = '90') {
  const days = Number(value);
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new Error('USAGE_RETENTION_DAYS 必须为 1–3650 天');
  return days;
}

export class MetricsWorker {
  #worker;
  #pending = new Map();
  #nextId = 0;
  #closed = false;

  constructor(directory, retentionDays = 90) {
    this.#worker = new Worker(new URL(import.meta.url), { workerData: { directory, retentionDays } });
    this.#worker.on('message', ({ id, result, failed }) => {
      const job = this.#pending.get(id);
      if (!job) return;
      this.#pending.delete(id);
      if (failed) job.reject(new HttpError(500, '查询用量失败，请检查数据目录'));
      else job.resolve(result);
    });
    const stopped = () => {
      if (this.#closed) return;
      console.error('用量统计线程已停止，请检查 SQLite 和数据目录');
      this.#rejectPending();
    };
    this.#worker.on('error', stopped);
    this.#worker.on('exit', stopped);
  }

  query(method, params) {
    if (this.#closed || this.#pending.size >= 16) return Promise.reject(new HttpError(503, '用量统计暂不可用，请稍后重试'));
    const id = ++this.#nextId;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      try { this.#worker.postMessage({ id, method, query: params.toString() }); }
      catch (error) { this.#pending.delete(id); reject(error); }
    });
  }

  #rejectPending() {
    this.#closed = true;
    for (const job of this.#pending.values()) job.reject(new HttpError(503, '用量统计暂不可用，请稍后重试'));
    this.#pending.clear();
  }

  close() { this.#rejectPending(); return this.#worker.terminate(); }
}

if (!isMainThread) {
  const { directory, retentionDays } = workerData;
  const metrics = new Metrics(directory);

  async function prune() {
    const before = Date.now() - retentionDays * day;
    try {
      // 小批提交并在批次间让出执行权，避免长期占用 SQLite 写锁。
      while (metrics.pruneRequests(before) === 500) await delay(25);
    } catch { console.error('请求历史清理失败，将定时重试'); }
    setTimeout(prune, 60 * 60 * 1000).unref();
  }

  parentPort.on('message', ({ id, method, query }) => {
    try {
      if (method !== 'stats' && method !== 'list') throw new Error('Unknown metrics query');
      metrics.db.exec('BEGIN');
      let result;
      try { result = metrics[method](new URLSearchParams(query)); metrics.db.exec('COMMIT'); }
      catch (error) { metrics.db.exec('ROLLBACK'); throw error; }
      parentPort.postMessage({ id, result });
    } catch { parentPort.postMessage({ id, failed: true }); }
  });
  void prune();
}
