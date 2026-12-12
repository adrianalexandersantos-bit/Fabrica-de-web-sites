// Integraciones Google contra un servidor HTTP simulado que reproduce las
// formas de respuesta de las APIs reales y verifica la firma JWT de la cuenta de servicio.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { setupDb, tmpDir } from './helpers.js';
import { q } from '../src/db/index.js';
import { setSecret } from '../src/lib/crypto.js';
import { syncGa4 } from '../src/integrations/ga4.js';
import { syncGsc, syncIndexStatus } from '../src/integrations/gsc.js';
import { syncAdsense } from '../src/integrations/adsense.js';
import { clearTokenCache } from '../src/integrations/google-auth.js';
import { visitsOverview, organicTraffic, trafficBreakdowns, countryDetail, factoryGrowth } from '../src/analytics/queries.js';
import { financeSummary } from '../src/finance/finance.js';
import { categoryPerformance, scoreOpportunity } from '../src/engine/scoring.js';
import { growth } from '../src/lib/metrics.js';
import { discoverGoogle } from '../src/api/routes/setup.js';
import { resolveRange, ymd, addDays } from '../src/lib/time.js';

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
let server, seen = [];
const today = ymd(new Date()), yday = ymd(addDays(new Date(), -1));
const compact = (d) => d.replaceAll('-', '');

function body(req) { return new Promise(r => { let b = ''; req.on('data', c => b += c); req.on('end', () => r(b)); }); }

before(async () => {
  setupDb();
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const raw = await body(req);
    const send = (code, j) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(j)); };
    seen.push(`${req.method} ${url.pathname}`);
    if (url.pathname === '/oauth2.googleapis.com/token') {
      const p = new URLSearchParams(raw);
      if (p.get('grant_type') === 'urn:ietf:params:oauth:grant-type:jwt-bearer') {
        const [h, c, s] = p.get('assertion').split('.');
        const ok = crypto.createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, Buffer.from(s, 'base64url'));
        if (!ok) return send(400, { error: 'invalid_grant' });
        const claim = JSON.parse(Buffer.from(c, 'base64url'));
        return send(200, { access_token: `sa-${claim.scope.split('/').pop()}`, expires_in: 3600 });
      }
      if (p.get('grant_type') === 'refresh_token' && p.get('refresh_token') === 'rt-1') return send(200, { access_token: 'oauth-token', expires_in: 3600 });
      return send(400, { error: 'invalid_grant' });
    }
    const auth = req.headers.authorization || '';
    if (!auth.startsWith('Bearer ')) return send(401, { error: { message: 'no auth' } });
    if (url.pathname.startsWith('/analyticsdata.googleapis.com/v1beta/properties/123:runReport')) {
      const b = JSON.parse(raw);
      const dims = b.dimensions.map(d => d.name).slice(1);
      const organic = !!b.dimensionFilter;
      const val = (d) => ({ countryId: 'US', pagePath: '/bmi-calculator/', city: 'Austin', deviceCategory: 'mobile', browser: 'Chrome', language: 'English', sessionDefaultChannelGroup: 'Organic Search', hour: '14', dayOfWeek: '2', newVsReturning: 'returning' }[d]);
      const rows = [yday, today].map((d, i) => ({ dimensionValues: [{ value: compact(d) }, ...dims.map(x => ({ value: dims.length === 2 && x === 'countryId' ? 'US' : val(x) }))], metricValues: [10 + i, 4, organic ? 8 : 12 + i, 30 + i, 600].map(v => ({ value: String(v) })) }));
      return send(200, { rows, rowCount: rows.length });
    }
    if (url.pathname.includes('/webmasters/v3/sites/') && url.pathname.endsWith('/searchAnalytics/query')) {
      const b = JSON.parse(raw);
      const d2 = b.dimensions.slice(1);
      const key = { page: 'https://tools.example.com/bmi-calculator/', country: 'usa', query: 'bmi calculator', device: 'MOBILE' };
      return send(200, { rows: [{ keys: [yday, ...d2.map(d => key[d])], clicks: 7, impressions: 140, ctr: 0.05, position: 8.2 }] });
    }
    if (url.pathname.includes('/webmasters/v3/sites/') && url.pathname.includes('/sitemaps/')) return send(200, {});
    if (url.pathname === '/www.googleapis.com/webmasters/v3/sites') return send(200, { siteEntry: [{ siteUrl: 'sc-domain:example.com', permissionLevel: 'siteOwner' }, { siteUrl: 'https://otro.net/', permissionLevel: 'siteFullUser' }] });
    if (url.pathname === '/analyticsadmin.googleapis.com/v1beta/accountSummaries') return send(200, { accountSummaries: [{ displayName: 'Mi cuenta', propertySummaries: [{ property: 'properties/123', displayName: 'Tools' }, { property: 'properties/999', displayName: 'Otro' }] }] });
    if (url.pathname === '/analyticsadmin.googleapis.com/v1beta/properties/123/dataStreams') return send(200, { dataStreams: [{ webStreamData: { measurementId: 'G-TOOLS1', defaultUri: 'https://tools.example.com' } }] });
    if (url.pathname === '/analyticsadmin.googleapis.com/v1beta/properties/999/dataStreams') return send(200, { dataStreams: [{ webStreamData: { measurementId: 'G-OTRO99', defaultUri: 'https://otro.net' } }] });
    if (url.pathname === '/searchconsole.googleapis.com/v1/urlInspection/index:inspect') return send(200, { inspectionResult: { indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed' } } });
    if (url.pathname.startsWith('/adsense.googleapis.com/')) {
      if (auth !== 'Bearer oauth-token') return send(403, { error: { message: 'AdSense requiere OAuth' } });
      if (url.pathname === '/adsense.googleapis.com/v2/accounts') return send(200, { accounts: [{ name: 'accounts/pub-111', displayName: 'Test' }] });
      if (url.pathname.endsWith('/reports:generate')) {
        const dims = url.searchParams.getAll('dimensions');
        const headers = [...dims, 'ESTIMATED_EARNINGS', 'IMPRESSIONS', 'CLICKS', 'PAGE_VIEWS', 'PAGE_VIEWS_RPM', 'IMPRESSIONS_CTR', 'COST_PER_CLICK'].map(name => ({ name }));
        const dv = { DATE: yday, DOMAIN_NAME: 'tools.example.com', COUNTRY_CODE: 'US' };
        return send(200, { headers, rows: [{ cells: [...dims.map(d => ({ value: dv[d] })), { value: '1.50' }, { value: '200' }, { value: '3' }, { value: '100' }, { value: '15.00' }, { value: '0.015' }, { value: '0.50' }] }] });
      }
      if (url.pathname.endsWith('/sites')) return send(200, { sites: [{ domain: 'tools.example.com', state: 'READY' }] });
      if (url.pathname.endsWith('/adclients')) return send(200, { adClients: [{ productCode: 'AFC', reportingDimensionId: 'ca-pub-1110000000000000' }] });
      if (url.pathname.endsWith('/payments')) return send(200, { payments: [{ name: 'accounts/pub-111/payments/unpaid', amount: '$1.50' }] });
    }
    send(404, { error: { message: `sin ruta ${url.pathname}` } });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  process.env.WF_GOOGLE_BASE = `http://127.0.0.1:${server.address().port}`;
  const root = tmpDir();
  q.run(`INSERT INTO domains (hostname, base_url, site_name, publish_target, ga4_property_id, gsc_site_url) VALUES ('tools.example.com','https://tools.example.com','T',?, '123', 'sc-domain:tools.example.com')`, JSON.stringify({ type: 'localfs', path: root }));
  q.run(`INSERT INTO categories (slug, name) VALUES ('health','Health')`);
  q.run(`INSERT INTO pages (domain_id, slug, path, url, title, page_type, category_id, country, language, status, current_version, published_at) VALUES (1,'bmi-calculator','/bmi-calculator/','https://tools.example.com/bmi-calculator/','BMI','calculator',1,'US','en','published',1,?)`, addDays(new Date(), -40).toISOString());
});
after(() => new Promise(r => server.close(r)));

test('sin credenciales: las métricas quedan pendientes, no se inventan', () => {
  const v = visitsOverview(resolveRange('7d'));
  assert.equal(v.kpis.users.kind, 'pending');
  assert.equal(v.kpis.users.value, null);
  assert.equal(v.kpis.pages.kind, 'real');
  const f = financeSummary(resolveRange('30d'));
  assert.equal(f.revenue.kind, 'unavailable');
  assert.equal(f.profit.kind, 'unavailable');
  assert.equal(f.projection.kind, 'unavailable');
});

test('GA4 y Search Console con cuenta de servicio (JWT firmado)', async () => {
  setSecret('google.service_account', JSON.stringify({ client_email: 'sa@p.iam.gserviceaccount.com', private_key: privateKey }));
  const g = await syncGa4({ days: 2 });
  assert.ok(g.rows > 20);
  assert.equal(q.get(`SELECT SUM(sessions) s FROM ga4_daily WHERE dimension='total'`).s, 25);
  assert.equal(q.get(`SELECT SUM(sessions) s FROM ga4_daily WHERE dimension='organic_total'`).s, 16);
  assert.ok(q.get(`SELECT 1 FROM ga4_daily WHERE dimension='page_country' AND value='US / /bmi-calculator/'`));
  const s = await syncGsc({ days: 3 });
  assert.equal(s.rows, 5);
  assert.equal(q.get(`SELECT clicks FROM gsc_daily WHERE dimension='total'`).clicks, 7);
  const idx = await syncIndexStatus();
  assert.equal(idx.rows, 1);
  assert.equal(q.get('SELECT indexed FROM pages WHERE id=1').indexed, 1);
  await assert.rejects(syncAdsense({ days: 2 }), /OAuth/, 'AdSense no acepta cuenta de servicio');
  assert.equal(q.get(`SELECT status FROM sync_runs WHERE source='adsense' ORDER BY id DESC`).status, 'error');
});

test('AdSense con OAuth: ingresos, estado del sitio, client id y pagos', async () => {
  setSecret('google.oauth', JSON.stringify({ client_id: 'c', client_secret: 's', refresh_token: 'rt-1', scopes: ['https://www.googleapis.com/auth/adsense.readonly'] }));
  clearTokenCache();
  await syncAdsense({ days: 2 });
  assert.equal(q.get(`SELECT earnings FROM adsense_daily WHERE dimension='total'`).earnings, 1.5);
  assert.equal(q.get(`SELECT domain_id FROM adsense_daily WHERE dimension='domain'`).domain_id, 1);
  const d = q.get('SELECT * FROM domains WHERE id=1');
  assert.equal(d.adsense_status, 'approved');
  assert.equal(d.adsense_status_source, 'adsense_api');
  assert.equal(d.adsense_client_id, 'ca-pub-1110000000000000');
  assert.equal(q.get('SELECT amount FROM adsense_payments').amount, '$1.50');
});

test('panel de visitas con datos reales, procedencia y separación clics/sesiones', () => {
  const r = resolveRange('7d');
  const v = visitsOverview(r);
  assert.equal(v.kpis.sessions.kind, 'real');
  assert.equal(v.kpis.sessions.value, 25);
  assert.equal(v.kpis.organic_clicks.value, 7);
  assert.equal(v.kpis.organic_sessions.value, 16);
  assert.ok(v.kpis.sessions.updated_at);
  assert.match(v.kpis.users.note, /no únicos/);
  const o = organicTraffic(r);
  const y = o.days.find(d => d.date === yday);
  assert.equal(y.gsc_clicks, 7); assert.equal(y.organic_sessions, 8);
  assert.equal(o.days.find(d => d.date === today).gsc_pending, true, 'GSC aún no tiene el día actual');
  const b = trafficBreakdowns(r);
  const us = b.countries.find(c => c.country === 'US');
  assert.equal(us.clicks, 7, 'GSC ISO-3 (usa) normalizado a US');
  assert.equal(us.earnings, 1.5); assert.equal(us.rpm, 15);
  assert.equal(us.numeric, '840');
  assert.equal(b.pages[0].clicks, 7);
  const cd = countryDetail('US', r);
  assert.equal(cd.pages[0].title, 'BMI'); assert.equal(cd.categories[0].value, 'Health');
  assert.equal(cd.revenue.value, 1.5);
  const fg = factoryGrowth(r);
  assert.equal(fg.days.at(-1).cumulative, 1); assert.equal(fg.days.at(-1).indexed, 1);
});

test('finanzas, atribución estimada por categoría y puntuación con datos reales', () => {
  q.run(`INSERT INTO costs (date, category, description, amount_usd, recurring) VALUES (?, 'hosting', 'Hostinger VPS', 365, 'yearly')`, ymd(addDays(new Date(), -100)));
  q.run(`INSERT INTO api_usage (provider, model, operation, cost_usd) VALUES ('anthropic','claude-opus-5-5','build',0.25)`);
  const f = financeSummary(resolveRange('7d'));
  assert.equal(f.revenue.value, 1.5);
  assert.equal(f.ai_costs.kind, 'estimated');
  assert.ok(Math.abs(f.fixed_costs.value - 7) < 0.01, 'VPS anual prorrateado a 7 días');
  assert.ok(Math.abs(f.profit.value - (1.5 - 0.25 - 7)) < 0.01);
  const cats = categoryPerformance();
  const health = cats.find(c => c.category === 'Health');
  assert.equal(health.clicks, 7);
  assert.ok(health.revenue_est > 0);
  const s = scoreOpportunity({ page_type: 'calculator', category_id: 1, country: 'US', data_quality: 'medium', research: null });
  assert.match(s.components.traffic.basis, /^real/);
  assert.match(s.components.revenue.basis, /^estimado/);
  assert.match(s.components.rpm.basis, /^real/);
});

test('crecimiento con base cero no produce porcentajes engañosos', () => {
  assert.deepEqual(growth(0, 0), { pct: 0, note: 'Sin actividad en ambos períodos.' });
  const g = growth(12, 0);
  assert.equal(g.pct, null); assert.match(g.note, /\+12/);
  assert.equal(growth(15, 10).pct, 50);
});

test('asistente: descubre propiedades de GA4, Search Console y AdSense y sugiere la asignación por dominio', async () => {
  const d = await discoverGoogle();
  assert.equal(d.ga4.properties.length, 2);
  assert.deepEqual(d.ga4.properties[0].streams, [{ measurement_id: 'G-TOOLS1', uri: 'https://tools.example.com' }]);
  assert.equal(d.gsc.sites.length, 2);
  assert.equal(d.adsense.clients[0].id, 'ca-pub-1110000000000000');
  const tools = q.get(`SELECT id FROM domains WHERE hostname='tools.example.com'`);
  const sg = d.suggestions.find(x => x.domain_id === tools.id);
  assert.equal(sg.ga4_property_id, '123');
  assert.equal(sg.ga4_measurement_id, 'G-TOOLS1');
  assert.equal(sg.gsc_site_url, 'sc-domain:example.com', 'propiedad de dominio raíz cubre el subdominio');
  assert.equal(sg.adsense_client_id, 'ca-pub-1110000000000000');
  assert.equal(sg.adsense_site_state, 'READY');
});
