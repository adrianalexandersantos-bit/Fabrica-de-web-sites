import { q, nowIso } from '../db/index.js';
import { logActivity } from '../lib/events.js';

export async function withSyncRun(source, range, fn) {
  const id = Number(q.run('INSERT INTO sync_runs (source, started_at, range_start, range_end) VALUES (?,?,?,?)', source, nowIso(), range?.start ?? null, range?.end ?? null).lastInsertRowid);
  const t0 = Date.now();
  try {
    const rows = await fn();
    q.run(`UPDATE sync_runs SET status='ok', finished_at=?, rows=? WHERE id=?`, nowIso(), rows, id);
    logActivity({ action: `${LABEL[source] || source} sincronizado`, label: `${rows} filas`, status: 'ok', durationMs: Date.now() - t0, data: range });
    return { rows };
  } catch (e) {
    q.run(`UPDATE sync_runs SET status='error', finished_at=?, error=? WHERE id=?`, nowIso(), String(e.message).slice(0, 1000), id);
    logActivity({ action: `Error al sincronizar ${LABEL[source] || source}`, label: String(e.message).slice(0, 200), status: 'error', durationMs: Date.now() - t0 });
    throw e;
  }
}
const LABEL = { ga4: 'Analytics', gsc: 'Search Console', adsense: 'AdSense', gsc_index: 'Estado de indexación' };

export function lastSync(source) {
  return q.get(`SELECT * FROM sync_runs WHERE source = ? ORDER BY id DESC LIMIT 1`, source) || null;
}
export function lastSuccessfulSync(source) {
  return q.get(`SELECT * FROM sync_runs WHERE source = ? AND status='ok' ORDER BY id DESC LIMIT 1`, source) || null;
}
