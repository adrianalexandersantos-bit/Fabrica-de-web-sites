// Ciclo de producción de una página: construir → comprobar → revisar →
// aprobación → publicar. El estado del Kanban es exactamente el de esta tabla.
import { domainForLanguage } from '../engine/opportunities.js';
import { q, nowIso, parseJson } from '../db/index.js';
import { enqueue, cancelTasks } from '../queue/queue.js';
import { emit, logActivity } from '../lib/events.js';
import { getSetting } from '../lib/settings.js';
import { slugify } from '../lib/text.js';
import { NonRetryableError } from '../lib/errors.js';
import { getPageType, enabledTypes } from '../pagetypes/registry.js';

export const STEPS_TOTAL = 6; // construir, comprobar, revisar, aprobar, publicar, verificar

export function getProduction(id) { return q.get('SELECT * FROM productions WHERE id = ?', id); }

export function prodLog(productionId, message, { level = 'info', stage = null, data = null } = {}) {
  q.run('INSERT INTO production_logs (production_id, level, stage, message, data) VALUES (?,?,?,?,?)', productionId, level, stage, message, data ? JSON.stringify(data) : null);
  emit('production.log', { productionId, level, stage, message });
}

export function updateProduction(id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  q.run(`UPDATE productions SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map(k => fields[k]), nowIso(), id);
  const p = getProduction(id);
  emit('production', cardSummary(p));
  return p;
}

export function setStage(id, stage, state = 'running', extra = {}) {
  const prev = getProduction(id);
  const fields = { stage, state, ...extra };
  if (prev.stage !== stage) fields.stage_started_at = nowIso();
  if (!prev.started_at && state === 'running') fields.started_at = nowIso();
  const p = updateProduction(id, fields);
  if (prev.stage !== stage) prodLog(id, `Etapa: ${stage}`, { stage });
  return p;
}

export function productionCost(id) {
  return q.get('SELECT COALESCE(SUM(cost_usd),0) c FROM api_usage WHERE production_id = ?', id).c;
}

export function cardSummary(p) {
  if (!p) return null;
  return { id: p.id, stage: p.stage, state: p.state, name: p.name, progress: Math.round((p.steps_done / p.steps_total) * 100), attempts: p.attempts };
}

function uniqueSlug(domainId, base) {
  let slug = slugify(base, 70), i = 2;
  while (q.get(`SELECT 1 FROM pages WHERE domain_id = ? AND slug = ? UNION SELECT 1 FROM productions WHERE domain_id = ? AND slug = ? AND stage NOT IN ('cancelled','rejected','error')`, domainId, slug, domainId, slug)) {
    slug = `${slugify(base, 64)}-${i++}`;
  }
  return slug;
}

export function defaultDomainId() {
  const id = getSetting('factory.default_domain_id');
  if (id && q.get(`SELECT 1 FROM domains WHERE id = ? AND status='active'`, id)) return id;
  return q.get(`SELECT id FROM domains WHERE status='active' ORDER BY id LIMIT 1`)?.id ?? null;
}

/** Crea una producción a partir de una oportunidad investigada y la pone en cola. */
export function createProductionFromOpportunity(oppId, { priority = null } = {}) {
  const opp = q.get('SELECT * FROM opportunities WHERE id = ?', oppId);
  if (!opp) throw new Error('Oportunidad inexistente');
  if (['converted', 'queued'].includes(opp.status)) throw new Error('La oportunidad ya está en producción');
  const domainId = opp.domain_id || domainForLanguage(opp.language)?.id || null;
  if (!domainId) throw new NonRetryableError(defaultDomainId() ? `No hay ningún dominio activo en idioma "${opp.language}"` : 'No hay dominios activos configurados');
  const research = parseJson(opp.research, {});
  let pageType = research.recommended_page_type && enabledTypes().includes(research.recommended_page_type) ? research.recommended_page_type : opp.page_type;
  if (!enabledTypes().includes(pageType)) throw new NonRetryableError(`El tipo de página ${pageType} está desactivado`);
  const name = research.title || opp.title;
  const r = q.run(`INSERT INTO productions (opportunity_id, name, slug, page_type, category_id, country, language, domain_id, stage, state, priority, steps_total)
    VALUES (?,?,?,?,?,?,?,?, 'queued', 'waiting', ?, ?)`, opp.id, name, uniqueSlug(domainId, research.slug || name), pageType, opp.category_id,
    opp.country, opp.language, domainId, priority ?? Math.round(opp.score * 100), STEPS_TOTAL);
  const id = Number(r.lastInsertRowid);
  q.run(`UPDATE opportunities SET status='queued', updated_at=? WHERE id=?`, nowIso(), opp.id);
  prodLog(id, `Producción creada desde la oportunidad #${opp.id} (puntuación ${opp.score.toFixed(2)})`, { stage: 'queued' });
  enqueue('production.build', { productionId: id }, { priority: priority ?? Math.round(opp.score * 100), dedupeKey: `prod:${id}:build`, maxAttempts: 3 });
  emit('production', cardSummary(getProduction(id)));
  return getProduction(id);
}

/** Producción de optimización para una página publicada existente. */
export function createOptimization(pageId, reason, feedback = []) {
  const page = q.get('SELECT * FROM pages WHERE id = ?', pageId);
  if (!page) throw new Error('Página inexistente');
  const active = q.get(`SELECT id FROM productions WHERE page_id = ? AND stage NOT IN ('published','error','cancelled','rejected')`, pageId);
  if (active) return getProduction(active.id);
  const v = q.get('SELECT spec FROM page_versions WHERE page_id = ? AND version = ?', pageId, page.current_version);
  const r = q.run(`INSERT INTO productions (page_id, kind, name, slug, page_type, category_id, country, language, domain_id, stage, state, priority, spec, feedback, steps_total)
    VALUES (?, 'optimization', ?, ?, ?, ?, ?, ?, ?, 'optimizing', 'waiting', 40, ?, ?, ?)`, pageId, page.title, page.slug, page.page_type, page.category_id,
    page.country, page.language, page.domain_id, v?.spec || null, JSON.stringify([reason, ...feedback]), STEPS_TOTAL);
  const id = Number(r.lastInsertRowid);
  prodLog(id, `Optimización iniciada: ${reason}`, { stage: 'optimizing' });
  enqueue('production.build', { productionId: id }, { priority: 40, dedupeKey: `prod:${id}:build` });
  return getProduction(id);
}

/** Marca error terminal conservando la etapa donde falló (para reintentar). */
export function failProduction(id, stage, error) {
  const p = updateProduction(id, { stage: 'error', state: 'failed', failed_stage: stage, error: String(error?.message || error).slice(0, 2000) });
  prodLog(id, `Error en ${stage}: ${p.error}`, { level: 'error', stage });
  const d = q.get('SELECT hostname FROM domains WHERE id=?', p.domain_id);
  logActivity({ action: 'Error encontrado', page: p.name, country: p.country, domain: d?.hostname, status: 'error', productionId: id, costUsd: productionCost(id), data: { stage, error: p.error } });
  if (p.opportunity_id) q.run(`UPDATE opportunities SET status='error', status_reason=?, updated_at=? WHERE id=?`, p.error.slice(0, 300), nowIso(), p.opportunity_id);
  return p;
}

const STAGE_TASK = { building: 'production.build', queued: 'production.build', optimizing: 'production.build', testing: 'production.test', reviewing: 'production.review', publishing: 'production.publish' };

// ---------- Controles del panel ----------
export function pauseProduction(id) {
  const p = getProduction(id);
  if (['published', 'cancelled', 'rejected'].includes(p.stage)) throw new Error('No se puede pausar en esta etapa');
  cancelTasks(`json_extract(payload,'$.productionId') = ?`, id);
  prodLog(id, 'Pausada manualmente', { level: 'warn' });
  return updateProduction(id, { state: 'paused' });
}

export function resumeProduction(id) {
  const p = getProduction(id);
  if (p.state !== 'paused') throw new Error('La producción no está pausada');
  if (p.stage === 'awaiting_approval') return updateProduction(id, { state: 'waiting' });
  enqueue(STAGE_TASK[p.stage] || 'production.build', { productionId: id }, { priority: p.priority, dedupeKey: `prod:${id}:${p.stage}` });
  prodLog(id, 'Reanudada');
  return updateProduction(id, { state: 'waiting' });
}

export function cancelProduction(id) {
  const p = getProduction(id);
  if (p.stage === 'published') throw new Error('Ya publicada: use despublicar');
  cancelTasks(`json_extract(payload,'$.productionId') = ?`, id);
  if (p.opportunity_id) q.run(`UPDATE opportunities SET status='discarded', status_reason='Producción cancelada', updated_at=? WHERE id=?`, nowIso(), p.opportunity_id);
  prodLog(id, 'Cancelada manualmente', { level: 'warn' });
  return updateProduction(id, { stage: 'cancelled', state: 'done', finished_at: nowIso() });
}

export function retryProduction(id) {
  const p = getProduction(id);
  if (p.stage !== 'error') throw new Error('Sólo se pueden reintentar producciones con error');
  const stage = p.failed_stage || 'building';
  const taskKind = STAGE_TASK[stage] || 'production.build';
  const resumeStage = taskKind === 'production.build' ? 'queued' : stage;
  updateProduction(id, { stage: resumeStage, state: 'waiting', error: null, attempts: taskKind === 'production.build' ? 0 : p.attempts });
  enqueue(taskKind, { productionId: id }, { priority: p.priority, dedupeKey: `prod:${id}:${resumeStage}` });
  prodLog(id, `Reintento manual desde ${stage}`);
  return getProduction(id);
}

export function approveProduction(id, user = 'admin') {
  const p = getProduction(id);
  if (p.stage !== 'awaiting_approval') throw new Error('La producción no está pendiente de aprobación');
  prodLog(id, `Aprobada por ${user}`, { stage: 'awaiting_approval' });
  updateProduction(id, { steps_done: Math.max(p.steps_done, 4), state: 'waiting' });
  enqueue('production.publish', { productionId: id }, { priority: p.priority + 10, dedupeKey: `prod:${id}:publish`, maxAttempts: 4 });
  return setStage(id, 'publishing', 'waiting');
}

export function rejectProduction(id, reason = 'Rechazada manualmente') {
  const p = getProduction(id);
  if (['published', 'cancelled'].includes(p.stage)) throw new Error('No se puede rechazar en esta etapa');
  cancelTasks(`json_extract(payload,'$.productionId') = ?`, id);
  if (p.opportunity_id) q.run(`UPDATE opportunities SET status='rejected', status_reason=?, updated_at=? WHERE id=?`, reason, nowIso(), p.opportunity_id);
  prodLog(id, reason, { level: 'warn' });
  return updateProduction(id, { stage: 'rejected', state: 'done', error: reason, finished_at: nowIso() });
}

export function pageTypeFor(p) { return getPageType(p.page_type); }
