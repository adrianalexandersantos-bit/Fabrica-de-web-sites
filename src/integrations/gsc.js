// Google Search Console: Search Analytics (clics/impresiones; retraso habitual 2–3 días),
// envío de sitemaps e inspección de URL (estado de indexación; cuota 2.000/día por propiedad).
import { q, nowIso } from '../db/index.js';
import { gfetch, SCOPES } from './google-auth.js';
import { withSyncRun } from './sync-util.js';
import { addDays, ymd } from '../lib/time.js';
import { logActivity } from '../lib/events.js';

const API = 'https://www.googleapis.com/webmasters/v3';
export const GSC_REPORTS = [
  { dimension: 'total', dims: [] }, { dimension: 'page', dims: ['page'] }, { dimension: 'country', dims: ['country'] },
  { dimension: 'query', dims: ['query'] }, { dimension: 'device', dims: ['device'] },
];

export async function querySearchAnalytics(siteUrl, { start, end, dims }) {
  const out = []; let startRow = 0;
  for (;;) {
    const j = await gfetch(SCOPES.gsc, `${API}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, { method: 'POST', body: { startDate: start, endDate: end, dimensions: ['date', ...dims], rowLimit: 25000, startRow } });
    const rows = j.rows || [];
    for (const r of rows) out.push({ date: r.keys[0], value: dims.length ? r.keys.slice(1).join(' / ') : 'all', clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position });
    if (rows.length < 25000) break;
    startRow += rows.length;
  }
  return out;
}

export async function syncGsc({ days = 10, start = null, end = null } = {}) {
  const range = { start: start || ymd(addDays(new Date(), -(days - 1))), end: end || ymd(new Date()) };
  const domains = q.all(`SELECT * FROM domains WHERE gsc_site_url IS NOT NULL AND gsc_site_url != ''`);
  return withSyncRun('gsc', range, async () => {
    let n = 0; const synced = nowIso();
    const up = `INSERT INTO gsc_daily (date, domain_id, dimension, value, clicks, impressions, ctr, position, data_kind, synced_at) VALUES (?,?,?,?,?,?,?,?,'real',?)
      ON CONFLICT(date, domain_id, dimension, value) DO UPDATE SET clicks=excluded.clicks, impressions=excluded.impressions, ctr=excluded.ctr, position=excluded.position, data_kind='real', synced_at=excluded.synced_at`;
    for (const d of domains) for (const rep of GSC_REPORTS) {
      const rows = await querySearchAnalytics(d.gsc_site_url, { ...range, ...rep });
      for (const r of rows) { q.run(up, r.date, d.id, rep.dimension, r.value, r.clicks, r.impressions, r.ctr, r.position, synced); n++; }
    }
    return n;
  });
}

export async function submitSitemap(domain) {
  const feed = `${domain.base_url.replace(/\/$/, '')}/sitemap.xml`;
  await gfetch(SCOPES.gsc, `${API}/sites/${encodeURIComponent(domain.gsc_site_url)}/sitemaps/${encodeURIComponent(feed)}`, { method: 'PUT' });
  return { ok: true, feed };
}

/** Comprueba indexación de páginas no verificadas recientemente. */
export async function syncIndexStatus({ limit = 50, staleDays = 3 } = {}) {
  const cutoff = addDays(new Date(), -staleDays).toISOString();
  const pages = q.all(`SELECT p.id, p.url, d.gsc_site_url FROM pages p JOIN domains d ON d.id = p.domain_id
    WHERE p.status='published' AND d.gsc_site_url IS NOT NULL AND d.gsc_site_url != '' AND (p.index_checked_at IS NULL OR p.index_checked_at < ?) ORDER BY p.index_checked_at IS NOT NULL, p.index_checked_at LIMIT ?`, cutoff, limit);
  return withSyncRun('gsc_index', null, async () => {
    let n = 0;
    for (const p of pages) {
      const j = await gfetch(SCOPES.gsc, 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', { method: 'POST', body: { inspectionUrl: p.url, siteUrl: p.gsc_site_url } });
      const verdict = j.inspectionResult?.indexStatusResult?.verdict;
      const indexed = verdict === 'PASS' ? 1 : verdict ? 0 : null;
      const prev = q.get('SELECT indexed, title FROM pages WHERE id=?', p.id);
      q.run('UPDATE pages SET indexed=?, index_checked_at=? WHERE id=?', indexed, nowIso(), p.id);
      if (indexed === 1 && prev.indexed !== 1) logActivity({ action: 'Página indexada en Google', page: prev.title, status: 'ok', pageId: p.id });
      n++;
    }
    return n;
  });
}
