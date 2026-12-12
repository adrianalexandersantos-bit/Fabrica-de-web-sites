// Cola persistente en SQLite: prioridades, reintentos con backoff, deduplicación,
// arrendamiento (lease) con recuperación ante caídas y límites de concurrencia por tipo.
import { q, getDb, nowIso, parseJson } from '../db/index.js';
import { emit } from '../lib/events.js';

const LEASE_MS = 10 * 60 * 1000;

/** Encola una tarea. Si existe otra activa con el mismo dedupe_key, devuelve la existente. */
export function enqueue(kind, payload = {}, { priority = 50, runAt = null, maxAttempts = 3, dedupeKey = null } = {}) {
  if (dedupeKey) {
    const existing = q.get(`SELECT * FROM tasks WHERE dedupe_key = ? AND status IN ('queued','running')`, dedupeKey);
    if (existing) return { ...existing, deduped: true };
  }
  const r = q.run(`INSERT INTO tasks (kind, payload, priority, run_at, max_attempts, dedupe_key) VALUES (?,?,?,?,?,?)`,
    kind, JSON.stringify(payload), priority, runAt || nowIso(), maxAttempts, dedupeKey);
  const task = q.get('SELECT * FROM tasks WHERE id = ?', r.lastInsertRowid);
  emit('task', { id: task.id, kind, status: 'queued' });
  return task;
}

/**
 * Reclama atómicamente la siguiente tarea elegible.
 * kindLimits: { kind: maxRunning } — tipos saturados se excluyen.
 */
export function claim(workerId, { kinds = null, kindLimits = {}, leaseMs = LEASE_MS } = {}) {
  const now = nowIso();
  const running = Object.fromEntries(q.all(`SELECT kind, COUNT(*) n FROM tasks WHERE status='running' GROUP BY kind`).map(r => [r.kind, r.n]));
  const saturated = Object.entries(kindLimits).filter(([k, lim]) => (running[k] || 0) >= lim).map(([k]) => k);
  const conds = [`status = 'queued'`, `run_at <= ?`];
  const params = [now];
  if (saturated.length) { conds.push(`kind NOT IN (${saturated.map(() => '?').join(',')})`); params.push(...saturated); }
  if (kinds?.length) { conds.push(`kind IN (${kinds.map(() => '?').join(',')})`); params.push(...kinds); }
  const lockedUntil = new Date(Date.now() + leaseMs).toISOString();
  const row = getDb().prepare(`UPDATE tasks SET status='running', locked_by=?, locked_until=?, attempts=attempts+1, updated_at=?
     WHERE id = (SELECT id FROM tasks WHERE ${conds.join(' AND ')} ORDER BY priority DESC, run_at ASC, id ASC LIMIT 1)
       AND status = 'queued'
     RETURNING *`).get(workerId, lockedUntil, now, ...params);
  if (!row) return null;
  row.payload = parseJson(row.payload, {});
  return row;
}

export function heartbeat(taskId, leaseMs = LEASE_MS) {
  q.run(`UPDATE tasks SET locked_until=? WHERE id=? AND status='running'`, new Date(Date.now() + leaseMs).toISOString(), taskId);
}

export function complete(taskId, result = null) {
  q.run(`UPDATE tasks SET status='done', result=?, finished_at=?, updated_at=?, locked_by=NULL, locked_until=NULL WHERE id=?`,
    result == null ? null : JSON.stringify(result), nowIso(), nowIso(), taskId);
  emit('task', { id: taskId, status: 'done' });
}

/** Falla: reintento con backoff exponencial o 'dead' al agotar intentos. retryable=false => dead directo. */
export function fail(taskId, error, { retryable = true, delayMs = null } = {}) {
  const t = q.get('SELECT attempts, max_attempts FROM tasks WHERE id=?', taskId);
  if (!t) return;
  const msg = String(error?.message || error).slice(0, 4000);
  if (retryable && t.attempts < t.max_attempts) {
    const backoff = delayMs ?? Math.min(30_000 * 2 ** (t.attempts - 1), 60 * 60 * 1000);
    q.run(`UPDATE tasks SET status='queued', last_error=?, run_at=?, locked_by=NULL, locked_until=NULL, updated_at=? WHERE id=?`,
      msg, new Date(Date.now() + backoff).toISOString(), nowIso(), taskId);
    emit('task', { id: taskId, status: 'retry' });
  } else {
    q.run(`UPDATE tasks SET status='dead', last_error=?, finished_at=?, locked_by=NULL, locked_until=NULL, updated_at=? WHERE id=?`,
      msg, nowIso(), nowIso(), taskId);
    emit('task', { id: taskId, status: 'dead' });
  }
}

/** Pospone sin consumir intento (p. ej. presupuesto agotado hasta mañana). */
export function defer(taskId, runAt, reason) {
  q.run(`UPDATE tasks SET status='queued', attempts=MAX(attempts-1,0), run_at=?, last_error=?, locked_by=NULL, locked_until=NULL, updated_at=? WHERE id=?`,
    runAt, reason, nowIso(), taskId);
}

export function cancelTasks(where, ...params) {
  return q.run(`UPDATE tasks SET status='cancelled', finished_at=?, updated_at=? WHERE status IN ('queued') AND ${where}`, nowIso(), nowIso(), ...params).changes;
}

/** Recupera tareas cuyo worker murió (lease vencido). */
export function recoverExpired() {
  const now = nowIso();
  const expired = q.all(`SELECT id, attempts, max_attempts FROM tasks WHERE status='running' AND locked_until < ?`, now);
  for (const t of expired) fail(t.id, new Error('Lease vencido: el worker se detuvo o se reinició'), { retryable: true, delayMs: 0 });
  return expired.length;
}

export function queueStats() {
  return q.all(`SELECT kind, status, COUNT(*) n FROM tasks WHERE status IN ('queued','running','dead') GROUP BY kind, status`);
}
