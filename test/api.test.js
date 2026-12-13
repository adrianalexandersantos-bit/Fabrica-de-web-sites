import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setupDb, tmpDir } from './helpers.js';
import { buildApp } from '../src/api/app.js';
import { createUser } from '../src/api/auth.js';
import { logActivity } from '../src/lib/events.js';
import { seedSchedules, tick } from '../src/scheduler/scheduler.js';
import { q } from '../src/db/index.js';
import '../src/handlers.js';

let app, cookie;
const H = () => ({ cookie, 'x-wf-csrf': '1' });

before(async () => {
  setupDb();
  createUser('admin', 'una-contraseña-larga');
  app = await buildApp();
});
after(() => app.close());

test('autenticación obligatoria, login y CSRF', async () => {
  assert.equal((await app.inject({ url: '/api/factory/stats' })).statusCode, 401);
  const anon = await app.inject({ url: '/api/auth/me' }); // el SPA lo usa para decidir entre login y panel
  assert.equal(anon.statusCode, 200);
  assert.deepEqual(anon.json(), { user: null, needs_setup: false });
  const bad = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'x-wf-csrf': '1' }, payload: { username: 'admin', password: 'mala' } });
  assert.equal(bad.statusCode, 401);
  const noCsrf = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'admin', password: 'una-contraseña-larga' } });
  assert.equal(noCsrf.statusCode, 403);
  const ok = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'x-wf-csrf': '1' }, payload: { username: 'admin', password: 'una-contraseña-larga' } });
  assert.equal(ok.statusCode, 200);
  const sc = ok.headers['set-cookie'];
  assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/);
  cookie = sc.split(';')[0];
  const me = await app.inject({ url: '/api/auth/me', headers: { cookie } });
  assert.equal(me.json().user.username, 'admin');
  const stats = await app.inject({ url: '/api/factory/stats', headers: { cookie } });
  assert.equal(stats.statusCode, 200);
  assert.equal(stats.json().status.code, 'not_configured');
  assert.match(stats.headers['x-robots-tag'], /noindex/);
  assert.match(stats.headers['content-security-policy'], /default-src 'self'/);
});

test('ajustes con validación de tipos', async () => {
  const r = await app.inject({ method: 'PATCH', url: '/api/settings', headers: H(), payload: { 'factory.max_pages_per_day': 5 } });
  assert.equal(r.json().settings['factory.max_pages_per_day'], 5);
  assert.equal((await app.inject({ method: 'PATCH', url: '/api/settings', headers: H(), payload: { 'factory.max_pages_per_day': 'muchas' } })).statusCode, 400);
  assert.equal((await app.inject({ method: 'PATCH', url: '/api/settings', headers: H(), payload: { 'no.existe': 1 } })).statusCode, 400);
});

test('dominios: alta validada y prueba del destino de publicación', async () => {
  const root = tmpDir();
  assert.equal((await app.inject({ method: 'POST', url: '/api/domains', headers: H(), payload: { hostname: 'no valido' } })).statusCode, 400);
  const r = await app.inject({ method: 'POST', url: '/api/domains', headers: H(), payload: { hostname: 'calc.example.com', site_name: 'Calc', publish_target: { type: 'localfs', path: root }, ga4_measurement_id: 'G-ABC123' } });
  assert.equal(r.statusCode, 200, r.body);
  const t = await app.inject({ method: 'POST', url: `/api/domains/${r.json().id}/test-target`, headers: H() });
  assert.equal(t.json().ok, true);
  const list = await app.inject({ url: '/api/domains', headers: H() });
  assert.equal(list.json().items[0].publish_target.type, 'localfs');
});

test('oportunidad manual, Kanban y registro de actividad', async () => {
  const r = await app.inject({ method: 'POST', url: '/api/opportunities', headers: H(), payload: { title: 'Mortgage affordability calculator', page_type: 'calculator', category: 'Finance', country: 'us' } });
  assert.equal(r.statusCode, 200, r.body);
  const dup = await app.inject({ method: 'POST', url: '/api/opportunities', headers: H(), payload: { title: 'Mortgage affordability calculator', page_type: 'calculator', country: 'US' } });
  assert.equal(dup.statusCode, 400, 'duplicada');
  const k = (await app.inject({ url: '/api/factory/kanban', headers: H() })).json();
  assert.equal(k.columns.length, 11);
  assert.equal(k.columns[0].cards[0].name, 'Mortgage affordability calculator');
  assert.equal(k.columns[0].cards[0].country, 'US');
  const a = (await app.inject({ url: '/api/activity?limit=5', headers: H() })).json();
  assert.equal(a.items[0].action, 'Nueva oportunidad detectada');
});

test('visitas, ingresos y finanzas responden con procedencia', async () => {
  for (const url of ['/api/visits/overview?range=7d', '/api/visits/growth?range=30d', '/api/visits/organic?range=12d', '/api/visits/breakdowns?range=90d', '/api/visits/country/US?range=30d', '/api/revenue?range=30d', '/api/finance?range=30d', '/api/ai/usage?range=30d', '/api/visits/overview?range=first4', '/api/visits/overview?range=custom&from=2026-01-01&to=2026-01-31']) {
    const r = await app.inject({ url, headers: H() });
    assert.equal(r.statusCode, 200, `${url}: ${r.body}`);
  }
  const v = (await app.inject({ url: '/api/visits/overview?range=7d', headers: H() })).json();
  assert.equal(v.kpis.sessions.kind, 'pending');
  assert.equal((await app.inject({ url: '/api/visits/overview?range=custom&from=x', headers: H() })).statusCode, 400);
});

test('automatizaciones: programador encola tareas deduplicadas', async () => {
  seedSchedules();
  q.run(`UPDATE schedules SET next_run_at = ?`, new Date(0).toISOString());
  const n = tick();
  assert.equal(n, 8);
  assert.equal(tick(), 0);
  const s = (await app.inject({ url: '/api/schedules', headers: H() })).json();
  assert.equal(s.items.length, 8);
  const p = await app.inject({ method: 'PATCH', url: '/api/schedules/discover', headers: H(), payload: { enabled: false, interval_seconds: 7200 } });
  assert.equal(p.statusCode, 200);
  assert.equal((await app.inject({ method: 'PATCH', url: '/api/schedules/discover', headers: H(), payload: { interval_seconds: 5 } })).statusCode, 400);
});

test('integraciones: valida formatos de credenciales', async () => {
  const r = await app.inject({ method: 'POST', url: '/api/integrations/anthropic', headers: H(), payload: { api_key: 'nope' } });
  assert.equal(r.statusCode, 400);
  const ok = await app.inject({ method: 'POST', url: '/api/integrations/anthropic', headers: H(), payload: { api_key: 'sk-ant-api03-' + 'x'.repeat(40) } });
  assert.equal(ok.statusCode, 200);
  const st = (await app.inject({ url: '/api/integrations', headers: H() })).json();
  assert.equal(st.secrets['anthropic.api_key'].configured, true);
  assert.ok(!JSON.stringify(st).includes('xxxxxxxxxx'), 'nunca devuelve secretos');
});

test('SSE entrega eventos de actividad en directo', async () => {
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = app.server.address().port;
  const ctrl = new AbortController();
  const res = await fetch(`http://127.0.0.1:${port}/api/events`, { headers: { cookie }, signal: ctrl.signal });
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  const reader = res.body.getReader();
  setTimeout(() => logActivity({ action: 'Prueba SSE', status: 'ok' }), 50);
  let buf = '';
  while (!buf.includes('Prueba SSE')) { const { value } = await reader.read(); buf += new TextDecoder().decode(value); }
  assert.match(buf, /event: activity/);
  ctrl.abort();
});

test('detalle de oportunidad y 404', async () => {
  const c = await app.inject({ method: 'POST', url: '/api/opportunities', headers: H(), payload: { title: 'Paycheck tax withholding estimator', page_type: 'calculator', category: 'Payroll', country: 'US' } });
  assert.equal(c.statusCode, 200, c.body);
  const id = c.json().opportunity.id;
  const d = await app.inject({ url: `/api/opportunities/${id}`, headers: { cookie } });
  assert.equal(d.statusCode, 200);
  assert.equal(d.json().opportunity.title, 'Paycheck tax withholding estimator');
  assert.ok(Array.isArray(d.json().opportunity.sources) && Array.isArray(d.json().usage));
  assert.equal((await app.inject({ url: '/api/opportunities/999999', headers: { cookie } })).statusCode, 404);
});

test('asistente: estado de pasos, ruta de publicación por defecto y autorización TLS para Caddy', async () => {
  const st = await app.inject({ url: '/api/setup/status', headers: { cookie } });
  assert.equal(st.statusCode, 200);
  const ids = st.json().steps.map(s => s.id);
  assert.deepEqual(ids, ['security', 'ai', 'domain', 'google', 'link', 'adsense', 'finish']);
  assert.equal(st.json().complete, false);
  assert.equal(st.json().steps.find(s => s.id === 'google').done, false);

  // Sin destino explícito, el dominio se publica en SITES_ROOT/<dominio> (servido por Caddy).
  const r = await app.inject({ method: 'POST', url: '/api/domains', headers: H(), payload: { hostname: 'nuevo-sitio.com' } });
  assert.equal(r.statusCode, 200, r.body);
  const d = (await app.inject({ url: '/api/domains', headers: { cookie } })).json().items.find(x => x.hostname === 'nuevo-sitio.com');
  assert.deepEqual(d.publish_target, { type: 'localfs', path: '/var/www/sites/nuevo-sitio.com' });

  // Caddy pregunta sin sesión; sólo dominios dados de alta (también con www.).
  assert.equal((await app.inject({ url: '/api/tls/ask?domain=nuevo-sitio.com' })).statusCode, 200);
  assert.equal((await app.inject({ url: '/api/tls/ask?domain=www.nuevo-sitio.com' })).statusCode, 200);
  assert.equal((await app.inject({ url: '/api/tls/ask?domain=ajeno.com' })).statusCode, 404);
  assert.equal((await app.inject({ url: '/api/setup/status' })).statusCode, 401, 'el estado del asistente exige sesión');

  const fin = await app.inject({ method: 'POST', url: '/api/setup/complete', headers: H() });
  assert.equal(fin.json().steps.find(s => s.id === 'finish').done, true);
  assert.ok(q.get(`SELECT 1 FROM tasks WHERE kind='sync.ga4'`), 'primera sincronización encolada');
});

test('el panel se puede instalar como app (manifiesto, iconos y service worker)', async () => {
  const m = await app.inject({ url: '/manifest.webmanifest' });
  assert.equal(m.statusCode, 200);
  assert.match(m.headers['content-type'], /application\/manifest\+json/);
  const man = JSON.parse(m.body);
  assert.equal(man.display, 'standalone');
  for (const i of man.icons) assert.equal((await app.inject({ url: i.src })).statusCode, 200, i.src);
  const sw = await app.inject({ url: '/sw.js' });
  assert.equal(sw.statusCode, 200);
  assert.equal(sw.headers['cache-control'], 'no-cache');
  assert.match((await app.inject({ url: '/' })).body, /rel="manifest"/);
});

test('un tema descartado se puede mandar a producción a mano', async () => {
  const { createOpportunity } = await import('../src/engine/opportunities.js');
  const { q } = await import('../src/db/index.js');
  const r = createOpportunity({ title: 'Calculadora de propinas para grupos', page_type: 'calculator', category: 'Finanzas personales' });
  assert.ok(r.opportunity, r.skipped);
  q.run(`UPDATE opportunities SET status='discarded', status_reason='Investigación: no_go — hay competencia' WHERE id=?`, r.opportunity.id);
  const res = await app.inject({ method: 'POST', url: `/api/opportunities/${r.opportunity.id}/produce`, headers: H() });
  assert.equal(res.statusCode, 200, res.body);
  assert.ok(res.json().production.id);
  assert.equal(q.get('SELECT status FROM opportunities WHERE id=?', r.opportunity.id).status, 'queued');
});
