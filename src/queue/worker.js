// Pool de workers asíncronos sobre la cola persistente.
// Varios procesos pueden compartir la misma BD: el reclamo es atómico.
import { claim, complete, fail, defer, heartbeat, recoverExpired } from './queue.js';
import { getSetting } from '../lib/settings.js';
import { BudgetExceededError, NonRetryableError } from '../lib/errors.js';

const handlers = new Map();
export function registerHandler(kind, fn) { handlers.set(kind, fn); }
export function registeredKinds() { return [...handlers.keys()]; }

export class WorkerPool {
  constructor({ workerId, pollMs = 1000, concurrency = null } = {}) {
    this.workerId = workerId; this.pollMs = pollMs; this.fixedConcurrency = concurrency;
    this.active = new Map(); this.running = false; this.timer = null;
  }
  get concurrency() { return this.fixedConcurrency ?? Number(getSetting('workers.concurrency') || 1); }

  start() {
    if (this.running) return;
    this.running = true;
    recoverExpired();
    this.recoverTimer = setInterval(() => recoverExpired(), 60_000);
    this.loop();
  }
  async stop() {
    this.running = false;
    clearTimeout(this.timer); clearInterval(this.recoverTimer);
    await Promise.allSettled([...this.active.values()]);
  }

  loop() {
    if (!this.running) return;
    try { this.fill(); } catch (e) { console.error('[worker] fill', e); }
    this.timer = setTimeout(() => this.loop(), this.pollMs);
  }

  /** Reclama tareas hasta llenar la concurrencia. Devuelve cuántas inició. */
  fill() {
    let started = 0;
    while (this.active.size < this.concurrency) {
      const task = claim(this.workerId, { kinds: registeredKinds(), kindLimits: getSetting('workers.kind_limits') || {} });
      if (!task) break;
      const p = this.run(task).finally(() => this.active.delete(task.id));
      this.active.set(task.id, p);
      started++;
    }
    return started;
  }

  async run(task) {
    const handler = handlers.get(task.kind);
    const hb = setInterval(() => heartbeat(task.id), 60_000);
    try {
      if (!handler) throw new NonRetryableError(`Sin handler para ${task.kind}`);
      const result = await handler(task.payload, task);
      complete(task.id, result ?? null);
    } catch (e) {
      if (e instanceof BudgetExceededError) {
        defer(task.id, e.resumeAt, e.message);
      } else {
        fail(task.id, e, { retryable: !(e instanceof NonRetryableError) });
        if (!(e instanceof NonRetryableError) || process.env.NODE_ENV !== 'test') {
          console.error(`[worker] ${task.kind}#${task.id}:`, e.message);
        }
      }
    } finally { clearInterval(hb); }
  }

  /** Para tests: procesa hasta vaciar la cola elegible. */
  async drain({ maxRounds = 200 } = {}) {
    for (let i = 0; i < maxRounds; i++) {
      this.fill();
      if (!this.active.size) return;
      await Promise.race([...this.active.values()]);
    }
  }
}

