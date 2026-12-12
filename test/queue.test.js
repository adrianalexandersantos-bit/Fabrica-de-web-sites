import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { setupDb } from './helpers.js';
import { q } from '../src/db/index.js';
import { enqueue, claim, complete, fail, defer, recoverExpired } from '../src/queue/queue.js';
import { WorkerPool, registerHandler } from '../src/queue/worker.js';
import { BudgetExceededError, NonRetryableError } from '../src/lib/errors.js';

before(setupDb);

test('prioridad y orden de reclamo', () => {
  const a = enqueue('t.a', { n: 1 }, { priority: 10 });
  const b = enqueue('t.a', { n: 2 }, { priority: 90 });
  assert.equal(claim('w1').id, b.id);
  assert.equal(claim('w1').id, a.id);
  assert.equal(claim('w1'), null);
  complete(a.id); complete(b.id);
});

test('deduplicación de tareas activas', () => {
  const a = enqueue('t.d', {}, { dedupeKey: 'k1' });
  const b = enqueue('t.d', {}, { dedupeKey: 'k1' });
  assert.equal(b.id, a.id); assert.equal(b.deduped, true);
  const t = claim('w1', { kinds: ['t.d'] }); complete(t.id);
  const c = enqueue('t.d', {}, { dedupeKey: 'k1' });
  assert.notEqual(c.id, a.id, 'tras completarse se puede volver a encolar');
  complete(claim('w1', { kinds: ['t.d'] }).id);
});

test('reintentos con backoff y paso a dead', () => {
  const t = enqueue('t.f', {}, { maxAttempts: 2 });
  claim('w1', { kinds: ['t.f'] });
  fail(t.id, new Error('boom'));
  let row = q.get('SELECT * FROM tasks WHERE id=?', t.id);
  assert.equal(row.status, 'queued'); assert.ok(row.run_at > new Date().toISOString(), 'backoff en el futuro');
  q.run('UPDATE tasks SET run_at = ? WHERE id=?', new Date(0).toISOString(), t.id);
  claim('w1', { kinds: ['t.f'] });
  fail(t.id, new Error('boom2'));
  row = q.get('SELECT * FROM tasks WHERE id=?', t.id);
  assert.equal(row.status, 'dead'); assert.equal(row.last_error, 'boom2');
});

test('recuperación de leases vencidos (caída del worker)', () => {
  const t = enqueue('t.r', {});
  claim('w-dead', { kinds: ['t.r'], leaseMs: -1000 });
  assert.equal(recoverExpired(), 1);
  const row = q.get('SELECT * FROM tasks WHERE id=?', t.id);
  assert.equal(row.status, 'queued');
  complete(claim('w2', { kinds: ['t.r'] }).id);
});

test('límite de concurrencia por tipo', () => {
  enqueue('t.l', {}); enqueue('t.l', {});
  const first = claim('w', { kinds: ['t.l'], kindLimits: { 't.l': 1 } });
  assert.ok(first);
  assert.equal(claim('w', { kinds: ['t.l'], kindLimits: { 't.l': 1 } }), null);
  complete(first.id);
  complete(claim('w', { kinds: ['t.l'], kindLimits: { 't.l': 1 } }).id);
});

test('defer no consume intentos (presupuesto)', () => {
  const t = enqueue('t.b', {}, { maxAttempts: 1 });
  claim('w', { kinds: ['t.b'] });
  defer(t.id, new Date(Date.now() + 3600e3).toISOString(), 'budget');
  const row = q.get('SELECT * FROM tasks WHERE id=?', t.id);
  assert.equal(row.status, 'queued'); assert.equal(row.attempts, 0);
  q.run(`UPDATE tasks SET status='cancelled' WHERE id=?`, t.id);
});

test('WorkerPool ejecuta en paralelo y respeta errores tipados', async () => {
  let concurrent = 0, peak = 0;
  registerHandler('t.work', async () => { concurrent++; peak = Math.max(peak, concurrent); await new Promise(r => setTimeout(r, 30)); concurrent--; return { ok: true }; });
  registerHandler('t.nonretry', async () => { throw new NonRetryableError('fatal'); });
  registerHandler('t.budget', async () => { throw new BudgetExceededError('sin presupuesto', new Date(Date.now() + 3600e3).toISOString()); });
  for (let i = 0; i < 6; i++) enqueue('t.work', { i });
  const nr = enqueue('t.nonretry', {}, { maxAttempts: 5 });
  const bt = enqueue('t.budget', {});
  const pool = new WorkerPool({ workerId: 'wp', concurrency: 3 });
  await pool.drain();
  assert.equal(peak, 3);
  assert.equal(q.get(`SELECT COUNT(*) n FROM tasks WHERE kind='t.work' AND status='done'`).n, 6);
  assert.equal(q.get('SELECT status FROM tasks WHERE id=?', nr.id).status, 'dead');
  const b = q.get('SELECT * FROM tasks WHERE id=?', bt.id);
  assert.equal(b.status, 'queued'); assert.equal(b.last_error, 'sin presupuesto');
});
