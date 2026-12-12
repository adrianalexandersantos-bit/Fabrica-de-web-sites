// Programador: encola tareas periódicas en la cola persistente (deduplicadas).
import { q, nowIso } from '../db/index.js';
import { enqueue } from '../queue/queue.js';

export const DEFAULT_SCHEDULES = [
  ['autopilot', 'engine.autopilot', 300, 'Piloto automático: investiga y lanza producción si el modo automático está activo'],
  ['sync-ga4', 'sync.ga4', 3600, 'Sincronizar Google Analytics 4 (últimos 3 días)'],
  ['sync-gsc', 'sync.gsc', 6 * 3600, 'Sincronizar Search Console (últimos 10 días; retraso típico 2–3 días)'],
  ['sync-adsense', 'sync.adsense', 3 * 3600, 'Sincronizar AdSense: ingresos, sitios y pagos'],
  ['sync-index', 'sync.index', 12 * 3600, 'Comprobar indexación con URL Inspection'],
  ['analyze', 'engine.analyze', 24 * 3600, 'Analizar páginas existentes y expandir categorías con mejores resultados'],
  ['discover', 'engine.discover', 24 * 3600, 'Descubrir nichos nuevos con búsqueda web'],
  ['optimize', 'engine.optimize', 24 * 3600, 'Detectar páginas de bajo valor y optimizarlas'],
];

export function seedSchedules() {
  for (const [name, kind, interval, description] of DEFAULT_SCHEDULES) {
    q.run(`INSERT INTO schedules (name, task_kind, interval_seconds, description, next_run_at) VALUES (?,?,?,?,?) ON CONFLICT(name) DO NOTHING`,
      name, kind, interval, description, new Date(Date.now() + 60_000).toISOString());
  }
}

export function tick(now = new Date()) {
  const due = q.all(`SELECT * FROM schedules WHERE enabled = 1 AND (next_run_at IS NULL OR next_run_at <= ?)`, now.toISOString());
  for (const s of due) {
    enqueue(s.task_kind, JSON.parse(s.payload || '{}'), { priority: 30, dedupeKey: `sched:${s.name}`, maxAttempts: 2 });
    q.run(`UPDATE schedules SET last_run_at = ?, next_run_at = ? WHERE name = ?`, nowIso(), new Date(now.getTime() + s.interval_seconds * 1000).toISOString(), s.name);
  }
  return due.length;
}

export function runNow(name) {
  const s = q.get('SELECT * FROM schedules WHERE name = ?', name);
  if (!s) throw new Error('Automatización inexistente');
  q.run('UPDATE schedules SET last_run_at = ? WHERE name = ?', nowIso(), name);
  return enqueue(s.task_kind, JSON.parse(s.payload || '{}'), { priority: 70, dedupeKey: `sched:${s.name}`, maxAttempts: 2 });
}

export class Scheduler {
  start() { seedSchedules(); this.timer = setInterval(() => { try { tick(); } catch (e) { console.error('[scheduler]', e); } }, 30_000); tick(); }
  stop() { clearInterval(this.timer); }
}
