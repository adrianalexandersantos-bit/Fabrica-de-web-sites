// Asistente de puesta en marcha: estado de cada paso, descubrimiento de cuentas de
// Google (GA4, Search Console, AdSense), comprobación de DNS/HTTPS de los dominios y
// autorización de certificados bajo demanda para Caddy.
import dns from 'node:dns/promises';
import { q, parseJson } from '../../db/index.js';
import { getSetting, setSetting } from '../../lib/settings.js';
import { hasMasterKey, getSecretJson } from '../../lib/crypto.js';
import { providerStatus } from '../../ai/provider.js';
import { gfetch, SCOPES } from '../../integrations/google-auth.js';
import { getAccount } from '../../integrations/adsense.js';
import { targetFor } from '../../publish/targets/index.js';
import { getDomain, rebuildSite } from '../../publish/publisher.js';
import { enqueue } from '../../queue/queue.js';
import { logActivity } from '../../lib/events.js';
import { config } from '../../config.js';
import { badRequest } from '../app.js';

const safeJson = (name) => { try { return getSecretJson(name); } catch { return null; } };
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } };
const bare = (h) => String(h || '').toLowerCase().replace(/^www\./, '');

export function setupStatus({ https = false } = {}) {
  const domains = q.all('SELECT * FROM domains').map(d => ({ ...d, publish_target: parseJson(d.publish_target, {}) }));
  const oauth = safeJson('google.oauth'), sa = safeJson('google.service_account');
  const steps = [
    { id: 'security', label: 'Cuenta y seguridad', done: hasMasterKey() && https, detail: { master_key: hasMasterKey(), https } },
    { id: 'ai', label: 'Claude (inteligencia artificial)', done: providerStatus().ready, detail: { model: getSetting('ai.model') } },
    { id: 'domain', label: 'Dominio para sus páginas', done: domains.some(d => d.publish_target?.type), detail: { domains: domains.length } },
    { id: 'google', label: 'Conectar Google', done: !!oauth?.refresh_token, detail: { oauth_client: !!safeJson('google.oauth_client'), oauth: !!oauth?.refresh_token, service_account: sa?.client_email || null } },
    { id: 'link', label: 'Analytics y Search Console', done: domains.some(d => d.ga4_property_id && d.ga4_measurement_id && d.gsc_site_url) },
    { id: 'adsense', label: 'Google AdSense', optional: true, done: domains.some(d => d.adsense_client_id), detail: { approved: domains.some(d => d.adsense_status === 'approved') } },
    { id: 'finish', label: 'Presupuesto y arranque', done: !!getSetting('setup.completed') },
  ];
  return { steps, complete: steps.every(s => s.done || s.optional), public_ip: config.publicIp || null, sites_root: config.sitesRoot, panel_url: config.publicUrl };
}

/** Lista lo que la cuenta de Google conectada puede ver, y sugiere la asignación por dominio. */
export async function discoverGoogle() {
  const out = { ga4: { properties: [] }, gsc: { sites: [] }, adsense: { account: null, clients: [], sites: [] } };
  try {
    const j = await gfetch(SCOPES.ga4, 'https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200');
    const props = (j.accountSummaries || []).flatMap(a => (a.propertySummaries || []).map(p => ({ id: p.property.split('/')[1], name: p.displayName, account: a.displayName })));
    for (const p of props.slice(0, 60)) {
      try {
        const s = await gfetch(SCOPES.ga4, `https://analyticsadmin.googleapis.com/v1beta/properties/${p.id}/dataStreams`);
        p.streams = (s.dataStreams || []).filter(x => x.webStreamData).map(x => ({ measurement_id: x.webStreamData.measurementId, uri: x.webStreamData.defaultUri || '' }));
      } catch { p.streams = []; }
    }
    out.ga4.properties = props;
  } catch (e) { out.ga4.error = e.message; }
  try {
    const j = await gfetch(SCOPES.gsc, 'https://www.googleapis.com/webmasters/v3/sites');
    out.gsc.sites = (j.siteEntry || []).map(s => ({ url: s.siteUrl, permission: s.permissionLevel }));
  } catch (e) { out.gsc.error = e.message; }
  try {
    const acc = await getAccount();
    out.adsense.account = { name: acc.name, display: acc.displayName, state: acc.state };
    const c = await gfetch(SCOPES.adsense, `https://adsense.googleapis.com/v2/${acc.name}/adclients`);
    out.adsense.clients = (c.adClients || []).map(x => ({ id: x.reportingDimensionId, product: x.productCode, state: x.state }));
    const s = await gfetch(SCOPES.adsense, `https://adsense.googleapis.com/v2/${acc.name}/sites`).catch(() => ({}));
    out.adsense.sites = (s.sites || []).map(x => ({ domain: x.domain, state: x.state }));
  } catch (e) { out.adsense.error = e.message; }

  const afc = out.adsense.clients.find(c => c.product === 'AFC') || out.adsense.clients[0];
  out.suggestions = q.all('SELECT id, hostname FROM domains').map(d => {
    const h = bare(d.hostname);
    let ga = null;
    for (const p of out.ga4.properties) for (const st of p.streams || []) if (hostOf(st.uri) === h) ga = { property_id: p.id, measurement_id: st.measurement_id };
    const gsc = out.gsc.sites.find(s => s.url === `sc-domain:${h}` || s.url === `sc-domain:${h.split('.').slice(-2).join('.')}` || hostOf(s.url) === h);
    return { domain_id: d.id, hostname: d.hostname, ga4_property_id: ga?.property_id || null, ga4_measurement_id: ga?.measurement_id || null, gsc_site_url: gsc?.url || null, adsense_client_id: afc?.id || null,
      adsense_site_state: out.adsense.sites.find(s => bare(s.domain) === h)?.state || null };
  });
  return out;
}

async function checkDomain(d) {
  const res = { dns: null, https: null, target: null };
  try {
    const ips = await dns.resolve4(d.hostname);
    const ok = config.publicIp ? ips.includes(config.publicIp) : ips.length > 0;
    res.dns = { ok, detail: ok ? `${d.hostname} → ${ips.join(', ')}` : `${d.hostname} apunta a ${ips.join(', ')}; debe apuntar a ${config.publicIp}` };
  } catch (e) { res.dns = { ok: false, detail: `El dominio aún no resuelve (${e.code || e.message}). Cree el registro A y espere la propagación.` }; }
  try { res.target = await targetFor(d).check(); } catch (e) { res.target = { ok: false, detail: e.message }; }
  if (res.target.ok) { try { await rebuildSite(getDomain(d.id)); } catch (e) { res.target = { ok: false, detail: `Escritura correcta pero no se pudo generar el sitio: ${e.message}` }; } }
  if (res.dns.ok) {
    try {
      const r = await fetch(`${d.base_url.replace(/\/$/, '')}/`, { signal: AbortSignal.timeout(15000), redirect: 'follow' });
      res.https = { ok: r.ok, detail: r.ok ? `${d.base_url} responde (HTTP ${r.status}) con certificado válido` : `${d.base_url} respondió HTTP ${r.status}` };
    } catch (e) { res.https = { ok: false, detail: `Todavía no responde por HTTPS (${e.cause?.code || e.message}). El certificado se emite automáticamente en el primer acceso; reintente en un minuto.` }; }
  } else res.https = { ok: false, detail: 'Pendiente del DNS' };
  return { ...res, ok: res.dns.ok && res.https.ok && res.target.ok };
}

export default async function (app) {
  app.get('/api/setup/status', async (req) => setupStatus({ https: req.protocol === 'https' || config.isTest }));

  app.get('/api/integrations/google/discover', async () => discoverGoogle());

  app.post('/api/domains/:id/check', async (req) => {
    const d = q.get('SELECT * FROM domains WHERE id = ?', Number(req.params.id));
    if (!d) throw badRequest('Dominio inexistente');
    return checkDomain(d);
  });

  app.post('/api/setup/complete', async () => {
    setSetting('setup.completed', true);
    logActivity({ action: 'Asistente de configuración completado', status: 'ok' });
    // Primera sincronización e investigación de nichos.
    for (const [k, key] of [['sync.ga4', 'sched:sync-ga4'], ['sync.gsc', 'sched:sync-gsc'], ['sync.adsense', 'sched:sync-adsense']]) enqueue(k, { days: 90 }, { priority: 70, dedupeKey: key });
    if (providerStatus().ready) enqueue('engine.discover', {}, { priority: 70, dedupeKey: 'sched:discover' });
    return setupStatus({ https: true });
  });

  // Caddy (on_demand_tls) pregunta aquí antes de emitir un certificado: sólo para dominios dados de alta.
  app.get('/api/tls/ask', async (req, reply) => {
    const h = bare(req.query.domain);
    const ok = h && q.get(`SELECT 1 FROM domains WHERE lower(hostname) IN (?, ?)`, h, `www.${h}`);
    return reply.code(ok ? 200 : 404).send(ok ? 'ok' : 'no');
  });
}
