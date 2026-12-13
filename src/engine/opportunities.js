// Oportunidades: alta deduplicada, investigación con búsqueda web y reputación.
import { q, nowIso, parseJson } from '../db/index.js';
import { getSetting } from '../lib/settings.js';
import { logActivity, emit } from '../lib/events.js';
import { dedupeKey, slugify, topicSimilarity } from '../lib/text.js';
import { aiCall } from '../ai/provider.js';
import { RESEARCH_SYSTEM, RESEARCH_SYSTEM_ECONOMY, researchPrompt } from '../ai/prompts.js';
import { enabledTypes } from '../pagetypes/registry.js';
import { scoreOpportunity } from './scoring.js';
import { registerHandler } from '../queue/worker.js';

export function ensureCategory(name) {
  if (!name) return null;
  const slug = slugify(name, 60);
  const row = q.get('SELECT id FROM categories WHERE slug = ?', slug);
  if (row) return row.id;
  return Number(q.run('INSERT INTO categories (slug, name) VALUES (?, ?)', slug, name.trim().slice(0, 80)).lastInsertRowid);
}

/** ¿Hay ya una página u oportunidad equivalente? (evita producir duplicados) */
export function findSimilar(title, pageType) {
  const pages = q.all(`SELECT id, title FROM pages WHERE status='published' AND page_type = ?`, pageType);
  for (const p of pages) if (topicSimilarity(p.title, title) >= 0.75) return { kind: 'page', ...p };
  const opps = q.all(`SELECT id, title FROM opportunities WHERE page_type = ? AND status NOT IN ('rejected','discarded')`, pageType);
  for (const o of opps) if (topicSimilarity(o.title, title) >= 0.8) return { kind: 'opportunity', ...o };
  return null;
}

/** Dominios activos con su idioma y país por defecto (el dominio por defecto primero). */
export function siteMarkets() {
  const def = getSetting('factory.default_domain_id');
  return q.all(`SELECT id, hostname, default_language, default_country FROM domains WHERE status='active' ORDER BY (id = ?) DESC, id`, def ?? -1)
    .map(d => ({ id: d.id, hostname: d.hostname, language: (d.default_language || 'en').toLowerCase().slice(0, 2), country: (d.default_country || 'US').toUpperCase() }));
}

export function domainForLanguage(language) {
  return siteMarkets().find(d => d.language === String(language || '').toLowerCase().slice(0, 2)) || null;
}

/**
 * Crea una oportunidad (o devuelve null si es duplicada).
 * sources: [{url,title,kind}] — se exige al menos una fuente para descubrimiento.
 */
export function createOpportunity(o) {
  const types = enabledTypes();
  const pageType = types.includes(o.page_type) ? o.page_type : null;
  if (!pageType) return { skipped: `Tipo de página no disponible: ${o.page_type}` };
  const sites = siteMarkets();
  const language = (o.language || sites[0]?.language || 'en').toLowerCase().slice(0, 2);
  // Cada oportunidad debe poder publicarse en un dominio del mismo idioma.
  const domain = o.domain_id ? sites.find(d => d.id === o.domain_id) : domainForLanguage(language);
  if (sites.length && !domain) return { skipped: `No hay ningún dominio activo en idioma "${language}"` };
  if (domain && domain.language !== language) return { skipped: `El dominio ${domain.hostname} es en "${domain.language}", no en "${language}"` };
  const country = (o.country || domain?.country || getSetting('markets.primary_country')).toUpperCase().slice(0, 2);
  const key = dedupeKey(o.title, pageType, country, language);
  if (q.get('SELECT 1 FROM opportunities WHERE dedupe_key = ?', key)) return { skipped: 'Duplicada (misma clave)' };
  const similar = findSimilar(o.title, pageType);
  if (similar) return { skipped: `Similar a ${similar.kind} #${similar.id} "${similar.title}"` };
  const categoryId = o.category_id ?? ensureCategory(o.category);
  const isExploration = o.is_exploration ?? (categoryId ? !q.get(`SELECT 1 FROM pages WHERE category_id = ? AND status='published'`, categoryId) : true);
  const r = q.run(`INSERT INTO opportunities (title, page_type, category_id, country, language, domain_id, keyword, rationale, sources, risks, origin, is_exploration, dedupe_key, data_quality, est_cost_usd)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, o.title.slice(0, 200), pageType, categoryId, country, language, domain?.id ?? null, o.keyword ?? null, o.rationale ?? null,
    JSON.stringify(o.sources || []), JSON.stringify(o.risks || []), o.origin || 'manual', isExploration ? 1 : 0, key, o.data_quality || 'low', o.est_cost_usd ?? null);
  const id = Number(r.lastInsertRowid);
  rescore(id);
  const opp = q.get('SELECT * FROM opportunities WHERE id = ?', id);
  logActivity({ action: 'Nueva oportunidad detectada', page: opp.title, category: o.category || null, country, status: 'info', opportunityId: id, data: { origin: opp.origin, score: opp.score } });
  emit('opportunity', { id, status: 'detected' });
  return { opportunity: opp };
}

export function rescore(id, ctx = {}) {
  const opp = q.get('SELECT * FROM opportunities WHERE id = ?', id);
  const { score, components } = scoreOpportunity(opp, ctx);
  q.run('UPDATE opportunities SET score = ?, scores = ?, updated_at = ? WHERE id = ?', score, JSON.stringify(components), nowIso(), id);
  return score;
}

// ---------- Investigación (columna "En investigación") ----------
registerHandler('opportunity.research', async ({ opportunityId }, task) => {
  const opp = q.get('SELECT * FROM opportunities WHERE id = ?', opportunityId);
  if (!opp || !['detected', 'error'].includes(opp.status)) return { skipped: opp?.status };
  if (siteMarkets().length && !domainForLanguage(opp.language)) {
    q.run(`UPDATE opportunities SET status='discarded', status_reason=?, updated_at=? WHERE id=?`, `Sin dominio activo en idioma "${opp.language}"`, nowIso(), opp.id);
    return { skipped: 'idioma sin dominio' };
  }
  q.run(`UPDATE opportunities SET status='researching', attempts=attempts+1, updated_at=? WHERE id=?`, nowIso(), opp.id);
  emit('opportunity', { id: opp.id, status: 'researching' });
  const t0 = Date.now();
  try {
    // Modo económico: sin búsqueda nueva si el descubrimiento ya aportó fuentes verificadas; si no, una sola búsqueda.
    const eco = !!getSetting('ai.economy_mode') && parseJson(opp.sources, []).length > 0;
    const oneSearch = !!getSetting('ai.economy_mode') && !eco;
    const res = await aiCall({ operation: 'research', system: eco ? RESEARCH_SYSTEM_ECONOMY : RESEARCH_SYSTEM, prompt: researchPrompt(opp, enabledTypes()), webSearch: !eco, maxWebSearches: oneSearch ? 1 : undefined, expectJson: true,
      effort: eco ? 'low' : getSetting('ai.effort_research'), opportunityId: opp.id, maxTokens: eco ? 8000 : 16000 });
    const r = res.json || {};
    const sources = mergeSources(parseJson(opp.sources, []), res.sources);
    const dq = sources.length >= 5 ? 'high' : sources.length >= 2 ? 'medium' : 'low';
    const categoryId = opp.category_id ?? ensureCategory(r.category);
    const pt = enabledTypes().includes(r.recommended_page_type) ? r.recommended_page_type : opp.page_type;
    q.run(`UPDATE opportunities SET research=?, sources=?, data_quality=?, category_id=?, page_type=?, keyword=COALESCE(?, keyword), risks=?, est_cost_usd=COALESCE(est_cost_usd, ?), updated_at=? WHERE id=?`,
      JSON.stringify(r), JSON.stringify(sources), dq, categoryId, pt, r.keyword || null, JSON.stringify(r.risks || []), res.cost * 3, nowIso(), opp.id);
    const score = rescore(opp.id);
    const min = Number(getSetting('factory.min_opportunity_score'));
    let status = 'researched', reason = null;
    if (r.verdict !== 'go') { status = 'discarded'; reason = `Investigación: no_go — ${(r.reasons || []).join('; ').slice(0, 250)}`; }
    else if (getSetting('quality.require_sources') && sources.length === 0) { status = 'discarded'; reason = 'Sin fuentes verificables'; }
    else if (score < min) { status = 'discarded'; reason = `Puntuación ${score.toFixed(2)} < mínimo ${min}`; }
    q.run('UPDATE opportunities SET status=?, status_reason=?, updated_at=? WHERE id=?', status, reason, nowIso(), opp.id);
    logActivity({ action: 'Investigación completada', page: opp.title, country: opp.country, status: status === 'researched' ? 'ok' : 'warn', durationMs: Date.now() - t0, costUsd: res.cost, opportunityId: opp.id, label: reason || `Puntuación ${score.toFixed(2)}`, data: { sources: sources.length } });
    emit('opportunity', { id: opp.id, status });
    return { status, score };
  } catch (e) {
    const terminal = task.attempts >= task.max_attempts || e.name === 'NonRetryableError' || e.name === 'NotConfiguredError';
    q.run(`UPDATE opportunities SET status=?, status_reason=?, updated_at=? WHERE id=?`, e.name === 'BudgetExceededError' ? 'detected' : terminal ? 'error' : 'detected', String(e.message).slice(0, 300), nowIso(), opp.id);
    emit('opportunity', { id: opp.id });
    throw e;
  }
});

export function mergeSources(a = [], b = []) {
  const m = new Map();
  for (const s of [...a, ...b]) if (s?.url && /^https?:\/\//.test(s.url)) m.set(s.url, s);
  return [...m.values()].slice(0, 30);
}
