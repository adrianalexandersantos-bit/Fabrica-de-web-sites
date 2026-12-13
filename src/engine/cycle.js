// Ciclo continuo: ANALIZAR → DETECTAR → INVESTIGAR → CONSTRUIR → COMPROBAR →
// REVISAR → PUBLICAR → MEDIR → OPTIMIZAR. Todo se ejecuta como tareas de la cola.
import { q, nowIso, parseJson } from '../db/index.js';
import { getSetting } from '../lib/settings.js';
import { logActivity } from '../lib/events.js';
import { enqueue } from '../queue/queue.js';
import { registerHandler } from '../queue/worker.js';
import { aiCall, spend, providerStatus } from '../ai/provider.js';
import { DISCOVERY_SYSTEM, discoveryPrompt, expansionPrompt, EXPANSION_SCHEMA } from '../ai/prompts.js';
import { enabledTypes } from '../pagetypes/registry.js';
import { categoryPerformance, pagePerformance, countryRpm } from './scoring.js';
import { createOpportunity, rescore, siteMarkets } from './opportunities.js';
import { createProductionFromOpportunity, createOptimization } from '../pipeline/production.js';
import { unpublishPage } from '../publish/publisher.js';
import { syncGa4 } from '../integrations/ga4.js';
import { syncGsc, syncIndexStatus } from '../integrations/gsc.js';
import { syncAdsense } from '../integrations/adsense.js';
import { getSecret } from '../lib/crypto.js';
import { addDays, ymd } from '../lib/time.js';

const ACTIVE_STAGES = `('queued','building','testing','reviewing','publishing','optimizing')`;

// ---------- MEDIR: sincronizaciones (se omiten en silencio si no están configuradas) ----------
function googleReady() { try { return !!(getSecret('google.oauth') || getSecret('google.service_account')); } catch { return false; } }
registerHandler('sync.ga4', async (p) => {
  if (!googleReady() || !q.get(`SELECT 1 FROM domains WHERE ga4_property_id != ''`)) return { skipped: 'GA4 no configurado' };
  return syncGa4(p);
});
registerHandler('sync.gsc', async (p) => {
  if (!googleReady() || !q.get(`SELECT 1 FROM domains WHERE gsc_site_url != ''`)) return { skipped: 'Search Console no configurado' };
  return syncGsc(p);
});
registerHandler('sync.index', async (p) => {
  if (!googleReady() || !q.get(`SELECT 1 FROM domains WHERE gsc_site_url != ''`)) return { skipped: 'Search Console no configurado' };
  return syncIndexStatus(p);
});
registerHandler('sync.adsense', async (p) => {
  let ok = false; try { ok = !!getSecret('google.oauth'); } catch { /* */ }
  if (!ok) return { skipped: 'AdSense requiere OAuth' };
  return syncAdsense(p);
});

// ---------- ANALIZAR + DETECTAR por expansión de categorías ----------
export async function analyzeAndExpand() {
  const cats = categoryPerformance();
  const rpm = Object.fromEntries(countryRpm().map(r => [r.country, r.rpm]));
  // Re-puntuar oportunidades abiertas con los datos más recientes.
  for (const o of q.all(`SELECT id FROM opportunities WHERE status IN ('detected','researched')`)) rescore(o.id, { categories: cats, rpmByCountry: rpm });
  // Categorías con señales reales (tráfico o ingresos) => expansión.
  const ranked = cats.filter(c => c.category_id && (c.clicks > 0 || (c.revenue_est || 0) > 0))
    .map(c => ({ ...c, signal: c.clicks + (c.revenue_est || 0) * 100 + (c.growth_pct > 0 ? c.growth_pct : 0) }))
    .sort((a, b) => b.signal - a.signal).slice(0, 3);
  let created = 0;
  if (!providerStatus().ready) return { analyzed: cats.length, created, note: 'IA no configurada: sin expansión' };
  const start = ymd(addDays(new Date(), -27));
  for (const c of ranked) {
    const topPages = q.all(`SELECT title, url FROM pages WHERE category_id = ? AND status='published' LIMIT 10`, c.category_id);
    const queries = q.all(`SELECT g.value, SUM(g.impressions) impressions FROM gsc_daily g WHERE g.dimension='query' AND g.date >= ? AND g.domain_id IN (SELECT DISTINCT domain_id FROM pages WHERE category_id = ?) GROUP BY g.value ORDER BY impressions DESC LIMIT 40`, start, c.category_id);
    const main = q.get(`SELECT country, language FROM pages WHERE category_id = ? GROUP BY country, language ORDER BY COUNT(*) DESC LIMIT 1`, c.category_id);
    const country = main?.country || getSetting('markets.primary_country');
    const language = main?.language || siteMarkets()[0]?.language || 'en';
    const res = await aiCall({ operation: 'expansion', system: DISCOVERY_SYSTEM, prompt: expansionPrompt({ category: c.category, topPages, queries, pageTypes: enabledTypes(), country, language }), schema: EXPANSION_SCHEMA, effort: 'low', maxTokens: 8000 });
    for (const p of res.json.proposals || []) {
      const r = createOpportunity({ ...p, category_id: c.category_id, country, language, origin: 'expansion', is_exploration: false, data_quality: c.data_quality,
        sources: queries.length ? [{ url: `search-console:${c.category}`, title: `Consultas reales de Search Console (${queries.length})`, kind: 'search_console' }] : [] });
      if (r.opportunity) created++;
    }
    logActivity({ action: 'Nueva categoría recomendada', label: `Expansión de ${c.category}`, category: c.category, status: 'info', costUsd: res.cost, data: { created } });
  }
  return { analyzed: cats.length, expanded: ranked.length, created };
}
registerHandler('engine.analyze', () => analyzeAndExpand());

// ---------- DESCUBRIR nichos nuevos (diario) ----------
export async function discover() {
  if (!providerStatus().ready) return { skipped: 'IA no configurada' };
  const run = Number(q.run('INSERT INTO discovery_runs (started_at) VALUES (?)', nowIso()).lastInsertRowid);
  try {
    const categories = q.all('SELECT name FROM categories ORDER BY id').map(c => c.name);
    const sites = siteMarkets();
    if (!sites.length) return { skipped: 'No hay dominios activos' };
    const eco = !!getSetting('ai.economy_mode');
    const res = await aiCall({ operation: 'discovery', system: DISCOVERY_SYSTEM, webSearch: true, expectJson: true, effort: getSetting('ai.effort_research'), maxTokens: 16000,
      maxWebSearches: eco ? Math.min(3, Number(getSetting('ai.max_web_searches')) || 3) : undefined,
      prompt: discoveryPrompt({ existingCategories: categories, pageTypes: enabledTypes(), primaryCountry: getSetting('markets.primary_country'), international: getSetting('markets.allow_international'), sites, max: eco ? 12 : 8 }) });
    const found = new Set(res.sources.map(s => s.url));
    let accepted = 0; const notes = [];
    for (const p of res.json?.proposals || []) {
      // Sólo se aceptan fuentes que aparecieron realmente en la búsqueda web.
      const verified = (p.source_urls || []).filter(u => found.has(u));
      if (!verified.length) { notes.push(`"${p.title}": sin fuentes verificadas`); continue; }
      const r = createOpportunity({ title: p.title, page_type: p.page_type, category: p.category, keyword: p.keyword, country: p.country, language: p.language,
        rationale: `${p.rationale}\nEvidencia: ${(p.evidence || []).join(' | ')}`, risks: p.risks, origin: 'discovery',
        sources: verified.map(u => res.sources.find(s => s.url === u)), data_quality: verified.length >= 3 ? 'medium' : 'low',
        est_cost_usd: { low: 0.3, medium: 0.8, high: 1.5 }[p.est_cost_level] ?? null });
      if (r.opportunity) accepted++; else notes.push(`"${p.title}": ${r.skipped}`);
    }
    q.run(`UPDATE discovery_runs SET status='ok', finished_at=?, proposals=?, accepted=?, cost_usd=?, notes=? WHERE id=?`, nowIso(), (res.json?.proposals || []).length, accepted, res.cost, notes.join('\n'), run);
    return { proposals: (res.json?.proposals || []).length, accepted };
  } catch (e) {
    q.run(`UPDATE discovery_runs SET status='error', finished_at=?, error=? WHERE id=?`, nowIso(), String(e.message).slice(0, 500), run);
    throw e;
  }
}
registerHandler('engine.discover', () => discover());

// ---------- Piloto automático: selecciona y lanza trabajo respetando límites ----------
export function autopilotTick() {
  // Descartar (sin gastar IA) las oportunidades cuyo idioma no tiene ningún dominio activo.
  const langs = [...new Set(siteMarkets().map(d => d.language))];
  if (langs.length) {
    const r = q.run(`UPDATE opportunities SET status='discarded', status_reason=?, updated_at=? WHERE status IN ('detected','researched') AND language NOT IN (${langs.map(() => '?').join(',')})`,
      `Sin dominio activo en su idioma (dominios: ${langs.join(', ')})`, nowIso(), ...langs);
    if (r.changes) logActivity({ action: 'Oportunidades descartadas por idioma', label: `${r.changes} sin dominio en su idioma (${langs.join(', ')})`, status: 'info' });
  }
  // Recuperar (sin IA) temas con veredicto "go" descartados sólo por la nota, si ahora la superan.
  const minScore = Number(getSetting('factory.min_opportunity_score'));
  for (const o of q.all(`SELECT id, research FROM opportunities WHERE status='discarded' AND status_reason LIKE 'Puntuación %'`)) {
    if (parseJson(o.research, {}).verdict !== 'go') continue;
    if (rescore(o.id) >= minScore) {
      q.run(`UPDATE opportunities SET status='researched', status_reason=NULL, updated_at=? WHERE id=?`, nowIso(), o.id);
      logActivity({ action: 'Oportunidad recuperada', label: 'Supera la nota mínima con la nueva puntuación', status: 'info', opportunityId: o.id });
    }
  }
  if (!getSetting('factory.auto_mode')) return { skipped: 'Modo automático desactivado' };
  const ai = providerStatus();
  if (!ai.ready) return { skipped: ai.note };
  const s = spend();
  if (s.dailyRemaining <= 0.01 || s.monthlyRemaining <= 0.01) return { skipped: 'Presupuesto agotado' };
  const today = ymd(new Date()) + 'T00:00:00.000Z';
  const maxPerDay = Number(getSetting('factory.max_pages_per_day'));
  const startedToday = q.get(`SELECT COUNT(*) n FROM productions WHERE kind='new' AND created_at >= ?`, today).n;
  const active = q.get(`SELECT COUNT(*) n FROM productions WHERE stage IN ${ACTIVE_STAGES}`).n;
  const maxConc = Number(getSetting('factory.max_concurrent_productions'));
  const out = { researched: 0, started: 0 };

  // Investigar las mejores oportunidades detectadas (límite: concurrencia).
  const researching = q.get(`SELECT COUNT(*) n FROM opportunities WHERE status='researching'`).n;
  for (const o of q.all(`SELECT id FROM opportunities WHERE status='detected' ORDER BY score DESC LIMIT ?`, Math.max(0, maxConc - researching))) {
    const t = enqueue('opportunity.research', { opportunityId: o.id }, { priority: 60, dedupeKey: `opp:${o.id}:research` });
    if (!t.deduped) out.researched++;
  }
  // Producir: respetar capacidad diaria y concurrencia, y la cuota de exploración.
  let slots = Math.min(maxPerDay - startedToday, maxConc - active);
  const min = Number(getSetting('factory.min_opportunity_score'));
  const share = Number(getSetting('factory.exploration_share'));
  while (slots > 0) {
    const exploredToday = q.get(`SELECT COUNT(*) n FROM productions pr JOIN opportunities o ON o.id = pr.opportunity_id WHERE pr.created_at >= ? AND o.is_exploration = 1`, today).n;
    const totalToday = q.get(`SELECT COUNT(*) n FROM productions WHERE kind='new' AND created_at >= ?`, today).n;
    const wantExplore = share > 0 && (totalToday === 0 ? share >= 0.5 : exploredToday / (totalToday + 1) < share);
    const pick = (explore) => q.get(`SELECT id FROM opportunities WHERE status='researched' AND score >= ? AND is_exploration = ? ORDER BY score DESC LIMIT 1`, min, explore ? 1 : 0);
    const next = (wantExplore ? pick(true) : pick(false)) || pick(!wantExplore);
    if (!next) break;
    createProductionFromOpportunity(next.id);
    out.started++; slots--;
  }
  // Sin temas pendientes: buscar temas nuevos ya, sin esperar a la ronda diaria (como mucho cada 6 h).
  if (!out.started && !out.researched && slots > 0 && !q.get(`SELECT 1 FROM opportunities WHERE status IN ('detected','researching','researched')`)) {
    const last = q.get(`SELECT started_at FROM discovery_runs ORDER BY id DESC LIMIT 1`)?.started_at;
    if (!last || Date.now() - Date.parse(last) > 6 * 3600e3) {
      const t = enqueue('engine.discover', {}, { priority: 70, dedupeKey: 'sched:discover' });
      if (!t.deduped) { out.discovering = true; logActivity({ action: 'Buscando temas nuevos', label: 'No quedan temas pendientes: se adelanta la búsqueda de oportunidades', status: 'info' }); }
    }
  }
  if (!out.started && !out.researched && !out.discovering && slots > 0) {
    const recent = q.get(`SELECT 1 FROM activity WHERE action = 'Sin oportunidades con calidad suficiente' AND ts > ?`, new Date(Date.now() - 6 * 3600e3).toISOString());
    if (!recent) logActivity({ action: 'Sin oportunidades con calidad suficiente', label: `Producción detenida: ninguna oportunidad investigada supera ${min}`, status: 'warn' });
  }
  return out;
}
registerHandler('engine.autopilot', () => autopilotTick());

// ---------- OPTIMIZAR: páginas de bajo valor o con margen de mejora ----------
export function optimizeTick() {
  const minAge = Number(getSetting('optimization.min_age_days'));
  const lowImp = Number(getSetting('optimization.low_value_impressions'));
  const gscReady = !!q.get(`SELECT 1 FROM sync_runs WHERE source='gsc' AND status='ok'`);
  if (!gscReady) return { skipped: 'Sin datos de Search Console: no se evalúa el valor de las páginas' };
  const perf = pagePerformance({ days: 28 });
  const out = { optimized: 0, flagged: 0, unpublished: 0 };
  for (const p of perf) {
    if ((p.age_days ?? 0) < minAge) continue;
    const prevOpt = q.get(`SELECT COUNT(*) n FROM productions WHERE page_id = ? AND kind='optimization' AND stage='published'`, p.id).n;
    const queries = q.all(`SELECT value, SUM(impressions) imp, SUM(clicks) clk FROM gsc_daily WHERE dimension='query' AND domain_id = ? GROUP BY value ORDER BY imp DESC LIMIT 15`, p.domain_id);
    if (p.impressions < lowImp) {
      if (prevOpt >= 1) {
        out.flagged++;
        if (getSetting('optimization.auto_unpublish')) { unpublishPage(p.id, 'Bajo valor persistente tras optimización').catch(() => {}); out.unpublished++; }
        else logActivity({ action: 'Página de bajo valor', page: p.title, status: 'warn', pageId: p.id, label: `${p.impressions} impresiones en 28 días tras optimizar: consolidar o retirar` });
      } else { createOptimization(p.id, `Bajo valor: ${p.impressions} impresiones en 28 días`, queries.map(x => `Consulta real relacionada: ${x.value}`)); out.optimized++; }
    } else if (p.impressions > 500 && p.clicks / p.impressions < 0.01 && prevOpt < 2) {
      createOptimization(p.id, `CTR bajo (${((p.clicks / p.impressions) * 100).toFixed(2)}%) con ${p.impressions} impresiones: mejorar título y descripción`, []);
      out.optimized++;
    }
  }
  return out;
}
registerHandler('engine.optimize', () => optimizeTick());

export function recentDiscoveryRuns(limit = 10) { return q.all('SELECT * FROM discovery_runs ORDER BY id DESC LIMIT ?', limit).map(r => ({ ...r, notes: r.notes })); }
export { parseJson };
