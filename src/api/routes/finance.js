import { q } from '../../db/index.js';
import { rangeFromQuery } from '../../analytics/queries.js';
import { financeSummary, payments } from '../../finance/finance.js';
import { lastSuccessfulSync } from '../../integrations/sync-util.js';
import { metric, round } from '../../lib/metrics.js';
import { badRequest } from '../app.js';
import { toAlpha2, countryName, numericId } from '../../analytics/countries.js';

export default async function (app) {
  const range = (req) => { try { return rangeFromQuery(req.query); } catch (e) { throw badRequest(e.message); } };

  app.get('/api/revenue', async (req) => {
    const r = range(req);
    const sync = lastSuccessfulSync('adsense');
    const tot = q.get(`SELECT COUNT(*) n, SUM(earnings) e, SUM(impressions) i, SUM(clicks) c, SUM(page_views) pv FROM adsense_daily WHERE dimension='total' AND date BETWEEN ? AND ?`, r.start, r.end);
    const kind = sync ? 'real' : 'pending';
    const src = { kind, source: 'Google AdSense Management API', updatedAt: sync?.finished_at };
    return {
      range: r, sync: sync ? { last_success: sync.finished_at } : null,
      kpis: {
        earnings: metric(tot.n ? round(tot.e, 2) : (sync ? 0 : null), src),
        rpm: metric(tot.pv ? round(tot.e * 1000 / tot.pv, 2) : null, { ...src, note: 'Ingresos por 1.000 páginas vistas' }),
        impressions: metric(tot.n ? tot.i : (sync ? 0 : null), src),
        ctr: metric(tot.i ? round((tot.c / tot.i) * 100, 2) : null, { ...src, unit: '%' }),
        cpc: metric(tot.c ? round(tot.e / tot.c, 2) : null, { ...src, unit: 'USD' }),
      },
      daily: q.all(`SELECT date, earnings, impressions, clicks, page_views, page_rpm, data_kind FROM adsense_daily WHERE dimension='total' AND date BETWEEN ? AND ? ORDER BY date`, r.start, r.end),
      by_domain: q.all(`SELECT a.value domain, d.id domain_id, d.adsense_status, SUM(a.earnings) earnings, SUM(a.impressions) impressions, SUM(a.clicks) clicks, SUM(a.page_views) page_views, CASE WHEN SUM(a.page_views)>0 THEN SUM(a.earnings)*1000.0/SUM(a.page_views) END rpm
        FROM adsense_daily a LEFT JOIN domains d ON d.id=a.domain_id WHERE a.dimension='domain' AND a.date BETWEEN ? AND ? GROUP BY a.value ORDER BY earnings DESC`, r.start, r.end),
      by_country: q.all(`SELECT value country, SUM(earnings) earnings, SUM(impressions) impressions, SUM(clicks) clicks, SUM(page_views) page_views, CASE WHEN SUM(page_views)>0 THEN SUM(earnings)*1000.0/SUM(page_views) END rpm
        FROM adsense_daily WHERE dimension='country' AND date BETWEEN ? AND ? GROUP BY value ORDER BY earnings DESC LIMIT 100`, r.start, r.end)
        .map(c => { const a2 = toAlpha2(c.country) || c.country; return { ...c, country: a2, name: countryName(a2), numeric: numericId(a2) }; }),
      monetization: q.all(`SELECT id, hostname, adsense_status, adsense_status_source, adsense_client_id, (SELECT COUNT(*) FROM pages p WHERE p.domain_id = domains.id AND p.status='published' AND p.adsense_enabled=1) pages_with_ads, (SELECT COUNT(*) FROM pages p WHERE p.domain_id = domains.id AND p.status='published') pages FROM domains`),
      payments: payments(),
      notes: ['La atribución exacta por página no está disponible en AdSense: los valores por página/categoría son estimaciones', 'La aprobación de dominios la decide Google'],
    };
  });

  app.get('/api/finance', async (req) => financeSummary(range(req)));
  app.get('/api/costs', async () => ({ items: q.all('SELECT c.*, d.hostname FROM costs c LEFT JOIN domains d ON d.id = c.domain_id ORDER BY date DESC') }));
  app.post('/api/costs', async (req) => {
    const b = req.body || {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || '') || !(Number(b.amount_usd) >= 0) || !b.description) throw badRequest('date, description y amount_usd son obligatorios');
    const id = q.run('INSERT INTO costs (date, category, description, amount_usd, recurring, domain_id) VALUES (?,?,?,?,?,?)', b.date, b.category || 'other', String(b.description).slice(0, 200), Number(b.amount_usd), b.recurring || 'none', b.domain_id || null).lastInsertRowid;
    return { id: Number(id) };
  });
  app.delete('/api/costs/:id', async (req) => { q.run('DELETE FROM costs WHERE id = ?', Number(req.params.id)); return { ok: true }; });
}
