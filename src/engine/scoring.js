// Puntuación de oportunidades y rendimiento por categoría con datos reales
// (Search Console, Analytics, AdSense, consumo de IA). Las atribuciones que no
// son exactas se marcan como estimadas.
import { q } from '../db/index.js';
import { getSetting } from '../lib/settings.js';
import { addDays, ymd } from '../lib/time.js';
import { getPageType } from '../pagetypes/registry.js';

const clamp01 = (x) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));

/**
 * Rendimiento por página en una ventana: clics GSC, sesiones orgánicas GA4,
 * páginas vistas, ingresos estimados (reparto de AdSense por dominio según páginas vistas).
 */
export function pagePerformance({ days = 28, end = ymd(new Date()) } = {}) {
  const start = ymd(addDays(new Date(end + 'T00:00:00Z'), -(days - 1)));
  const pages = q.all(`SELECT p.id, p.title, p.url, p.path, p.domain_id, p.category_id, p.country, p.page_type, p.published_at, c.name AS category
    FROM pages p LEFT JOIN categories c ON c.id = p.category_id WHERE p.status = 'published'`);
  const gsc = Object.fromEntries(q.all(`SELECT value, domain_id, SUM(clicks) clicks, SUM(impressions) impressions FROM gsc_daily WHERE dimension='page' AND date BETWEEN ? AND ? GROUP BY value, domain_id`, start, end).map(r => [r.value, r]));
  const ga = Object.fromEntries(q.all(`SELECT domain_id || '|' || value k, SUM(sessions) sessions, SUM(pageviews) pageviews FROM ga4_daily WHERE dimension='page' AND date BETWEEN ? AND ? GROUP BY k`, start, end).map(r => [r.k, r]));
  const gaOrg = Object.fromEntries(q.all(`SELECT domain_id || '|' || value k, SUM(sessions) sessions FROM ga4_daily WHERE dimension='organic_page' AND date BETWEEN ? AND ? GROUP BY k`, start, end).map(r => [r.k, r]));
  const domPv = Object.fromEntries(q.all(`SELECT domain_id, SUM(pageviews) pv FROM ga4_daily WHERE dimension='total' AND date BETWEEN ? AND ? GROUP BY domain_id`, start, end).map(r => [r.domain_id, r.pv]));
  const domRev = Object.fromEntries(q.all(`SELECT domain_id, SUM(earnings) e FROM adsense_daily WHERE dimension='domain' AND date BETWEEN ? AND ? AND domain_id IS NOT NULL GROUP BY domain_id`, start, end).map(r => [r.domain_id, r.e]));
  const cost = Object.fromEntries(q.all(`SELECT pr.page_id, SUM(u.cost_usd) c FROM api_usage u JOIN productions pr ON pr.id = u.production_id WHERE pr.page_id IS NOT NULL GROUP BY pr.page_id`).map(r => [r.page_id, r.c]));
  return pages.map(p => {
    const g = gsc[p.url] || {}; const a = ga[`${p.domain_id}|${p.path}`] || {}; const o = gaOrg[`${p.domain_id}|${p.path}`] || {};
    const pv = a.pageviews || 0;
    const revenue = domRev[p.domain_id] != null && domPv[p.domain_id] ? domRev[p.domain_id] * (pv / domPv[p.domain_id]) : null;
    return { ...p, clicks: g.clicks || 0, impressions: g.impressions || 0, sessions: a.sessions || 0, organic_sessions: o.sessions || 0, pageviews: pv,
      revenue_est: revenue, revenue_kind: revenue == null ? 'unavailable' : 'estimated', cost: cost[p.id] || 0,
      age_days: p.published_at ? Math.floor((Date.now() - new Date(p.published_at)) / 86400000) : null };
  });
}

export function categoryPerformance({ days = 28 } = {}) {
  const cur = pagePerformance({ days });
  const prevEnd = ymd(addDays(new Date(), -days));
  const prev = Object.fromEntries(pagePerformance({ days, end: prevEnd }).map(p => [p.id, p]));
  const cats = new Map();
  for (const p of cur) {
    const k = p.category_id ?? 0;
    if (!cats.has(k)) cats.set(k, { category_id: p.category_id, category: p.category || 'Sin categoría', pages: 0, clicks: 0, prev_clicks: 0, impressions: 0, organic_sessions: 0, pageviews: 0, revenue_est: null, cost: 0, oldest_days: 0 });
    const c = cats.get(k);
    c.pages++; c.clicks += p.clicks; c.impressions += p.impressions; c.organic_sessions += p.organic_sessions; c.pageviews += p.pageviews; c.cost += p.cost;
    c.prev_clicks += prev[p.id]?.clicks || 0;
    if (p.revenue_est != null) c.revenue_est = (c.revenue_est || 0) + p.revenue_est;
    c.oldest_days = Math.max(c.oldest_days, p.age_days || 0);
  }
  return [...cats.values()].map(c => ({
    ...c, rpm_est: c.revenue_est != null && c.pageviews ? (c.revenue_est / c.pageviews) * 1000 : null,
    profit_est: c.revenue_est != null ? c.revenue_est - c.cost : null,
    growth_pct: c.prev_clicks ? ((c.clicks - c.prev_clicks) / c.prev_clicks) * 100 : null,
    data_quality: c.impressions > 1000 && c.oldest_days > 28 ? 'high' : c.impressions > 50 ? 'medium' : 'low',
  }));
}

/** RPM por país desde AdSense (real) para priorizar mercados. */
export function countryRpm({ days = 90 } = {}) {
  const start = ymd(addDays(new Date(), -(days - 1)));
  return q.all(`SELECT value AS country, SUM(earnings) earnings, SUM(page_views) page_views,
    CASE WHEN SUM(page_views) > 0 THEN SUM(earnings) * 1000.0 / SUM(page_views) END AS rpm
    FROM adsense_daily WHERE dimension='country' AND date >= ? GROUP BY value ORDER BY earnings DESC`, start);
}

const DQ = { low: 0.3, medium: 0.6, high: 1 };
const MAINT = { low: 0.9, medium: 0.6, high: 0.3 };

/**
 * Puntuación compuesta 0..1. Devuelve componentes con su base (real/estimada/neutral)
 * para que el panel muestre por qué se eligió cada oportunidad.
 */
export function scoreOpportunity(opp, { categories = null, rpmByCountry = null } = {}) {
  const w = getSetting('scoring.weights');
  const research = typeof opp.research === 'string' ? JSON.parse(opp.research || 'null') : opp.research;
  categories ??= categoryPerformance();
  rpmByCountry ??= Object.fromEntries(countryRpm().map(r => [r.country, r.rpm]));
  const cat = categories.find(c => c.category_id === opp.category_id && opp.category_id != null);
  const maxClicks = Math.max(1, ...categories.map(c => c.clicks));
  const maxRev = Math.max(0.01, ...categories.map(c => c.revenue_est || 0));
  const rpms = Object.values(rpmByCountry).filter(Number.isFinite);
  const maxRpm = Math.max(0.01, ...rpms);
  const comp = {};
  const set = (k, v, basis) => { comp[k] = { value: Math.round(clamp01(v) * 1000) / 1000, basis }; };

  if (cat && cat.impressions > 0) set('traffic', Math.sqrt(cat.clicks / maxClicks), 'real: clics Search Console de la categoría');
  else set('traffic', 0.5, 'neutral: categoría sin datos propios');
  if (cat?.growth_pct != null) set('growth', 0.5 + Math.tanh(cat.growth_pct / 100) / 2, 'real: crecimiento de clics 28 días');
  else set('growth', 0.5, 'neutral: sin período comparable');
  if (cat?.revenue_est != null) set('revenue', Math.sqrt(cat.revenue_est / maxRev), 'estimado: AdSense repartido por páginas vistas');
  else set('revenue', 0.5, 'neutral: sin ingresos atribuibles');
  if (rpmByCountry[opp.country] != null) set('rpm', rpmByCountry[opp.country] / maxRpm, `real: RPM AdSense ${opp.country}`);
  else if (research?.est_rpm_usd) set('rpm', Math.min(1, research.est_rpm_usd / Number(getSetting('scoring.rpm_reference_usd') || 8)), 'estimado por investigación');
  else set('rpm', 0.5, 'neutral');
  const budget = Number(getSetting('quality.max_cost_per_page_usd')) || 1;
  set('cost', 1 - (opp.est_cost_usd ?? budget / 2) / budget, opp.est_cost_usd != null ? 'estimado: costo de IA previsto' : 'neutral');
  set('competition', research ? 1 - research.competition : 0.5, research ? 'investigación web' : 'neutral: sin investigar');
  set('seasonality', research ? 1 - research.seasonality : 0.5, research ? 'investigación web' : 'neutral');
  set('utility', research?.utility ?? opp.utility ?? 0.5, research ? 'investigación web' : 'propuesta');
  let maint = 0.6; try { maint = MAINT[getPageType(opp.page_type).costProfile.maintenance] ?? 0.6; } catch { /* tipo desconocido */ }
  if (research?.maintenance != null) maint = (maint + (1 - research.maintenance)) / 2;
  set('maintenance', maint, 'perfil del tipo de página' + (research ? ' + investigación' : ''));
  set('risk', research ? 1 - research.risk : 0.5, research ? 'investigación web' : 'neutral');
  set('data_quality', DQ[opp.data_quality] ?? 0.3, `calidad de datos: ${opp.data_quality}`);

  // Los componentes "neutral" (sin datos todavía) no cuentan: en un sitio nuevo empujarían
  // todas las notas hacia 0,5 y ninguna oportunidad buena llegaría al mínimo.
  let total = 0, wsum = 0;
  for (const [k, v] of Object.entries(comp)) {
    if (v.basis.startsWith('neutral')) continue;
    total += (w[k] ?? 0) * v.value; wsum += w[k] ?? 0;
  }
  const score = wsum ? total / wsum : 0;
  return { score: Math.round(score * 1000) / 1000, components: comp, category: cat || null };
}
