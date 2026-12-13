// Asistente de puesta en marcha: guía paso a paso para conectar Claude, el dominio,
// Google (Analytics, Search Console) y AdSense, y arrancar la fábrica.
import { get, post, patch } from '../lib/api.js';
import { h, action, toast } from '../lib/ui.js';

export const MODELS = [
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5 (recomendado para empezar)', note: 'el más económico: unos 0,05–0,15 USD por página. Calidad correcta y más sencilla.' },
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', note: 'equilibrado: unos 0,20–0,60 USD por página. Muy buena calidad.' },
  { id: 'claude-opus-5-5', name: 'Opus 5.5', note: 'la mejor calidad: unos 0,40–1,20 USD por página.' },
];
const ORDER = ['security', 'ai', 'domain', 'google', 'link', 'adsense', 'finish'];
const ext = (url, label) => `<a href="${h(url)}" target="_blank" rel="noopener noreferrer">${h(label)} ↗</a>`;
const copyBox = (value) => `<span class="copy"><code>${h(value)}</code><button type="button" class="btn sm" data-copy="${h(value)}">Copiar</button></span>`;
const res = (r) => r ? `<div class="${r.ok ? 'ok' : 'err'} small">${r.ok ? '✔' : '✘'} ${h(r.detail || '')}</div>` : '';

export default async function wizard(view, { navigate }) {
  const params = new URLSearchParams(location.search);
  if (params.get('oauth') === 'ok') toast('Cuenta de Google conectada', 'ok');
  if (params.get('oauth_error')) toast(`Google: ${params.get('oauth_error')}`, 'err');
  let status, current = params.get('paso') || (params.get('oauth') || params.get('oauth_error') ? 'google' : null);
  let discovery = null;

  async function refresh(goNext = false) {
    status = await get('/api/setup/status');
    if (!current || goNext) current = (status.steps.find(s => !s.done && !s.optional) || status.steps.at(-1)).id;
    draw();
  }
  const go = (id) => { current = id; history.replaceState({}, '', `/asistente?paso=${id}`); draw(); };
  const next = () => go(ORDER[Math.min(ORDER.indexOf(current) + 1, ORDER.length - 1)]);

  function draw() {
    const i = ORDER.indexOf(current);
    view.innerHTML = `<div class="wizard">
      <aside class="card steps">${status.steps.map((s, n) => `<button class="wstep ${s.id === current ? 'cur' : ''} ${s.done ? 'done' : ''}" data-go="${s.id}">
        <span class="num">${s.done ? '✓' : n + 1}</span><span>${h(s.label)}${s.optional ? ' <span class="tiny dim">(opcional)</span>' : ''}</span></button>`).join('')}
        <div class="tiny dim" style="padding:10px 4px 0">${status.steps.filter(s => s.done).length} de ${status.steps.length} pasos completados</div></aside>
      <section class="card body" id="w-body"></section></div>
      <div class="row" style="justify-content:space-between;margin-top:12px">
        <button class="btn" id="w-prev" ${i === 0 ? 'disabled' : ''}>← Anterior</button>
        ${current !== 'finish' ? '<button class="btn" id="w-next">Siguiente →</button>' : ''}</div>`;
    view.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
    view.querySelector('#w-prev').onclick = () => go(ORDER[Math.max(0, i - 1)]);
    const nx = view.querySelector('#w-next'); if (nx) nx.onclick = next;
    const body = view.querySelector('#w-body');
    STEPS[current](body, status.steps.find(s => s.id === current));
    body.querySelectorAll('[data-copy]').forEach(b => b.onclick = () => navigator.clipboard?.writeText(b.dataset.copy).then(() => toast('Copiado', 'ok')));
  }

  const STEPS = {
    async security(el, s) {
      const https = location.protocol === 'https:';
      el.innerHTML = `<h2>1. Cuenta y seguridad</h2>
        <p class="muted">Este panel es privado: no se indexa en Google ni muestra anuncios. Sus claves se guardan cifradas en el servidor.</p>
        <div class="checks">
          <div><span class="ok">✔</span> Cuenta de administrador creada</div>
          <div><span class="${s.detail.master_key ? 'ok' : 'err'}">${s.detail.master_key ? '✔' : '✘'}</span> Clave maestra de cifrado (MASTER_KEY) ${s.detail.master_key ? 'configurada' : '<b>no configurada</b>: vuelva a ejecutar el instalador o añádala al archivo .env y reinicie'}</div>
          <div><span class="${https ? 'ok' : 'warn'}">${https ? '✔' : '!'}</span> Conexión segura HTTPS ${https ? '' : '— el instalador la activa automáticamente con Caddy; si ve esta advertencia, abra el panel con https://'}</div>
        </div>
        <p class="small muted" style="margin-top:12px">Guarde una copia de la MASTER_KEY (archivo <code>/opt/webfactory-ai/.env</code>) en un lugar seguro: sin ella no se pueden recuperar las claves guardadas.</p>`;
    },

    async ai(el, s) {
      el.innerHTML = `<h2>2. Conectar Claude (la IA que investiga y construye las páginas)</h2>
        <ol class="guide">
          <li>Entre en ${ext('https://console.anthropic.com/settings/keys', 'Claude Console → API keys')} con su cuenta (o cree una).</li>
          <li>Añada saldo en ${ext('https://console.anthropic.com/settings/billing', 'Billing')}. Es obligatorio: la API se paga por uso, como una tarjeta prepago (la suscripción de claude.ai no incluye saldo de API). Para empezar bastan 5 USD. El panel nunca gasta más del presupuesto diario y mensual que fije en el último paso.</li>
          <li>Pulse <b>Create Key</b>, póngale un nombre (por ejemplo «WebFactory») y copie la clave (empieza por <code>sk-ant-</code>).</li>
          <li>Péguela aquí:</li></ol>
        <form class="row" id="f"><input class="inp" type="password" name="api_key" placeholder="sk-ant-…" autocomplete="off" style="flex:1;min-width:240px"><button class="btn primary">Guardar y probar</button></form>
        <div id="r" style="margin-top:8px">${s.done ? `<div class="ok small">✔ Claude está conectado.</div>` : ''}</div>
        <h3 style="margin-top:18px">Modelo de IA</h3>
        <p class="small muted">Puede cambiarlo cuando quiera en IA → Modelo. El gasto real por página aparece en la sección IA.</p>
        <div class="checks" id="models">${MODELS.map(m => `<label style="display:flex;gap:8px;align-items:flex-start;margin:6px 0"><input type="radio" name="model" value="${m.id}" ${m.id === s.detail.model ? 'checked' : ''}><span><b>${m.name}</b> — ${m.note}</span></label>`).join('')}</div>
        <div id="mr" class="small"></div>`;
      el.querySelectorAll('#models input').forEach(i => i.onchange = async () => {
        await action(() => patch('/api/settings', { 'ai.model': i.value }));
        s.detail.model = i.value;
        el.querySelector('#mr').innerHTML = `<span class="ok">✔ Modelo guardado: ${h(MODELS.find(m => m.id === i.value).name)}</span>`;
      });
      el.querySelector('#f').onsubmit = async (e) => {
        e.preventDefault();
        const key = new FormData(e.target).get('api_key').trim();
        if (key) await action(() => post('/api/integrations/anthropic', { api_key: key }));
        const r = await post('/api/integrations/anthropic/test');
        el.querySelector('#r').innerHTML = r.ok ? '<div class="ok small">✔ Conexión correcta con Claude.</div>' : `<div class="err small">✘ ${h(r.error)}</div>`;
        if (r.ok) { await refresh(); }
      };
    },

    async domain(el) {
      const { items } = await get('/api/domains');
      const ip = status.public_ip || 'la IP de su VPS';
      el.innerHTML = `<h2>3. Dominio donde se publicarán las páginas</h2>
        <p class="muted">Use un dominio o subdominio dedicado (por ejemplo <code>calculadoras-faciles.com</code> o <code>tools.su-dominio.com</code>). Las páginas se publican automáticamente en este servidor con HTTPS gratuito.</p>
        <ol class="guide">
          <li>En ${ext('https://hpanel.hostinger.com/domains', 'Hostinger → Dominios')}, abra su dominio → <b>DNS / Nameservers</b>.</li>
          <li>Cree (o edite) un registro <b>A</b> con nombre <code>@</code> (o el subdominio) apuntando a ${copyBox(ip)}</li>
          <li>Opcional: registro <b>CNAME</b> <code>www</code> → su dominio.</li>
          <li>Escríbalo abajo y pulse <b>Añadir</b>. Después pulse <b>Comprobar</b> (el DNS puede tardar de minutos a unas horas).</li></ol>
        <form class="form" id="f">
          <label>Dominio<input class="inp" name="hostname" required placeholder="calculadoras-faciles.com"></label>
          <label>Nombre del sitio<input class="inp" name="site_name" placeholder="Calculadoras Fáciles"></label>
          <label>Idioma de las páginas<select class="inp" name="default_language" required><option value="" selected disabled>Elija el idioma…</option><option value="es">Español</option><option value="en">Inglés</option><option value="pt">Portugués</option></select></label>
          <label>País objetivo<input class="inp" name="default_country" value="US" maxlength="2"></label>
          <label>Email de contacto (aparece en la página de contacto)<input class="inp" type="email" name="contact_email"></label>
          <div class="full"><button class="btn primary">Añadir dominio</button></div></form>
        <div id="list" style="margin-top:14px">${items.map(d => `<div class="card" style="margin-top:8px"><div class="row"><b>${h(d.hostname)}</b><span class="tiny dim">${h(d.publish_target?.path || '')}</span><span class="spacer" style="flex:1"></span><button class="btn sm" data-check="${d.id}">Comprobar</button></div><div id="c${d.id}"></div></div>`).join('')}</div>`;
      el.querySelector('#f').onsubmit = async (e) => {
        e.preventDefault();
        const b = Object.fromEntries(new FormData(e.target));
        b.hostname = b.hostname.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
        if (!b.site_name) b.site_name = b.hostname;
        if (!b.contact_email) delete b.contact_email;
        b.default_country = b.default_country.toUpperCase();
        const r = await action(() => post('/api/domains', b), 'Dominio añadido').catch(() => null);
        if (r) { if (!items.length) await patch('/api/settings', { 'factory.default_domain_id': r.id }).catch(() => {}); await refresh(); }
      };
      el.querySelectorAll('[data-check]').forEach(b => b.onclick = async () => {
        const box = el.querySelector(`#c${b.dataset.check}`); box.innerHTML = '<div class="small dim">Comprobando DNS, carpeta de publicación y HTTPS…</div>';
        const r = await post(`/api/domains/${b.dataset.check}/check`);
        box.innerHTML = `<div class="checks" style="margin-top:6px"><div><b class="small">DNS</b></div>${res(r.dns)}<div><b class="small">Publicación</b></div>${res(r.target)}<div><b class="small">HTTPS</b></div>${res(r.https)}</div>`;
      });
    },

    async google(el, s) {
      const redirect = `${(status.panel_url || location.origin).replace(/\/$/, "")}/api/integrations/google/oauth/callback`;
      el.innerHTML = `<h2>4. Conectar Google (Analytics, Search Console y AdSense)</h2>
        <p class="muted">Una sola conexión da acceso de lectura a sus estadísticas e ingresos. Se hace una vez y tarda unos 10 minutos. Use la misma cuenta de Google que tiene (o tendrá) AdSense.</p>
        ${s.done ? '<div class="ok" style="margin:8px 0">✔ Google está conectado. Puede pasar al siguiente paso.</div>' : ''}
        <ol class="guide">
          <li>Cree un proyecto en ${ext('https://console.cloud.google.com/projectcreate', 'Google Cloud')} (nombre: «WebFactory»).</li>
          <li>Active estas 4 APIs (botón <b>Habilitar</b> en cada una): ${ext('https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com', 'Analytics Data')} · ${ext('https://console.cloud.google.com/apis/library/analyticsadmin.googleapis.com', 'Analytics Admin')} · ${ext('https://console.cloud.google.com/apis/library/searchconsole.googleapis.com', 'Search Console')} · ${ext('https://console.cloud.google.com/apis/library/adsense.googleapis.com', 'AdSense Management')}</li>
          <li>En ${ext('https://console.cloud.google.com/auth/overview', 'Google Auth Platform')} pulse <b>Comenzar</b>: tipo de usuario <b>Externo</b>, su email como contacto. Después, en <b>Público</b>, pulse <b>Publicar aplicación</b> (si queda en «Prueba», Google desconecta el acceso cada 7 días).</li>
          <li>En ${ext('https://console.cloud.google.com/auth/clients', 'Clientes')} → <b>Crear cliente</b> → tipo <b>Aplicación web</b>. En <b>URI de redireccionamiento autorizados</b> añada:<br>${copyBox(redirect)}</li>
          <li>Copie el <b>ID de cliente</b> y el <b>Secreto</b> aquí:</li></ol>
        <form class="form" id="f"><label>ID de cliente<input class="inp" name="client_id" placeholder="….apps.googleusercontent.com" required></label><label>Secreto del cliente<input class="inp" type="password" name="client_secret" required autocomplete="off"></label>
          <div class="full"><button class="btn">Guardar</button></div></form>
        <div style="margin-top:12px">${s.detail.oauth_client ? `<a class="btn primary" href="/api/integrations/google/oauth/start?return=asistente">${s.done ? 'Volver a conectar' : 'Conectar con Google'}</a>
          <p class="tiny dim">Google mostrará «Google no ha verificado esta aplicación»: es normal porque la aplicación es suya. Pulse <b>Configuración avanzada → Ir a WebFactory</b> y acepte todos los permisos.</p>` : '<span class="small dim">Guarde primero el ID y el secreto para activar el botón «Conectar con Google».</span>'}</div>
        ${status.panel_url && !status.panel_url.startsWith(location.origin) ? `<p class="err small">Atención: la URL pública configurada (${h(status.panel_url)}) no coincide con la dirección actual (${h(location.origin)}). Corrija PANEL_PUBLIC_URL en el archivo .env.</p>` : ''}`;
      el.querySelector('#f').onsubmit = async (e) => {
        e.preventDefault();
        const r = await action(() => post('/api/integrations/google/oauth-client', Object.fromEntries(new FormData(e.target))), 'Cliente guardado').catch(() => null);
        if (r) refresh();
      };
    },

    async link(el) {
      const { items: domains } = await get('/api/domains');
      el.innerHTML = `<h2>5. Analytics y Search Console</h2>
        <ol class="guide">
          <li>En ${ext('https://analytics.google.com/analytics/web/#/a/p/admin', 'Google Analytics → Administrar')} cree una <b>propiedad</b> por dominio y un <b>flujo de datos Web</b> con la URL de su dominio.</li>
          <li>En ${ext('https://search.google.com/search-console/welcome', 'Search Console')} añada una propiedad de tipo <b>Dominio</b>. Google le dará un registro <b>TXT</b>: créelo en el DNS de Hostinger y pulse Verificar.</li>
          <li>Pulse <b>Buscar en mi cuenta</b>: el panel encontrará sus propiedades y las asignará a cada dominio.</li></ol>
        <button class="btn primary" id="disc">Buscar en mi cuenta de Google</button>
        <div id="out" style="margin-top:12px"></div>`;
      el.querySelector('#disc').onclick = async () => {
        el.querySelector('#out').innerHTML = '<div class="small dim">Consultando Google…</div>';
        discovery = await get('/api/integrations/google/discover').catch(e => ({ error: e.message }));
        if (discovery.error) { el.querySelector('#out').innerHTML = `<div class="err small">${h(discovery.error)}</div>`; return; }
        const props = discovery.ga4.properties.flatMap(p => (p.streams || []).map(st => ({ v: `${p.id}|${st.measurement_id}`, l: `${p.name} — ${st.measurement_id} (${st.uri || 'sin URL'})` })));
        el.querySelector('#out').innerHTML = `${discovery.ga4.error ? `<div class="err small">Analytics: ${h(discovery.ga4.error)}</div>` : ''}${discovery.gsc.error ? `<div class="err small">Search Console: ${h(discovery.gsc.error)}</div>` : ''}
          ${domains.map(d => { const sg = discovery.suggestions.find(x => x.domain_id === d.id) || {}; const cur = d.ga4_property_id ? `${d.ga4_property_id}|${d.ga4_measurement_id}` : sg.ga4_property_id ? `${sg.ga4_property_id}|${sg.ga4_measurement_id}` : '';
            const gsc = d.gsc_site_url || sg.gsc_site_url || '';
            return `<div class="card" style="margin-bottom:8px"><b>${h(d.hostname)}</b><form class="form" data-d="${d.id}" style="margin-top:8px">
              <label>Propiedad de Analytics<select class="inp" name="ga"><option value="">— Elegir —</option>${props.map(p => `<option value="${h(p.v)}" ${p.v === cur ? 'selected' : ''}>${h(p.l)}</option>`).join('')}</select></label>
              <label>Propiedad de Search Console<select class="inp" name="gsc"><option value="">— Elegir —</option>${discovery.gsc.sites.map(s => `<option ${s.url === gsc ? 'selected' : ''}>${h(s.url)}</option>`).join('')}</select></label>
              <div class="full"><button class="btn primary sm">Guardar</button></div></form></div>`; }).join('')}
          ${!props.length ? '<p class="warn small">No se encontraron propiedades de Analytics con flujo web. Créelas (paso 1) y vuelva a buscar.</p>' : ''}${!discovery.gsc.sites.length ? '<p class="warn small">No hay propiedades verificadas en Search Console todavía.</p>' : ''}`;
        el.querySelectorAll('form[data-d]').forEach(f => f.onsubmit = async (e) => {
          e.preventDefault();
          const b = Object.fromEntries(new FormData(f)); const [pid, mid] = (b.ga || '|').split('|');
          await action(() => patch(`/api/domains/${f.dataset.d}`, { ga4_property_id: pid || null, ga4_measurement_id: mid || null, gsc_site_url: b.gsc || null }), 'Guardado');
          await post(`/api/domains/${f.dataset.d}/rebuild`).catch(() => {});
          status = await get('/api/setup/status');
          el.closest('.wizard').querySelectorAll('.wstep').forEach((w, n) => w.classList.toggle('done', status.steps[n].done));
        });
      };
    },

    async adsense(el, s) {
      const { items: domains } = await get('/api/domains');
      el.innerHTML = `<h2>6. Google AdSense <span class="tiny dim">(opcional ahora; recomendado)</span></h2>
        <ol class="guide">
          <li>Cree o abra su cuenta en ${ext('https://adsense.google.com/start/', 'Google AdSense')} con la misma cuenta de Google conectada.</li>
          <li>En <b>Sitios → Nuevo sitio</b> añada cada dominio. Para verificarlo elija la opción <b>metaetiqueta</b>: el panel la incluye automáticamente en todas sus páginas en cuanto guarde aquí su ID de editor.</li>
          <li>Pulse <b>Solicitar revisión</b> en AdSense. Google revisa el sitio (de días a semanas) y conviene tener ya varias páginas útiles publicadas.</li>
          <li>El panel consulta el estado automáticamente. <b>Los anuncios solo se activan cuando Google aprueba el dominio.</b></li></ol>
        <button class="btn" id="disc">Buscar mi cuenta de AdSense</button><div id="acc" class="small" style="margin:8px 0"></div>
        ${domains.map(d => `<div class="card" style="margin-bottom:8px"><form class="row" data-d="${d.id}"><b style="min-width:180px">${h(d.hostname)}</b>
          <input class="inp" name="client" value="${h(d.adsense_client_id || '')}" placeholder="ca-pub-0000000000000000" style="flex:1;min-width:220px"><button class="btn primary sm">Guardar</button>
          <span class="pill">${h({ none: 'Sin solicitar', pending: 'En revisión', approved: 'Aprobado', needs_attention: 'Requiere atención', rejected: 'Rechazado' }[d.adsense_status] || d.adsense_status)}</span></form></div>`).join('')}
        ${s.done ? '<p class="ok small">✔ ID de AdSense guardado: la metaetiqueta de verificación ya está en su sitio.</p>' : ''}`;
      el.querySelector('#disc').onclick = async () => {
        const d = await get('/api/integrations/google/discover').catch(e => ({ adsense: { error: e.message } }));
        const a = d.adsense;
        if (a.error) { el.querySelector('#acc').innerHTML = `<span class="err">${h(a.error)}</span>`; return; }
        const client = a.clients.find(c => c.product === 'AFC') || a.clients[0];
        el.querySelector('#acc').innerHTML = `<span class="ok">✔ Cuenta ${h(a.account.display || a.account.name)} (${h(a.account.state || '')})</span>${client ? ` · ID de editor: <code>${h(client.id)}</code>` : ''}${a.sites.length ? ` · Sitios: ${a.sites.map(s2 => `${h(s2.domain)} (${h(s2.state)})`).join(', ')}` : ''}`;
        if (client) el.querySelectorAll('input[name=client]').forEach(i => { if (!i.value) i.value = client.id; });
      };
      el.querySelectorAll('form[data-d]').forEach(f => f.onsubmit = async (e) => {
        e.preventDefault();
        const v = new FormData(f).get('client').trim() || null;
        await action(() => patch(`/api/domains/${f.dataset.d}`, { adsense_client_id: v }), 'Guardado');
        await post(`/api/domains/${f.dataset.d}/rebuild`).catch(() => {});
        refresh();
      });
    },

    async finish(el) {
      const { settings: s } = await get('/api/settings');
      const pending = status.steps.filter(x => !x.done && !x.optional && x.id !== 'finish');
      el.innerHTML = `<h2>7. Presupuesto y arranque</h2>
        <p class="muted">Fije cuánto puede gastar la IA. La fábrica se detiene sola al llegar al límite y solo produce páginas cuando encuentra oportunidades de calidad suficiente.</p>
        <form class="form" id="f">
          <label>Presupuesto diario de IA (USD)<input class="inp" type="number" min="0" step="0.5" name="budget.daily_usd" value="${s['budget.daily_usd']}"></label>
          <label>Presupuesto mensual de IA (USD)<input class="inp" type="number" min="0" step="1" name="budget.monthly_usd" value="${s['budget.monthly_usd']}"></label>
          <label>Máximo de páginas por día<input class="inp" type="number" min="0" name="factory.max_pages_per_day" value="${s['factory.max_pages_per_day']}"></label>
          <label>Antes de publicar<select class="inp" name="factory.approval_mode"><option value="manual" ${s['factory.approval_mode'] === 'manual' ? 'selected' : ''}>Quiero revisar y aprobar cada página (recomendado al inicio)</option><option value="auto" ${s['factory.approval_mode'] === 'auto' ? 'selected' : ''}>Publicar automáticamente si supera todos los controles</option></select></label>
          <label class="row" style="flex-direction:row;align-items:center"><span class="switch"><input type="checkbox" name="factory.auto_mode" ${s['factory.auto_mode'] ? 'checked' : ''}><span></span></span> Activar el modo automático (busca nichos y produce sin intervención)</label>
          <div class="full">${pending.length ? `<p class="warn small">Faltan pasos: ${pending.map(p => h(p.label)).join(', ')}. Puede terminar igualmente y completarlos después.</p>` : ''}<button class="btn primary">Terminar y arrancar la fábrica</button></div></form>`;
      el.querySelector('#f').onsubmit = async (e) => {
        e.preventDefault();
        const f = e.target.elements;
        await action(() => patch('/api/settings', { 'budget.daily_usd': Number(f['budget.daily_usd'].value), 'budget.monthly_usd': Number(f['budget.monthly_usd'].value), 'factory.max_pages_per_day': Number(f['factory.max_pages_per_day'].value), 'factory.approval_mode': f['factory.approval_mode'].value, 'factory.auto_mode': f['factory.auto_mode'].checked }));
        await action(() => post('/api/setup/complete'), 'Listo: primera sincronización y búsqueda de nichos en marcha');
        navigate('/fabrica');
      };
    },
  };

  await refresh();
}
