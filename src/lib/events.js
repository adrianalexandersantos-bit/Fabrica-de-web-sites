// Bus de eventos interno + registro de actividad persistente.
// Los clientes del panel reciben estos eventos por Server-Sent Events.
import { EventEmitter } from 'node:events';
import { q } from '../db/index.js';

export const bus = new EventEmitter();
bus.setMaxListeners(200);

export function emit(type, data = {}) {
  bus.emit('event', { type, data, ts: new Date().toISOString() });
}

/**
 * Registra una acción en el registro de actividad (tabla `activity`) y la emite.
 * status: ok | info | warn | error
 */
export function logActivity({ action, label = null, page = null, category = null, country = null, domain = null,
  status = 'info', durationMs = null, costUsd = null, productionId = null, pageId = null, opportunityId = null, data = null }) {
  const r = q.run(`INSERT INTO activity (action,label,page,category,country,domain,status,duration_ms,cost_usd,production_id,page_id,opportunity_id,data)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, action, label, page, category, country, domain, status,
    durationMs, costUsd, productionId, pageId, opportunityId, data ? JSON.stringify(data) : null);
  const row = q.get('SELECT * FROM activity WHERE id = ?', r.lastInsertRowid);
  emit('activity', row);
  return row;
}
