// Configuración, dominios, tipos de página, IA, automatizaciones e integraciones.
import { q, nowIso, parseJson } from '../../db/index.js';
import { allSettings, setSetting, DEFAULT_SETTINGS, getSetting } from '../../lib/settings.js';
import { setSecret, deleteSecret, secretMeta, getSecretJson, hasMasterKey, randomToken } from '../../lib/crypto.js';
import { listPageTypes, setPageTypeEnabled } from '../../pagetypes/registry.js';
import { providerStatus, spend, testAnthropic } from '../../ai/provider.js';
import { runNow } from '../../scheduler/scheduler.js';
import { enqueue, queueStats } from '../../queue/queue.js';
import { targetFor } from '../../publish/targets/index.js';
import { oauthAuthUrl, oauthExchange, SCOPES, clearTokenCache, getAccessToken, gfetch } from '../../integrations/google-auth.js';
import { lastSync, lastSuccessfulSync } from '../../integrations/sync-util.js';
import { browserAvailable } from '../../quality/browser.js';
import { logActivity } from '../../lib/events.js';
import { config } from '../../config.js';
import path from 'node:path';
import { badRequest } from '../app.js';
import { rangeFromQuery } from '../../analytics/queries.js';

const SECRET_NAMES = ['anthropic.api_key', 'google.oauth_client', 'google.oauth', 'google.service_account', 'hostinger.ssh_key'];
const HOST_RE = /^(?=.{1,253}$)([a-z0-9](-?[a-z0-9])*\.)+[a-z]{2,63}$/;

function domainInput(b, existing = {}) {
  const d = { ...existing, ...b };
  if (!HOST_RE.test(String(d.hostname || '').toLowerCase())) throw badRequest('hostname inválido');
  d.hostname = d.hostname.toLowerCase();
  d.base_url = d.base_url || `https://${d.hostname}`;
  try { const u = new URL(d.base_url); if (u.protocol !== 'https:' && !config.isTest) throw new Error(); } catch { throw badRequest('base_url debe ser https://'); }
  if (d.ga4_measurement_id && !/^G-[A-Z0-9]+$/.test(d.ga4_measurement_id)) throw badRequest('ID de medición GA4 inválido (G-XXXX)');
  if (d.ga4_property_id && !/^\d+$/.test(String(d.ga4_property_id))) throw badRequest('ID de propiedad GA4 numérico');
  if (d.adsense_client_id && !/^ca-pub-\d{10,20}$/.test(d.adsense_client_id)) throw badRequest('ID de cliente AdSense inválido (ca-pub-…)');
  let t = typeof d.publish_target === 'string' ? parseJson(d.publish_target, {}) : d.publish_target || {};
  // Por defecto: carpeta local servida por Caddy/nginx en el mismo VPS.
  if (!t.type) t = { type: 'localfs', path: path.join(config.sitesRoot, d.hostname) };
  if (t.type === 'localfs' && !t.path) t.path = path.join(config.sitesRoot, d.hostname);
  if (t.type && !['localfs', 'ssh'].includes(t.type)) throw badRequest('Destino de publicación desconocido');
  d.publish_target = JSON.stringify(t);
  if (d.adsense_status && !['none', 'pending', 'approved', 'needs_attention', 'rejected'].includes(d.adsense_status)) throw badRequest('Estado AdSense inválido');
  return d;
}

const back = (req) => (req.cookies.wf_oauth_return === '/asistente' ? '/asistente' : '/integraciones');

export default async function (app) {
  // ---------- Ajustes ----------
  app.get('/api/settings', async () => ({ settings: allSettings(), defaults: DEFAULT_SETTINGS }));
  app.patch('/api/settings', async (req) => {
    for (const [k, v] of Object.entries(req.body || {})) {
      if (!(k in DEFAULT_SETTINGS)) throw badRequest(`Ajuste desconocido: ${k}`);
      const def = DEFAULT_SETTINGS[k];
      if (def !== null && typeof def !== typeof v) throw badRequest(`Tipo inválido para ${k}`);
      if (typeof v === 'number' && (!Number.isFinite(v) || v < 0)) throw badRequest(`Valor inválido para ${k}`);
      if (k === 'factory.approval_mode' && !['manual', 'auto'].includes(v)) throw badRequest('approval_mode: manual | auto');
      setSetting(k, v);
    }
    logActivity({ action: 'Configuración actualizada', label: Object.keys(req.body || {}).join(', '), status: 'info' });
    return { settings: allSettings() };
  });

  // ---------- Dominios ----------
  app.get('/api/domains', async () => ({ items: q.all(`SELECT d.*, (SELECT COUNT(*) FROM pages p WHERE p.domain_id=d.id AND p.status='published') pages FROM domains d ORDER BY id`).map(d => ({ ...d, publish_target: parseJson(d.publish_target, {}) })) }));
  app.post('/api/domains', async (req) => {
    const d = domainInput(req.body || {});
    if (q.get('SELECT 1 FROM domains WHERE hostname = ?', d.hostname)) throw badRequest('El dominio ya existe');
    const id = q.run(`INSERT INTO domains (hostname, base_url, site_name, default_language, default_country, publish_target, adsense_status, adsense_status_source, adsense_client_id, ga4_measurement_id, ga4_property_id, gsc_site_url, contact_email)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, d.hostname, d.base_url, d.site_name || d.hostname, d.default_language || 'en', (d.default_country || 'US').toUpperCase(), d.publish_target,
      d.adsense_status || 'none', d.adsense_status ? 'manual' : null, d.adsense_client_id || null, d.ga4_measurement_id || null, d.ga4_property_id || null, d.gsc_site_url || null, d.contact_email || null).lastInsertRowid;
    return { id: Number(id) };
  });
  app.patch('/api/domains/:id', async (req) => {
    const cur = q.get('SELECT * FROM domains WHERE id = ?', Number(req.params.id));
    if (!cur) throw badRequest('Dominio inexistente');
    const d = domainInput(req.body || {}, cur);
    const statusSource = req.body?.adsense_status && req.body.adsense_status !== cur.adsense_status ? 'manual' : cur.adsense_status_source;
    q.run(`UPDATE domains SET hostname=?, base_url=?, site_name=?, status=?, default_language=?, default_country=?, publish_target=?, adsense_status=?, adsense_status_source=?, adsense_client_id=?, ga4_measurement_id=?, ga4_property_id=?, gsc_site_url=?, contact_email=?, updated_at=? WHERE id=?`,
      d.hostname, d.base_url, d.site_name, d.status === 'paused' ? 'paused' : 'active', d.default_language, d.default_country.toUpperCase(), d.publish_target, d.adsense_status, statusSource, d.adsense_client_id || null, d.ga4_measurement_id || null, d.ga4_property_id || null, d.gsc_site_url || null, d.contact_email || null, nowIso(), cur.id);
    // Con otro idioma, los temas pendientes ya no sirven: buscar temas nuevos en el idioma del dominio.
    if (d.default_language !== cur.default_language && providerStatus().ready) enqueue('engine.discover', {}, { priority: 80, dedupeKey: 'sched:discover' });
    return { ok: true };
  });
  app.post('/api/domains/:id/test-target', async (req) => {
    const d = q.get('SELECT * FROM domains WHERE id = ?', Number(req.params.id));
    if (!d) throw badRequest('Dominio inexistente');
    try { return await targetFor(d).check(); } catch (e) { return { ok: false, detail: e.message }; }
  });

  // ---------- Tipos de página ----------
  app.get('/api/page-types', async () => ({ items: listPageTypes() }));
  app.patch('/api/page-types/:type', async (req) => { try { setPageTypeEnabled(req.params.type, !!req.body?.enabled); } catch (e) { throw badRequest(e.message); } return { items: listPageTypes() }; });

  // ---------- IA ----------
  app.get('/api/ai/status', async () => ({ provider: providerStatus(), spend: spend(), pricing: getSetting('ai.pricing'), model: getSetting('ai.model') }));
  app.get('/api/ai/usage', async (req) => {
    const r = rangeFromQuery(req.query);
    const w = `substr(ts,1,10) BETWEEN ? AND ?`;
    return {
      range: r, kind: 'estimated', note: 'Costo calculado con tokens registrados × tarifas configuradas',
      daily: q.all(`SELECT substr(ts,1,10) date, SUM(cost_usd) cost, SUM(input_tokens) input_tokens, SUM(output_tokens) output_tokens, COUNT(*) calls FROM api_usage WHERE ${w} GROUP BY date ORDER BY date`, r.start, r.end),
      by_operation: q.all(`SELECT operation, model, COUNT(*) calls, SUM(cost_usd) cost, SUM(input_tokens) input_tokens, SUM(output_tokens) output_tokens, SUM(web_searches) web_searches, SUM(1-ok) errors FROM api_usage WHERE ${w} GROUP BY operation, model ORDER BY cost DESC`, r.start, r.end),
      recent: q.all(`SELECT * FROM api_usage ORDER BY id DESC LIMIT 50`),
    };
  });

  // ---------- Automatizaciones / cola ----------
  app.get('/api/schedules', async () => ({ items: q.all('SELECT * FROM schedules ORDER BY name'), auto_mode: getSetting('factory.auto_mode') }));
  app.patch('/api/schedules/:name', async (req) => {
    const s = q.get('SELECT * FROM schedules WHERE name = ?', req.params.name);
    if (!s) throw badRequest('Automatización inexistente');
    const enabled = req.body?.enabled ?? !!s.enabled;
    const interval = Number(req.body?.interval_seconds ?? s.interval_seconds);
    if (!(interval >= 60)) throw badRequest('Intervalo mínimo: 60 s');
    q.run('UPDATE schedules SET enabled = ?, interval_seconds = ? WHERE name = ?', enabled ? 1 : 0, interval, s.name);
    return { ok: true };
  });
  app.post('/api/schedules/:name/run', async (req) => { try { return { task: runNow(req.params.name) }; } catch (e) { throw badRequest(e.message); } });
  app.get('/api/queue', async () => ({
    stats: queueStats(),
    recent: q.all(`SELECT id, kind, status, priority, attempts, max_attempts, run_at, last_error, created_at, finished_at FROM tasks ORDER BY id DESC LIMIT 100`),
  }));
  app.post('/api/tasks/:id/retry', async (req) => {
    const t = q.get('SELECT * FROM tasks WHERE id = ?', Number(req.params.id));
    if (!t || t.status !== 'dead') throw badRequest('Sólo tareas fallidas');
    return { task: enqueue(t.kind, parseJson(t.payload, {}), { priority: t.priority, maxAttempts: t.max_attempts }) };
  });

  // ---------- Integraciones ----------
  app.get('/api/integrations', async () => {
    const secrets = Object.fromEntries(SECRET_NAMES.map(n => [n, secretMeta(n)]));
    const oauth = (() => { try { return getSecretJson('google.oauth'); } catch { return null; } })();
    const sa = (() => { try { return getSecretJson('google.service_account'); } catch { return null; } })();
    return {
      master_key: hasMasterKey(), secrets, ai: providerStatus(),
      google: { oauth_connected: !!oauth?.refresh_token, oauth_scopes: oauth?.scopes || [], service_account: sa?.client_email || null, redirect_uri: `${config.publicUrl}/api/integrations/google/oauth/callback` },
      syncs: Object.fromEntries(['ga4', 'gsc', 'adsense', 'gsc_index'].map(s => [s, { ...(lastSync(s) || {}), last_success: lastSuccessfulSync(s)?.finished_at || null }])),
      domains: q.all('SELECT id, hostname, ga4_measurement_id, ga4_property_id, gsc_site_url, adsense_status, adsense_client_id, publish_target FROM domains').map(d => ({ ...d, publish_target: parseJson(d.publish_target, {}) })),
      browser_tests: await browserAvailable(),
    };
  });
  const requireKey = () => { if (!hasMasterKey()) throw badRequest('Configure MASTER_KEY en el servidor antes de guardar credenciales'); };
  app.post('/api/integrations/anthropic', async (req) => {
    requireKey();
    const key = String(req.body?.api_key || '').trim();
    if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) throw badRequest('Formato de API key de Anthropic inválido');
    setSecret('anthropic.api_key', key);
    return { ok: true };
  });
  app.post('/api/integrations/anthropic/test', async () => { try { return await testAnthropic(); } catch (e) { return { ok: false, error: e.message }; } });
  app.post('/api/integrations/google/service-account', async (req) => {
    requireKey();
    let sa = req.body?.json; if (typeof sa === 'string') { try { sa = JSON.parse(sa); } catch { throw badRequest('JSON inválido'); } }
    if (sa?.type !== 'service_account' || !sa.private_key || !sa.client_email) throw badRequest('No es una clave de cuenta de servicio de Google');
    setSecret('google.service_account', JSON.stringify({ client_email: sa.client_email, private_key: sa.private_key, project_id: sa.project_id }));
    clearTokenCache();
    return { ok: true, client_email: sa.client_email, note: 'Añada este email como usuario en GA4 (Lector) y en Search Console (Propietario para enviar sitemaps)' };
  });
  app.post('/api/integrations/google/oauth-client', async (req) => {
    requireKey();
    const { client_id, client_secret } = req.body || {};
    if (!/\.apps\.googleusercontent\.com$/.test(client_id || '') || !client_secret) throw badRequest('Client ID / secret de OAuth inválidos');
    setSecret('google.oauth_client', JSON.stringify({ client_id, client_secret }));
    return { ok: true };
  });
  app.get('/api/integrations/google/oauth/start', async (req, reply) => {
    const c = getSecretJson('google.oauth_client');
    if (!c) throw badRequest('Guarde primero el OAuth client ID y secret');
    const state = randomToken(16);
    reply.setCookie('wf_oauth_return', req.query.return === 'asistente' ? '/asistente' : '/integraciones', { path: '/api/integrations/google/oauth', httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, maxAge: 600 });
    reply.setCookie('wf_oauth_state', state, { path: '/api/integrations/google/oauth', httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, maxAge: 600 });
    return reply.redirect(oauthAuthUrl({ clientId: c.client_id, redirectUri: `${config.publicUrl}/api/integrations/google/oauth/callback`, state }));
  });
  app.get('/api/integrations/google/oauth/callback', async (req, reply) => {
    if (!req.query.state || req.query.state !== req.cookies.wf_oauth_state) return reply.code(400).type('text/html').send('Estado OAuth inválido. Vuelva a intentarlo desde el panel.');
    if (req.query.error) return reply.redirect(`${back(req)}?oauth_error=${encodeURIComponent(req.query.error)}`);
    const c = getSecretJson('google.oauth_client');
    let tok;
    try { tok = await oauthExchange({ clientId: c.client_id, clientSecret: c.client_secret, code: String(req.query.code || ''), redirectUri: `${config.publicUrl}/api/integrations/google/oauth/callback` }); } catch (e) { return reply.redirect(`${back(req)}?oauth_error=${encodeURIComponent(e.message.slice(0, 200))}`); }
    if (!tok.refresh_token) return reply.redirect(`${back(req)}?oauth_error=no_refresh_token`);
    setSecret('google.oauth', JSON.stringify({ client_id: c.client_id, client_secret: c.client_secret, refresh_token: tok.refresh_token, scopes: String(tok.scope || '').split(' '), connected_at: nowIso() }));
    clearTokenCache();
    logActivity({ action: 'Cuenta Google conectada', label: String(tok.scope || ''), status: 'ok' });
    return reply.redirect(`${back(req)}?oauth=ok`);
  });
  app.post('/api/integrations/google/test', async () => {
    const out = {};
    for (const [k, scope] of Object.entries(SCOPES)) {
      try {
        await getAccessToken(scope);
        if (k === 'gsc') { const j = await gfetch(scope, 'https://www.googleapis.com/webmasters/v3/sites'); out[k] = { ok: true, detail: `${(j.siteEntry || []).length} propiedades accesibles` }; }
        else if (k === 'adsense') { const j = await gfetch(scope, 'https://adsense.googleapis.com/v2/accounts'); out[k] = { ok: true, detail: `${(j.accounts || []).length} cuentas` }; }
        else { const j = await gfetch(scope, 'https://analyticsadmin.googleapis.com/v1beta/accountSummaries').catch(e => ({ error: e.message })); out[k] = j.error ? { ok: true, detail: 'Token válido (Admin API no habilitada para listar propiedades)' } : { ok: true, detail: `${(j.accountSummaries || []).length} cuentas` }; }
      } catch (e) { out[k] = { ok: false, detail: e.message }; }
    }
    return out;
  });
  app.post('/api/integrations/ssh-key', async (req) => {
    requireKey();
    const key = String(req.body?.key || '');
    if (!/-----BEGIN (OPENSSH|RSA|EC) PRIVATE KEY-----/.test(key)) throw badRequest('Clave privada SSH inválida');
    setSecret(req.body?.name && /^[a-z0-9._-]+$/.test(req.body.name) ? req.body.name : 'hostinger.ssh_key', key);
    return { ok: true };
  });
  app.delete('/api/integrations/secret/:name', async (req) => {
    if (!SECRET_NAMES.includes(req.params.name)) throw badRequest('Credencial desconocida');
    deleteSecret(req.params.name); clearTokenCache();
    return { ok: true };
  });
  app.post('/api/sync/:source', async (req) => {
    const kinds = { ga4: 'sync.ga4', gsc: 'sync.gsc', adsense: 'sync.adsense', index: 'sync.index' };
    const k = kinds[req.params.source]; if (!k) throw badRequest('Fuente desconocida');
    const payload = {}; if (req.body?.days) payload.days = Math.min(Number(req.body.days), 480);
    return { task: enqueue(k, payload, { priority: 80, dedupeKey: `sched:sync-${req.params.source === 'index' ? 'index' : req.params.source}` }) };
  });
}
