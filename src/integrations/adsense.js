// Google AdSense Management API v2. Los datos de AdSense pueden tardar horas en
// consolidarse; los importes del día actual son estimados por Google.
import { q, nowIso } from '../db/index.js';
import { gfetch, SCOPES } from './google-auth.js';
import { withSyncRun } from './sync-util.js';
import { addDays, ymd } from '../lib/time.js';
import { logActivity } from '../lib/events.js';

const API = 'https://adsense.googleapis.com/v2';
const METRICS = ['ESTIMATED_EARNINGS', 'IMPRESSIONS', 'CLICKS', 'PAGE_VIEWS', 'PAGE_VIEWS_RPM', 'IMPRESSIONS_CTR', 'COST_PER_CLICK'];
const REPORTS = [
  { dimension: 'total', dims: [] }, { dimension: 'domain', dims: ['DOMAIN_NAME'] },
  { dimension: 'country', dims: ['COUNTRY_CODE'] }, { dimension: 'domain_country', dims: ['DOMAIN_NAME', 'COUNTRY_CODE'] },
];

export async function getAccount() {
  const j = await gfetch(SCOPES.adsense, `${API}/accounts`);
  const acc = (j.accounts || [])[0];
  if (!acc) throw new Error('La cuenta Google conectada no tiene cuenta de AdSense');
  return acc; // { name: 'accounts/pub-…', displayName, state }
}

function dateParams(prefix, d) { const [y, m, dd] = d.split('-'); return `${prefix}.year=${+y}&${prefix}.month=${+m}&${prefix}.day=${+dd}`; }

export async function generateReport(account, { start, end, dims }) {
  const qs = [`dateRange=CUSTOM`, dateParams('startDate', start), dateParams('endDate', end), 'dimensions=DATE', ...dims.map(d => `dimensions=${d}`), ...METRICS.map(m => `metrics=${m}`), 'currencyCode=USD', 'limit=100000'].join('&');
  const j = await gfetch(SCOPES.adsense, `${API}/${account}/reports:generate?${qs}`);
  const headers = (j.headers || []).map(h => h.name);
  return (j.rows || []).map(r => Object.fromEntries(r.cells.map((c, i) => [headers[i], c.value])));
}

const domainIdByHost = () => Object.fromEntries(q.all('SELECT id, hostname FROM domains').map(d => [d.hostname.replace(/^www\./, ''), d.id]));

export async function syncAdsense({ days = 7, start = null, end = null } = {}) {
  const range = { start: start || ymd(addDays(new Date(), -(days - 1))), end: end || ymd(new Date()) };
  return withSyncRun('adsense', range, async () => {
    const acc = await getAccount();
    const hosts = domainIdByHost();
    const synced = nowIso(); let n = 0;
    const up = `INSERT INTO adsense_daily (date, dimension, value, domain_id, earnings, impressions, clicks, page_views, page_rpm, ctr, cpc, currency, data_kind, synced_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?, 'USD', ?, ?) ON CONFLICT(date, dimension, value) DO UPDATE SET domain_id=excluded.domain_id, earnings=excluded.earnings, impressions=excluded.impressions,
      clicks=excluded.clicks, page_views=excluded.page_views, page_rpm=excluded.page_rpm, ctr=excluded.ctr, cpc=excluded.cpc, data_kind=excluded.data_kind, synced_at=excluded.synced_at`;
    const todayStr = ymd(new Date());
    for (const rep of REPORTS) {
      const rows = await generateReport(acc.name, { ...range, dims: rep.dims });
      for (const r of rows) {
        const host = r.DOMAIN_NAME ? r.DOMAIN_NAME.replace(/^www\./, '') : null;
        const value = rep.dims.length ? rep.dims.map(d => r[d]).join(' / ') : 'all';
        // Google marca los ingresos como "estimados" hasta el cierre de mes.
        const kind = r.DATE === todayStr ? 'estimated' : 'real';
        q.run(up, r.DATE, rep.dimension, value, host ? hosts[host] ?? null : null, Number(r.ESTIMATED_EARNINGS || 0), Number(r.IMPRESSIONS || 0), Number(r.CLICKS || 0),
          Number(r.PAGE_VIEWS || 0), r.PAGE_VIEWS_RPM != null ? Number(r.PAGE_VIEWS_RPM) : null, r.IMPRESSIONS_CTR != null ? Number(r.IMPRESSIONS_CTR) : null,
          r.COST_PER_CLICK != null ? Number(r.COST_PER_CLICK) : null, kind, synced);
        n++;
      }
    }
    n += await syncSites(acc.name);
    n += await syncPayments(acc.name);
    return n;
  });
}

const SITE_STATE = { READY: 'approved', GETTING_READY: 'pending', REQUIRES_REVIEW: 'pending', NEEDS_ATTENTION: 'needs_attention' };

/** Estado de monetización de cada dominio según AdSense (la aprobación la decide Google). */
export async function syncSites(account) {
  const j = await gfetch(SCOPES.adsense, `${API}/${account}/sites`);
  const clients = await gfetch(SCOPES.adsense, `${API}/${account}/adclients`).catch(() => ({ adClients: [] }));
  const afc = (clients.adClients || []).find(c => c.productCode === 'AFC');
  let n = 0;
  for (const s of j.sites || []) {
    const host = String(s.domain || '').replace(/^www\./, '');
    const d = q.get(`SELECT * FROM domains WHERE hostname = ? OR hostname = ?`, host, `www.${host}`);
    if (!d) continue;
    const status = SITE_STATE[s.state] || 'pending';
    if (d.adsense_status !== status) {
      logActivity({ action: `Estado AdSense: ${status}`, domain: d.hostname, status: status === 'approved' ? 'ok' : 'warn', data: { googleState: s.state } });
    }
    q.run(`UPDATE domains SET adsense_status=?, adsense_status_source='adsense_api', adsense_client_id=COALESCE(adsense_client_id, ?), updated_at=? WHERE id=?`, status, afc?.reportingDimensionId || null, nowIso(), d.id);
    n++;
  }
  return n;
}

export async function syncPayments(account) {
  const j = await gfetch(SCOPES.adsense, `${API}/${account}/payments`).catch(() => ({ payments: [] }));
  let n = 0;
  for (const p of j.payments || []) {
    const date = p.date ? `${p.date.year}-${String(p.date.month).padStart(2, '0')}-${String(p.date.day).padStart(2, '0')}` : null;
    q.run(`INSERT INTO adsense_payments (id, date, amount, currency, synced_at) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET date=excluded.date, amount=excluded.amount, synced_at=excluded.synced_at`,
      p.name, date, p.amount, null, nowIso());
    n++;
  }
  return n;
}

