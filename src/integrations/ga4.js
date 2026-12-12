// Google Analytics 4 Data API (runReport). Frecuencia: los datos del día en curso
// son provisionales; se re-sincronizan los últimos 3 días en cada ejecución.
import { q, nowIso } from '../db/index.js';
import { gfetch, SCOPES } from './google-auth.js';
import { withSyncRun } from './sync-util.js';
import { addDays, ymd } from '../lib/time.js';

const METRICS = ['totalUsers', 'newUsers', 'sessions', 'screenPageViews', 'userEngagementDuration'].map(name => ({ name }));
const ORGANIC = { filter: { fieldName: 'sessionDefaultChannelGroup', stringFilter: { value: 'Organic Search' } } };

export const GA4_REPORTS = [
  { dimension: 'total', dims: [] }, { dimension: 'organic_total', dims: [], organic: true },
  { dimension: 'page', dims: ['pagePath'] }, { dimension: 'organic_page', dims: ['pagePath'], organic: true },
  { dimension: 'country', dims: ['countryId'] }, { dimension: 'organic_country', dims: ['countryId'], organic: true },
  { dimension: 'page_country', dims: ['countryId', 'pagePath'] }, { dimension: 'city', dims: ['city'] }, { dimension: 'device', dims: ['deviceCategory'] }, { dimension: 'browser', dims: ['browser'] },
  { dimension: 'language', dims: ['language'] }, { dimension: 'channel', dims: ['sessionDefaultChannelGroup'] },
  { dimension: 'hour', dims: ['hour'] }, { dimension: 'weekday', dims: ['dayOfWeek'] }, { dimension: 'user_type', dims: ['newVsReturning'] },
];

const fmtDate = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;

export async function runReport(propertyId, { start, end, dims, organic }) {
  const out = [];
  let offset = 0;
  for (;;) {
    const body = { dateRanges: [{ startDate: start, endDate: end }], dimensions: [{ name: 'date' }, ...dims.map(name => ({ name }))], metrics: METRICS, limit: 100000, offset, keepEmptyRows: false };
    if (organic) body.dimensionFilter = ORGANIC;
    const j = await gfetch(SCOPES.ga4, `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(propertyId)}:runReport`, { method: 'POST', body });
    for (const r of j.rows || []) {
      const dv = r.dimensionValues.map(x => x.value), mv = r.metricValues.map(x => Number(x.value));
      out.push({ date: fmtDate(dv[0]), value: dims.length ? dv.slice(1).join(' / ') : 'all', users: mv[0], new_users: mv[1], sessions: mv[2], pageviews: mv[3], engagement_seconds: mv[4] });
    }
    offset += (j.rows || []).length;
    if (!j.rowCount || offset >= j.rowCount || !(j.rows || []).length) break;
  }
  return out;
}

export async function syncGa4({ days = 3, start = null, end = null } = {}) {
  const range = { start: start || ymd(addDays(new Date(), -(days - 1))), end: end || ymd(new Date()) };
  const domains = q.all(`SELECT * FROM domains WHERE ga4_property_id IS NOT NULL AND ga4_property_id != ''`);
  return withSyncRun('ga4', range, async () => {
    let n = 0; const synced = nowIso();
    const up = `INSERT INTO ga4_daily (date, domain_id, dimension, value, users, new_users, sessions, pageviews, engagement_seconds, data_kind, synced_at)
      VALUES (?,?,?,?,?,?,?,?,?,'real',?) ON CONFLICT(date, domain_id, dimension, value) DO UPDATE SET users=excluded.users, new_users=excluded.new_users,
      sessions=excluded.sessions, pageviews=excluded.pageviews, engagement_seconds=excluded.engagement_seconds, data_kind='real', synced_at=excluded.synced_at`;
    for (const d of domains) {
      for (const rep of GA4_REPORTS) {
        const rows = await runReport(d.ga4_property_id, { ...range, ...rep });
        for (const r of rows) { q.run(up, r.date, d.id, rep.dimension, r.value, r.users, r.new_users, r.sessions, r.pageviews, r.engagement_seconds, synced); n++; }
      }
    }
    return n;
  });
}
