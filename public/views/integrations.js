// Integraciones: Anthropic, Google (OAuth / cuenta de servicio), SSH de Hostinger y sincronizaciones.
import { get, post, del } from '../lib/api.js';
import { h, fmtDateTime, ago, action, toast, table } from '../lib/ui.js';

export default async function integrations(view) {
  const params = new URLSearchParams(location.search);
  if (params.get('oauth') === 'ok') toast('Cuenta de Google conectada', 'ok');
  if (params.get('oauth_error')) toast(`Error de OAuth: ${params.get('oauth_error')}`, 'err');

  async function load() {
    const i = await get('/api/integrations');
    const sec = (n) => (i.secrets[n]?.configured ? i.secrets[n] : null);
    const status = (ok, txt) => `<span class="pill ${ok ? 'ok' : 'warn'}">${h(txt)}</span>`;
    const secretRow = (n) => sec(n) ? `<span class="tiny dim">Guardada ${fmtDateTime(sec(n).updated_at)} · <a href="#" data-del="${n}">eliminar</a></span>` : '';
    view.innerHTML = `
      ${!i.master_key ? '<div class="card section" style="border-color:rgba(239,68,68,.5)"><h2 class="err">MASTER_KEY no configurada</h2><p class="small">Defina la variable de entorno MASTER_KEY (32 bytes en base64 o hex) en el servidor para poder guardar credenciales cifradas (AES-256-GCM).</p></div>' : ''}
      <div class="cols-2 section">
        <div class="card"><h2>Inteligencia artificial (Anthropic) ${status(i.ai.ready, i.ai.ready ? 'Configurada' : 'Sin configurar')}</h2>
          <form class="row" id="f-ant"><input class="inp" type="password" name="api_key" placeholder="sk-ant-…" autocomplete="off" style="flex:1;min-width:220px"><button class="btn primary">Guardar</button><button class="btn" type="button" id="t-ant">Probar</button></form>
          <div style="margin-top:6px">${secretRow('anthropic.api_key')}</div><div class="tiny dim" id="r-ant"></div>
          <p class="tiny dim">Modelo: ${h(i.ai.model)}. La clave se guarda cifrada y nunca se devuelve al navegador.</p></div>
        <div class="card"><h2>Publicación en Hostinger (SSH) ${status(!!sec('hostinger.ssh_key'), sec('hostinger.ssh_key') ? 'Clave guardada' : 'Opcional')}</h2>
          <p class="small muted">Si el panel corre en el mismo VPS que sirve los sitios, use el destino <b>localfs</b> (sin SSH). Para publicar en otro servidor, guarde una clave privada y configure el destino <b>ssh</b> del dominio.</p>
          <form id="f-ssh"><textarea class="inp" name="key" rows="3" placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" style="width:100%"></textarea><button class="btn primary" style="margin-top:6px">Guardar clave</button></form>
          <div style="margin-top:6px">${secretRow('hostinger.ssh_key')}</div></div>
      </div>
      <div class="card section"><h2>Google (Analytics 4, Search Console, AdSense)</h2>
        <div class="cols-2">
          <div><h3>OAuth (necesario para AdSense) ${status(i.google.oauth_connected, i.google.oauth_connected ? 'Conectado' : 'No conectado')}</h3>
            <ol class="small muted" style="padding-left:18px;margin:0 0 8px"><li>En Google Cloud, cree un cliente OAuth “Aplicación web” y habilite las APIs Analytics Data, Search Console y AdSense Management.</li>
              <li>URI de redirección autorizada: <code>${h(i.google.redirect_uri)}</code></li><li>Guarde el client ID y secret y pulse Conectar.</li></ol>
            <form class="form" id="f-oc"><label>Client ID<input class="inp" name="client_id" placeholder="….apps.googleusercontent.com"></label><label>Client secret<input class="inp" type="password" name="client_secret" autocomplete="off"></label><div class="full row"><button class="btn">Guardar cliente</button>${sec('google.oauth_client') ? '<a class="btn primary" href="/api/integrations/google/oauth/start">Conectar con Google</a>' : ''}</div></form>
            <div class="tiny dim" style="margin-top:6px">${i.google.oauth_scopes.length ? `Permisos: ${i.google.oauth_scopes.map(s => h(s.split('/').pop())).join(', ')}` : ''} ${secretRow('google.oauth')}</div></div>
          <div><h3>Cuenta de servicio (GA4 y Search Console) ${status(!!i.google.service_account, i.google.service_account ? 'Configurada' : 'Opcional')}</h3>
            ${i.google.service_account ? `<p class="small">Email: <code>${h(i.google.service_account)}</code> — añádalo como usuario en GA4 y en Search Console.</p>` : ''}
            <form id="f-sa"><textarea class="inp" name="json" rows="4" placeholder="Pegue el JSON de la clave de la cuenta de servicio" style="width:100%"></textarea><button class="btn" style="margin-top:6px">Guardar</button></form>
            <div style="margin-top:6px">${secretRow('google.service_account')}</div></div>
        </div>
        <div class="row" style="margin-top:12px"><button class="btn" id="t-g">Probar acceso a Google</button><span class="small" id="r-g"></span></div></div>
      <div class="card section"><h2>Sincronizaciones</h2>${table([
        { label: 'Fuente', get: r => r[1] }, { label: 'Último éxito', get: r => i.syncs[r[0]]?.last_success ? `${fmtDateTime(i.syncs[r[0]].last_success)} (${ago(i.syncs[r[0]].last_success)})` : 'Nunca' },
        { label: 'Último intento', html: r => { const s = i.syncs[r[0]]; return s?.status ? `<span class="${s.status === 'ok' ? 'ok' : s.status === 'error' ? 'err' : 'dim'}">${h(s.status)}</span> ${s.error ? `<span class="tiny err">${h(s.error)}</span>` : ''}` : '—'; } },
        { label: '', html: r => `<button class="btn sm" data-sync="${r[2]}">Sincronizar ahora</button> <button class="btn sm" data-back="${r[2]}" title="Importar historial (hasta 480 días)">Importar historial</button>` },
      ], [['ga4', 'Google Analytics 4', 'ga4'], ['gsc', 'Search Console', 'gsc'], ['adsense', 'AdSense', 'adsense'], ['gsc_index', 'Indexación (URL Inspection)', 'index']])}</div>
      <div class="card"><h2>Dominios y propiedades</h2>${table([{ label: 'Dominio', key: 'hostname' }, { label: 'GA4 medición', get: d => d.ga4_measurement_id || '—' }, { label: 'GA4 propiedad', get: d => d.ga4_property_id || '—' }, { label: 'Search Console', get: d => d.gsc_site_url || '—' }, { label: 'AdSense', get: d => d.adsense_status }, { label: 'Publicación', get: d => d.publish_target?.type || '—' }], i.domains, { empty: 'Sin dominios' })}
        <p class="tiny dim">Pruebas en navegador headless: ${i.browser_tests ? '<span class="ok">disponibles</span>' : '<span class="warn">no disponibles (instale Playwright/Chromium en el servidor)</span>'}. Edite los dominios en Configuración → Dominios.</p></div>`;

    const form = (id, url, map = (b) => b, msg = 'Guardado') => { const f = view.querySelector(id); if (f) f.onsubmit = async (e) => { e.preventDefault(); await action(() => post(url, map(Object.fromEntries(new FormData(f)))), msg).then(load).catch(() => {}); }; };
    form('#f-ant', '/api/integrations/anthropic');
    form('#f-ssh', '/api/integrations/ssh-key');
    form('#f-oc', '/api/integrations/google/oauth-client');
    form('#f-sa', '/api/integrations/google/service-account');
    view.querySelector('#t-ant').onclick = async () => { const r = await post('/api/integrations/anthropic/test'); view.querySelector('#r-ant').innerHTML = r.ok ? `<span class="ok">Conexión correcta (${(r.models || []).length} modelos accesibles)</span>` : `<span class="err">${h(r.error)}</span>`; };
    view.querySelector('#t-g').onclick = async () => { const r = await post('/api/integrations/google/test'); view.querySelector('#r-g').innerHTML = Object.entries(r).map(([k, v]) => `<span class="${v.ok ? 'ok' : 'err'}">${k}: ${h(v.detail)}</span>`).join(' · '); };
    view.querySelectorAll('[data-del]').forEach(a => a.onclick = async (e) => { e.preventDefault(); if (confirm('¿Eliminar esta credencial?')) { await action(() => del(`/api/integrations/secret/${a.dataset.del}`), 'Eliminada'); load(); } });
    view.querySelectorAll('[data-sync]').forEach(b => b.onclick = () => action(() => post(`/api/sync/${b.dataset.sync}`), 'Sincronización en cola'));
    view.querySelectorAll('[data-back]').forEach(b => b.onclick = () => action(() => post(`/api/sync/${b.dataset.back}`, { days: 480 }), 'Importación en cola'));
  }
  await load();
}
