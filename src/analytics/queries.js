// Consultas del panel. Cada cifra incluye procedencia (kind/source/updated_at).
import { q, parseJson } from '../db/index.js';
import { metric, growth, round } from '../lib/metrics.js';
import { eachDay, previousRange, resolveRange, addDays, ymd } from '../lib/time.js';
import { lastSuccessfulSync, lastSync } from '../integrations/sync-util.js';
import { toAlpha2, countryName, numericId } from './countries.js';
import { spend, providerStatus } from '../ai/provider.js';
import { getSetting } from '../lib/settings.js';

const domClause = (domainId, col = 'domain_id') => (domainId ? [` AND ${col} = ?`, [domainId]] : ['', []]);

export function firstDataDate() {
  return q.get(`SELECT MIN(d) d FROM (SELECT MIN(substr(published_at,1,10)) d FROM pages UNION ALL SELECT MIN(date) FROM ga4_daily UNION ALL SELECT MIN(date) FROM gsc_daily)`).d || ymd(new Date());
}

export function rangeFromQuery(query) {
  return resolveRange(query.range || '30d', { from: query.from, to: query.to, originStart: firstDataDate() });
}

function syncInfo(source) {
  const ok = lastSuccessfulSync(source), last = lastSync(source);
  return { last_success: ok?.finished_at || null, last_status: last?.status || null, last_error: last?.status === 'error' ? last.error : null };
}

const LAG = { ga4: 'Datos del día en curso provisionales (24–48 h)', gsc: 'Retraso habitual de 2–3 días', adsense: 'Ingresos del día estimados por Google; ajustes a fin de mes' };

function sumGa(dimension, r, domainId) {
  const [dc, dp] = domClause(domainId);
  return q.get(`SELECT COUNT(*) n, SUM(users) users, SUM(sessions) sessions, SUM(pageviews) pageviews, SUM(engagement_seconds) eng, SUM(new_users) new_users,
    MAX(data_kind) kind FROM ga4_daily WHERE dimension = ? AND date BETWEEN ? AND ?${dc}`, dimension, r.start, r.end, ...dp);
}
function sumGsc(r, domainId) {
  const [dc, dp] = domClause(domainId);
  return q.get(`SELECT COUNT(*) n, SUM(clicks) clicks, SUM(impressions) impressions, MAX(date) last_date FROM gsc_daily WHERE dimension='total' AND date BETWEEN ? AND ?${dc}`, r.start, r.end, ...dp);
}

function gaMetric(val, source, rows, sync) {
  if (!sync.last_success) return metric(null, { kind: 'pending', source, note: 'Integración no sincronizada todavía' });
  return metric(rows ? val || 0 : 0, { kind: 'real', source, updatedAt: sync.last_success });
}

export function visitsOverview(range, domainId = null) {
  const prev = previousRange(range);
  const ga = syncInfo('ga4'), gsc = syncInfo('gsc');
  const cur = sumGa('total', range, domainId), old = sumGa('total', prev, domainId);
  const org = sumGa('organic_total', range, domainId), orgOld = sumGa('organic_total', prev, domainId);
  const sc = sumGsc(range, domainId), scOld = sumGsc(prev, domainId);
  const [dc, dp] = domClause(domainId);
  const pages = q.get(`SELECT COUNT(*) n FROM pages WHERE status='published'${dc}`, ...dp).n;
  const pagesPrev = q.get(`SELECT COUNT(*) n FROM pages WHERE published_at IS NOT NULL AND substr(published_at,1,10) <= ? AND (unpublished_at IS NULL OR substr(unpublished_at,1,10) > ?)${dc}`, prev.end, prev.end, ...dp).n;
  const g = (a, b, s) => (s.last_success ? growth(a || 0, b || 0) : { pct: null, note: 'Sin datos' });
  return {
    range, previous: prev,
    kpis: {
      pages: { ...metric(pages, { source: 'Base de datos de WebFactory', updatedAt: new Date().toISOString() }), growth: growth(pages, pagesPrev) },
      users: { ...gaMetric(cur.users, 'Google Analytics 4', cur.n, ga), growth: g(cur.users, old.users, ga), note: 'Suma de usuarios diarios (no únicos en el período)' },
      sessions: { ...gaMetric(cur.sessions, 'Google Analytics 4', cur.n, ga), growth: g(cur.sessions, old.sessions, ga) },
      pageviews: { ...gaMetric(cur.pageviews, 'Google Analytics 4', cur.n, ga), growth: g(cur.pageviews, old.pageviews, ga) },
      organic_clicks: { ...gaMetric(sc.clicks, 'Google Search Console (clics)', sc.n, gsc), growth: g(sc.clicks, scOld.clicks, gsc), note: LAG.gsc, last_data_date: sc.last_date },
      organic_sessions: { ...gaMetric(org.sessions, 'Google Analytics 4 (sesiones orgánicas)', org.n, ga), growth: g(org.sessions, orgOld.sessions, ga) },
      impressions: { ...gaMetric(sc.impressions, 'Google Search Console', sc.n, gsc), growth: g(sc.impressions, scOld.impressions, gsc) },
      avg_engagement_s: { ...gaMetric(cur.sessions ? round(cur.eng / cur.sessions, 1) : null, 'Google Analytics 4', cur.n, ga), unit: 's/sesión' },
    },
    sync: { ga4: { ...ga, lag: LAG.ga4 }, gsc: { ...gsc, lag: LAG.gsc }, adsense: { ...syncInfo('adsense'), lag: LAG.adsense } },
  };
}

/** Gráfico 1: crecimiento de la fábrica (páginas acumuladas al final de cada día). */
export function factoryGrowth(range, domainId = null) {
  const [dc, dp] = domClause(domainId);
  const pages = q.all(`SELECT substr(published_at,1,10) pub, substr(unpublished_at,1,10) unpub, indexed FROM pages WHERE published_at IS NOT NULL${dc}`, ...dp);
  let prevCum = null;
  const days = eachDay(range.start, range.end).map(d => {
    const cumulative = pages.filter(p => p.pub <= d && (!p.unpub || p.unpub > d)).length;
    const row = {
      date: d, cumulative, new: pages.filter(p => p.pub === d).length, unpublished: pages.filter(p => p.unpub === d).length,
      indexed: pages.filter(p => p.pub <= d && (!p.unpub || p.unpub > d) && p.indexed === 1).length,
      growth_pct: prevCum ? round(((cumulative - prevCum) / prevCum) * 100, 1) : null,
    };
    prevCum = cumulative;
    return row;
  });
  return { days, notes: { indexed: 'Estimado: estado de indexación actual (URL Inspection) aplicado a la fecha de publicación', growth_pct: 'Sin porcentaje cuando el día anterior tenía 0 páginas' }, source: 'WebFactory + Search Console URL Inspection' };
}

/** Gráfico 2: tráfico orgánico diario (clics GSC ≠ sesiones GA4). */
export function organicTraffic(range, domainId = null) {
  const [dc, dp] = domClause(domainId);
  const by = (sql, ...p) => Object.fromEntries(q.all(sql, ...p).map(r => [r.date, r]));
  const gsc = by(`SELECT date, SUM(clicks) clicks, SUM(impressions) impressions FROM gsc_daily WHERE dimension='total' AND date BETWEEN ? AND ?${dc} GROUP BY date`, range.start, range.end, ...dp);
  const org = by(`SELECT date, SUM(sessions) sessions FROM ga4_daily WHERE dimension='organic_total' AND date BETWEEN ? AND ?${dc} GROUP BY date`, range.start, range.end, ...dp);
  const tot = by(`SELECT date, SUM(users) users, SUM(pageviews) pageviews, SUM(sessions) sessions FROM ga4_daily WHERE dimension='total' AND date BETWEEN ? AND ?${dc} GROUP BY date`, range.start, range.end, ...dp);
  const gscLast = q.get(`SELECT MAX(date) d FROM gsc_daily WHERE dimension='total'`).d;
  return {
    days: eachDay(range.start, range.end).map(d => ({
      date: d,
      gsc_clicks: gsc[d]?.clicks ?? (gscLast && d > gscLast ? null : 0), gsc_impressions: gsc[d]?.impressions ?? null,
      organic_sessions: org[d]?.sessions ?? 0, users: tot[d]?.users ?? 0, pageviews: tot[d]?.pageviews ?? 0,
      gsc_pending: !!(gscLast && d > gscLast) || !gscLast,
    })),
    gsc_last_date: gscLast, sync: { ga4: syncInfo('ga4'), gsc: syncInfo('gsc') },
    notes: { gsc_clicks: 'Clics en resultados de Google (Search Console)', organic_sessions: 'Sesiones con canal "Organic Search" (Analytics)' },
  };
}

function gaBreakdown(dimension, range, domainId, limit = 50) {
  const [dc, dp] = domClause(domainId);
  return q.all(`SELECT value, SUM(users) users, SUM(sessions) sessions, SUM(pageviews) pageviews, SUM(engagement_seconds) engagement_seconds FROM ga4_daily
    WHERE dimension = ? AND date BETWEEN ? AND ?${dc} GROUP BY value ORDER BY sessions DESC LIMIT ?`, dimension, range.start, range.end, ...dp, limit);
}

export function trafficBreakdowns(range, domainId = null) {
  const [dc, dp] = domClause(domainId);
  const gscCountry = q.all(`SELECT value, SUM(clicks) clicks, SUM(impressions) impressions FROM gsc_daily WHERE dimension='country' AND date BETWEEN ? AND ?${dc} GROUP BY value`, range.start, range.end, ...dp);
  const adsCountry = q.all(`SELECT value, SUM(earnings) earnings, SUM(page_views) page_views FROM adsense_daily WHERE dimension='country' AND date BETWEEN ? AND ? GROUP BY value`, range.start, range.end);
  const countries = new Map();
  const get = (a2) => { if (!countries.has(a2)) countries.set(a2, { country: a2, name: countryName(a2), numeric: numericId(a2), users: 0, sessions: 0, pageviews: 0, organic_sessions: 0, clicks: 0, impressions: 0, earnings: null, rpm: null }); return countries.get(a2); };
  for (const r of gaBreakdown('country', range, domainId, 300)) { const a = toAlpha2(r.value); if (a) Object.assign(get(a), { users: r.users, sessions: r.sessions, pageviews: r.pageviews }); }
  for (const r of gaBreakdown('organic_country', range, domainId, 300)) { const a = toAlpha2(r.value); if (a) get(a).organic_sessions = r.sessions; }
  for (const r of gscCountry) { const a = toAlpha2(r.value); if (a) Object.assign(get(a), { clicks: r.clicks, impressions: r.impressions }); }
  for (const r of adsCountry) { const a = toAlpha2(r.value); if (a) { const c = get(a); c.earnings = r.earnings; c.rpm = r.page_views ? round(r.earnings * 1000 / r.page_views) : null; } }
  const pagesGa = gaBreakdown('page', range, domainId, 200);
  const pageRows = q.all(`SELECT p.id, p.title, p.path, p.url, p.domain_id, p.page_type, c.name category, d.hostname FROM pages p LEFT JOIN categories c ON c.id=p.category_id JOIN domains d ON d.id=p.domain_id WHERE 1=1${domainId ? ' AND p.domain_id = ?' : ''}`, ...dp);
  const gscPage = Object.fromEntries(q.all(`SELECT value, SUM(clicks) clicks, SUM(impressions) impressions, AVG(position) position FROM gsc_daily WHERE dimension='page' AND date BETWEEN ? AND ?${dc} GROUP BY value`, range.start, range.end, ...dp).map(r => [r.value, r]));
  const gaPage = Object.fromEntries(q.all(`SELECT domain_id || '|' || value k, SUM(users) users, SUM(sessions) sessions, SUM(pageviews) pageviews FROM ga4_daily WHERE dimension='page' AND date BETWEEN ? AND ?${dc} GROUP BY k`, range.start, range.end, ...dp).map(r => [r.k, r]));
  const pages = pageRows.map(p => ({ ...p, ...(gaPage[`${p.domain_id}|${p.path}`] || { users: 0, sessions: 0, pageviews: 0 }), clicks: gscPage[p.url]?.clicks || 0, impressions: gscPage[p.url]?.impressions || 0, position: gscPage[p.url]?.position ? round(gscPage[p.url].position, 1) : null }))
    .sort((a, b) => b.pageviews - a.pageviews || b.clicks - a.clicks).slice(0, 100);
  const agg = (key) => { const m = new Map(); for (const p of pages) { const k = p[key] || 'Sin categoría'; const x = m.get(k) || { value: k, pages: 0, pageviews: 0, clicks: 0, sessions: 0 }; x.pages++; x.pageviews += p.pageviews; x.clicks += p.clicks; x.sessions += p.sessions; m.set(k, x); } return [...m.values()].sort((a, b) => b.pageviews - a.pageviews); };
  const [dcd] = domClause(domainId);
  const daily = q.all(`SELECT date, value, SUM(users) users FROM ga4_daily WHERE dimension='user_type' AND date BETWEEN ? AND ?${dcd} GROUP BY date, value ORDER BY date`, range.start, range.end, ...dp);
  return {
    countries: [...countries.values()].sort((a, b) => b.sessions - a.sessions || b.clicks - a.clicks),
    cities: gaBreakdown('city', range, domainId, 30), pages, categories: agg('category'), domains: agg('hostname'),
    devices: gaBreakdown('device', range, domainId), browsers: gaBreakdown('browser', range, domainId, 15), languages: gaBreakdown('language', range, domainId, 20),
    sources: gaBreakdown('channel', range, domainId), hours: gaBreakdown('hour', range, domainId, 24).sort((a, b) => +a.value - +b.value),
    weekdays: gaBreakdown('weekday', range, domainId, 7).sort((a, b) => +a.value - +b.value),
    user_types: gaBreakdown('user_type', range, domainId), user_type_daily: daily,
    sync: { ga4: syncInfo('ga4'), gsc: syncInfo('gsc'), adsense: syncInfo('adsense') },
  };
}

export function countryDetail(a2, range) {
  a2 = String(a2).toUpperCase();
  const daily = q.all(`SELECT date, SUM(sessions) sessions, SUM(users) users, SUM(pageviews) pageviews FROM ga4_daily WHERE dimension='country' AND value = ? AND date BETWEEN ? AND ? GROUP BY date ORDER BY date`, a2, range.start, range.end);
  const pc = q.all(`SELECT domain_id, value, SUM(pageviews) pageviews, SUM(sessions) sessions FROM ga4_daily WHERE dimension='page_country' AND value LIKE ? AND date BETWEEN ? AND ? GROUP BY domain_id, value ORDER BY pageviews DESC LIMIT 50`, `${a2} / %`, range.start, range.end);
  const pages = pc.map(r => { const path = r.value.slice(a2.length + 3); const p = q.get(`SELECT p.title, p.url, c.name category FROM pages p LEFT JOIN categories c ON c.id=p.category_id WHERE p.domain_id=? AND p.path=?`, r.domain_id, path); return { path, title: p?.title || path, url: p?.url, category: p?.category || null, pageviews: r.pageviews, sessions: r.sessions }; });
  const cats = {}; for (const p of pages) { const k = p.category || 'Sin categoría'; cats[k] = (cats[k] || 0) + p.pageviews; }
  const ads = q.get(`SELECT SUM(earnings) earnings, SUM(page_views) pv, SUM(impressions) impressions, SUM(clicks) clicks, COUNT(*) n FROM adsense_daily WHERE dimension='country' AND value = ? AND date BETWEEN ? AND ?`, a2, range.start, range.end);
  const opps = q.all(`SELECT id, title, page_type, score, status FROM opportunities WHERE country = ? AND status IN ('detected','researching','researched','queued') ORDER BY score DESC LIMIT 20`, a2);
  return {
    country: a2, name: countryName(a2), daily, pages, categories: Object.entries(cats).map(([value, pageviews]) => ({ value, pageviews })).sort((a, b) => b.pageviews - a.pageviews),
    revenue: ads.n ? metric(round(ads.earnings, 2), { kind: 'real', source: 'AdSense (país)', updatedAt: lastSuccessfulSync('adsense')?.finished_at }) : metric(null, { kind: lastSuccessfulSync('adsense') ? 'real' : 'pending', source: 'AdSense' }),
    rpm: ads.n && ads.pv ? metric(round(ads.earnings * 1000 / ads.pv, 2), { kind: 'real', source: 'AdSense (país)' }) : metric(null, { kind: 'unavailable', source: 'AdSense' }),
    opportunities: opps,
  };
}

// ---------- Fábrica ----------
const ACTIVE = ['queued', 'building', 'testing', 'reviewing', 'publishing', 'optimizing'];

export function factoryStats() {
  const now = new Date();
  const day = (offset) => ymd(addDays(now, offset));
  const pub = (from, to = null) => q.get(`SELECT COUNT(*) n FROM pages WHERE published_at IS NOT NULL AND substr(published_at,1,10) >= ?${to ? ' AND substr(published_at,1,10) <= ?' : ''}`, ...(to ? [from, to] : [from])).n;
  const monday = (() => { const d = new Date(now); const wd = (d.getUTCDay() + 6) % 7; return ymd(addDays(d, -wd)); })();
  const recHour = q.get(`SELECT substr(published_at,1,13) h, COUNT(*) n FROM pages WHERE published_at IS NOT NULL GROUP BY h ORDER BY n DESC, h DESC LIMIT 1`);
  const recDay = q.get(`SELECT substr(published_at,1,10) d, COUNT(*) n FROM pages WHERE published_at IS NOT NULL GROUP BY d ORDER BY n DESC, d DESC LIMIT 1`);
  const stage = Object.fromEntries(q.all(`SELECT stage, COUNT(*) n FROM productions GROUP BY stage`).map(r => [r.stage, r.n]));
  const avgTime = q.get(`SELECT AVG((julianday(finished_at) - julianday(started_at)) * 86400) s, COUNT(*) n FROM productions WHERE stage='published' AND started_at IS NOT NULL AND finished_at IS NOT NULL`);
  const avgCost = q.get(`SELECT AVG(c) c, COUNT(*) n FROM (SELECT p.id, COALESCE(SUM(u.cost_usd),0) c FROM productions p LEFT JOIN api_usage u ON u.production_id = p.id WHERE p.stage='published' GROUP BY p.id)`);
  const usageToday = q.get(`SELECT COUNT(*) calls, COALESCE(SUM(input_tokens+output_tokens),0) tokens, COALESCE(SUM(cost_usd),0) cost, SUM(1-ok) errors FROM api_usage WHERE ts >= ?`, day(0) + 'T00:00:00.000Z');
  const usageMonth = q.get(`SELECT COUNT(*) calls, COALESCE(SUM(input_tokens+output_tokens),0) tokens, COALESCE(SUM(cost_usd),0) cost FROM api_usage WHERE ts >= ?`, ymd(now).slice(0, 7) + '-01T00:00:00.000Z');
  const s = spend();
  const ai = providerStatus();
  const auto = getSetting('factory.auto_mode');
  const hasDomain = !!q.get(`SELECT 1 FROM domains WHERE status='active'`);
  const deadTasks = q.get(`SELECT COUNT(*) n FROM tasks WHERE status='dead' AND updated_at >= ?`, addDays(now, -1).toISOString()).n;
  const inProd = ACTIVE.reduce((a, k) => a + (stage[k] || 0), 0);
  let status = { code: 'idle', label: 'En espera', detail: 'Sin trabajo activo' };
  if (!ai.ready) status = { code: 'not_configured', label: 'IA no configurada', detail: ai.note };
  else if (!hasDomain) status = { code: 'not_configured', label: 'Sin dominios', detail: 'Configure al menos un dominio y su destino de publicación' };
  else if (s.dailyRemaining <= 0.01 || s.monthlyRemaining <= 0.01) status = { code: 'budget', label: 'Presupuesto agotado', detail: `Hoy ${s.day.toFixed(2)}/${s.dailyBudget} USD · Mes ${s.month.toFixed(2)}/${s.monthlyBudget} USD` };
  else if (inProd > 0) status = { code: 'running', label: 'Produciendo', detail: `${inProd} páginas en producción` };
  else if (auto) status = { code: 'auto', label: 'Automático', detail: 'Buscando oportunidades con calidad suficiente' };
  else status = { code: 'manual', label: 'Manual', detail: 'Modo automático desactivado' };
  const src = { source: 'WebFactory (backend)', updatedAt: now.toISOString() };
  return {
    published_today: metric(pub(day(0)), src), published_yesterday: metric(pub(day(-1), day(-1)), src),
    published_week: metric(pub(monday), src), published_month: metric(pub(ymd(now).slice(0, 7) + '-01'), src),
    total_public: metric(q.get(`SELECT COUNT(*) n FROM pages WHERE status='published'`).n, src),
    record_hour: metric(recHour?.n ?? 0, { ...src, note: recHour ? `${recHour.h.replace('T', ' ')}:00 UTC` : 'Sin publicaciones' }),
    record_day: metric(recDay?.n ?? 0, { ...src, note: recDay?.d || 'Sin publicaciones' }),
    in_production: metric(inProd, src),
    pending: metric((stage.awaiting_approval || 0) + (stage.queued || 0), { ...src, note: `${stage.awaiting_approval || 0} pendientes de aprobación` }),
    errors: metric(stage.error || 0, { ...src, note: deadTasks ? `${deadTasks} tareas fallidas en 24 h` : null }),
    avg_production_s: metric(avgTime.n ? round(avgTime.s, 0) : null, { ...src, note: avgTime.n ? `${avgTime.n} páginas` : 'Sin publicaciones todavía' }),
    avg_cost_usd: metric(avgCost.n ? round(avgCost.c, 4) : null, { ...src, kind: 'estimated', note: 'Tokens × tarifa' }),
    api_today: { ...metric(round(usageToday.cost, 4), { ...src, kind: 'estimated' }), calls: usageToday.calls, tokens: usageToday.tokens, errors: usageToday.errors || 0 },
    api_month: { ...metric(round(usageMonth.cost, 4), { ...src, kind: 'estimated' }), calls: usageMonth.calls, tokens: usageMonth.tokens },
    budget_remaining: { ...metric(round(s.dailyRemaining, 2), { ...src, kind: 'estimated' }), daily_budget: s.dailyBudget, monthly_remaining: round(s.monthlyRemaining, 2), monthly_budget: s.monthlyBudget },
    status, auto_mode: auto, approval_mode: getSetting('factory.approval_mode'), stages: stage,
  };
}

export const KANBAN_COLUMNS = [
  ['detected', 'Oportunidades detectadas'], ['researching', 'En investigación'], ['queued', 'En cola'], ['building', 'Construyendo'],
  ['testing', 'Comprobando'], ['reviewing', 'Revisando'], ['awaiting_approval', 'Pendiente de aprobación'], ['publishing', 'Publicando'],
  ['published', 'Publicadas'], ['optimizing', 'En optimización'], ['error', 'Errores'],
];

export function kanban({ publishedDays = 7, limit = 40 } = {}) {
  const cols = Object.fromEntries(KANBAN_COLUMNS.map(([id, label]) => [id, { id, label, cards: [], total: 0 }]));
  const now = Date.now();
  const opps = q.all(`SELECT o.*, c.name category, d.hostname FROM opportunities o LEFT JOIN categories c ON c.id=o.category_id LEFT JOIN domains d ON d.id=o.domain_id WHERE o.status IN ('detected','researching') ORDER BY o.score DESC`);
  for (const o of opps) {
    const col = cols[o.status];
    col.total++;
    if (col.cards.length >= limit) continue;
    const cost = q.get('SELECT COALESCE(SUM(cost_usd),0) c, MAX(model) m FROM api_usage WHERE opportunity_id = ? AND production_id IS NULL', o.id);
    col.cards.push({ kind: 'opportunity', id: o.id, name: o.title, page_type: o.page_type, category: o.category, country: o.country, language: o.language, domain: o.hostname,
      status: o.status, started_at: o.status === 'researching' ? o.updated_at : o.created_at, elapsed_s: Math.round((now - new Date(o.status === 'researching' ? o.updated_at : o.created_at)) / 1000),
      progress: o.status === 'researching' ? null : 0, cost_usd: round(cost.c, 4), ai_model: cost.m, priority: Math.round(o.score * 100), score: o.score, attempts: o.attempts, origin: o.origin, is_exploration: !!o.is_exploration, test_summary: null });
  }
  const cutoff = new Date(now - publishedDays * 86400000).toISOString();
  const prods = q.all(`SELECT p.*, c.name category, d.hostname, (SELECT COALESCE(SUM(cost_usd),0) FROM api_usage u WHERE u.production_id = p.id) cost
    FROM productions p LEFT JOIN categories c ON c.id=p.category_id LEFT JOIN domains d ON d.id=p.domain_id
    WHERE p.stage IN ('queued','building','testing','reviewing','awaiting_approval','publishing','optimizing','error') OR (p.stage='published' AND p.finished_at >= ?)
    ORDER BY p.priority DESC, p.id DESC`, cutoff);
  for (const p of prods) {
    const colId = p.kind === 'optimization' && ['queued', 'optimizing'].includes(p.stage) ? 'optimizing' : p.stage;
    const col = cols[colId]; if (!col) continue;
    col.total++;
    if (col.cards.length >= limit) continue;
    const tr = parseJson(p.test_result);
    col.cards.push({ kind: 'production', id: p.id, name: p.name, page_type: p.page_type, category: p.category, country: p.country, language: p.language, domain: p.hostname,
      status: p.state, stage: p.stage, production_kind: p.kind, started_at: p.started_at, stage_started_at: p.stage_started_at,
      elapsed_s: p.started_at ? Math.round(((p.finished_at ? new Date(p.finished_at) : now) - new Date(p.started_at)) / 1000) : 0,
      progress: Math.round((p.steps_done / p.steps_total) * 100), cost_usd: round(p.cost, 4), ai_model: p.ai_model, priority: p.priority, attempts: p.attempts,
      test_summary: tr ? { passed: tr.cases.filter(c => c.ok === true).length, total: tr.cases.length, ok: tr.passed } : null, error: p.error, page_id: p.page_id });
  }
  return { columns: KANBAN_COLUMNS.map(([id]) => cols[id]), generated_at: new Date().toISOString() };
}
