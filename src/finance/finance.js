// Finanzas: ingresos AdSense (reales/estimados por Google), costos de IA
// (estimados por tokens × tarifa), costos fijos registrados y proyecciones.
import { q } from '../db/index.js';
import { eachDay, addDays, ymd } from '../lib/time.js';
import { round, combineKinds, growth } from '../lib/metrics.js';
import { lastSuccessfulSync } from '../integrations/sync-util.js';
import { categoryPerformance } from '../engine/scoring.js';

function fixedCostsInRange({ start, end }) {
  const days = eachDay(start, end).length;
  let total = 0; const items = [];
  for (const c of q.all('SELECT * FROM costs')) {
    let amount = 0;
    if (c.recurring === 'none') amount = c.date >= start && c.date <= end ? c.amount_usd : 0;
    else if (c.date <= end) {
      const from = c.date > start ? c.date : start;
      const d = eachDay(from, end).length;
      amount = c.recurring === 'monthly' ? (c.amount_usd * 12 / 365) * d : (c.amount_usd / 365) * d;
    }
    if (amount) { total += amount; items.push({ ...c, prorated_usd: round(amount) }); }
  }
  return { total, items, days };
}

export function financeSummary(range) {
  const { start, end } = range;
  const rev = q.get(`SELECT SUM(earnings) e, COUNT(*) n, GROUP_CONCAT(DISTINCT data_kind) kinds FROM adsense_daily WHERE dimension='total' AND date BETWEEN ? AND ?`, start, end);
  const ai = q.get(`SELECT COALESCE(SUM(cost_usd),0) c FROM api_usage WHERE substr(ts,1,10) BETWEEN ? AND ?`, start, end).c;
  const fixed = fixedCostsInRange(range);
  const adsSync = lastSuccessfulSync('adsense');
  const revenue = rev.n ? rev.e : null;
  const costs = ai + fixed.total;
  const profit = revenue != null ? revenue - costs : null;
  const prevLen = eachDay(start, end).length;
  const pStart = ymd(addDays(new Date(start + 'T00:00:00Z'), -prevLen)), pEnd = ymd(addDays(new Date(start + 'T00:00:00Z'), -1));
  const prevRev = q.get(`SELECT SUM(earnings) e, COUNT(*) n FROM adsense_daily WHERE dimension='total' AND date BETWEEN ? AND ?`, pStart, pEnd);
  const revKind = !rev.n ? (adsSync ? 'real' : 'unavailable') : combineKinds((rev.kinds || '').split(','));
  const pages = q.get(`SELECT COUNT(*) n FROM pages WHERE status='published'`).n;
  return {
    range,
    revenue: { value: revenue ?? (adsSync ? 0 : null), kind: revKind, source: 'Google AdSense Management API', updated_at: adsSync?.finished_at ?? null,
      note: revKind === 'estimated' ? 'Incluye ingresos del día en curso, estimados por Google' : null, growth: growth(revenue ?? 0, prevRev.n ? prevRev.e : (adsSync ? 0 : null)) },
    ai_costs: { value: round(ai, 4), kind: 'estimated', source: 'Tokens registrados × tarifa configurada', note: 'Concilie con la facturación de Anthropic' },
    fixed_costs: { value: round(fixed.total), kind: 'real', source: 'Costos registrados manualmente (prorrateados)', items: fixed.items },
    total_costs: { value: round(costs, 4), kind: 'estimated' },
    profit: { value: profit != null ? round(profit, 4) : null, kind: profit != null ? 'estimated' : 'unavailable', note: profit == null ? 'Sin datos de ingresos' : null },
    roi_pct: { value: profit != null && costs > 0 ? round((profit / costs) * 100, 1) : null, kind: profit != null ? 'estimated' : 'unavailable' },
    cost_per_page: { value: pages ? round(q.get(`SELECT COALESCE(SUM(u.cost_usd),0) c FROM api_usage u JOIN productions p ON p.id=u.production_id WHERE p.stage='published'`).c / pages, 4) : null, kind: 'estimated' },
    by_domain: q.all(`SELECT d.hostname, d.adsense_status, SUM(a.earnings) earnings, SUM(a.page_views) page_views, CASE WHEN SUM(a.page_views)>0 THEN SUM(a.earnings)*1000.0/SUM(a.page_views) END rpm
      FROM domains d LEFT JOIN adsense_daily a ON a.domain_id = d.id AND a.dimension='domain' AND a.date BETWEEN ? AND ? GROUP BY d.id ORDER BY earnings DESC`, start, end),
    by_country: q.all(`SELECT value country, SUM(earnings) earnings, SUM(impressions) impressions, SUM(clicks) clicks, SUM(page_views) page_views,
      CASE WHEN SUM(page_views)>0 THEN SUM(earnings)*1000.0/SUM(page_views) END rpm FROM adsense_daily WHERE dimension='country' AND date BETWEEN ? AND ? GROUP BY value ORDER BY earnings DESC LIMIT 50`, start, end),
    by_category: categoryPerformance({ days: Math.min(prevLen, 365) }).map(c => ({ ...c, kind: 'estimated' })),
    projection: projection(),
  };
}

/** Proyección lineal simple de 30 días sobre los últimos 30 (claramente marcada). */
export function projection() {
  const end = ymd(new Date()), start = ymd(addDays(new Date(), -29));
  const rows = q.all(`SELECT date, SUM(earnings) e FROM adsense_daily WHERE dimension='total' AND date BETWEEN ? AND ? GROUP BY date ORDER BY date`, start, end);
  if (rows.length < 14) return { value: null, kind: 'unavailable', note: `Se necesitan ≥14 días de ingresos (hay ${rows.length})` };
  const n = rows.length, xs = rows.map((_, i) => i), ys = rows.map(r => r.e);
  const mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
  const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / (xs.reduce((s, x) => s + (x - mx) ** 2, 0) || 1);
  let total = 0; for (let i = n; i < n + 30; i++) total += Math.max(0, my + slope * (i - mx));
  return { value: round(total), kind: 'projection', note: 'Regresión lineal de los últimos 30 días; no es una garantía', slope_per_day: round(slope, 4) };
}

export function payments() { return q.all('SELECT * FROM adsense_payments ORDER BY date DESC LIMIT 24'); }
