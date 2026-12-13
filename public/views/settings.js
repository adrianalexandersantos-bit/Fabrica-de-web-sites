// Configuración: producción, calidad, presupuesto, dominios (destino de publicación, GA4, AdSense) y cuenta.
import { get, post, patch } from '../lib/api.js';
import { h, fmtN, table, action, toast } from '../lib/ui.js';

const GROUPS = {
  '': ['Producción', [
    ['factory.approval_mode', 'Aprobación antes de publicar', { options: [['manual', 'Manual (revisión humana)'], ['auto', 'Automática si supera todos los controles']] }],
    ['factory.max_pages_per_day', 'Máximo de páginas publicadas por día (0 = sin límite; no es una cuota mínima)'],
    ['factory.max_concurrent_productions', 'Producciones simultáneas'],
    ['factory.min_opportunity_score', 'Puntuación mínima de oportunidad (0–1)', { step: 0.01 }],
    ['factory.max_build_attempts', 'Intentos de construcción por página'],
    ['factory.exploration_share', 'Cuota de exploración de categorías nuevas (0–1)', { step: 0.05 }],
    ['workers.concurrency', 'Workers en paralelo (requiere reinicio)'],
    ['markets.primary_country', 'Mercado principal (ISO-2)'],
    ['markets.allow_international', 'Permitir expansión internacional'],
    ['optimization.min_age_days', 'Edad mínima antes de optimizar (días)'],
    ['optimization.low_value_impressions', 'Impresiones mínimas (28 d) para no considerarse de bajo valor'],
    ['optimization.auto_unpublish', 'Despublicar automáticamente páginas sin valor tras optimizar'],
    ['scoring.weights', 'Pesos de la puntuación de oportunidades', { json: true }],
  ]],
  calidad: ['Calidad', [
    ['quality.strictness', 'Exigencia del control de calidad', { options: [['flexible', 'Flexible: sólo bloquean seguridad, políticas de Google y duplicados; el resto avisa y usted decide'], ['strict', 'Estricta: cualquier comprobación fallida bloquea la página']] }],
    ['quality.min_words', 'Palabras mínimas de contenido útil'],
    ['quality.max_similarity', 'Similitud máxima con páginas existentes (0–1)', { step: 0.01 }],
    ['quality.require_sources', 'Exigir fuentes verificables'],
    ['quality.check_source_urls', 'Comprobar que las URLs de las fuentes responden'],
    ['quality.ai_review', 'Revisión editorial por IA'],
    ['quality.browser_smoke_test', 'Prueba en navegador headless', { options: [['auto', 'Si está disponible'], ['required', 'Obligatoria'], ['off', 'Desactivada']] }],
    ['quality.max_cost_per_page_usd', 'Costo máximo de IA por página (USD)', { step: 0.1 }],
    ['publish.verify_public_url', 'Verificar la URL pública tras publicar'],
    ['publish.related_links_rebuild_limit', 'Páginas relacionadas a reconstruir por publicación'],
  ]],
  presupuesto: ['Presupuesto', [
    ['budget.daily_usd', 'Presupuesto diario de IA (USD)', { step: 0.5 }],
    ['budget.monthly_usd', 'Presupuesto mensual de IA (USD)', { step: 1 }],
  ]],
};

export default async function settings(view, { sub }) {
  if (sub === 'dominios') return domainsPage(view);
  if (sub === 'cuenta') return accountPage(view);
  const [title, fields] = GROUPS[sub] || GROUPS[''];
  const { settings: s } = await get('/api/settings');
  view.innerHTML = `<div class="card"><h2>${h(title)}</h2><form class="form" id="sf">${fields.map(([k, label, o = {}]) => field(k, label, s[k], o)).join('')}
    <div class="full row"><button class="btn primary">Guardar cambios</button><span class="tiny dim">Los cambios se aplican de inmediato a nuevas tareas.</span></div></form></div>`;
  view.querySelector('#sf').onsubmit = async (e) => {
    e.preventDefault();
    const body = {};
    for (const [k, , o = {}] of fields) {
      const el = e.target.elements[k]; const cur = s[k];
      let v;
      if (typeof cur === 'boolean') v = el.checked;
      else if (o.json) { try { v = JSON.parse(el.value); } catch { return toast(`JSON inválido en ${k}`, 'err'); } }
      else if (typeof cur === 'number') v = Number(el.value);
      else v = el.value;
      if (JSON.stringify(v) !== JSON.stringify(cur)) body[k] = v;
    }
    if (!Object.keys(body).length) return toast('Sin cambios');
    await action(() => patch('/api/settings', body), 'Configuración guardada');
    Object.assign(s, body);
  };
}

function field(k, label, v, o) {
  if (typeof v === 'boolean') return `<label class="row" style="flex-direction:row;align-items:center"><span class="switch"><input type="checkbox" name="${k}" ${v ? 'checked' : ''}><span></span></span> ${h(label)}</label>`;
  if (o.options) return `<label>${h(label)}<select class="inp" name="${k}">${o.options.map(([val, l]) => `<option value="${val}" ${val === v ? 'selected' : ''}>${h(l)}</option>`).join('')}</select></label>`;
  if (o.json) return `<label class="full">${h(label)}<textarea class="inp" name="${k}" rows="4" style="font-family:monospace">${h(JSON.stringify(v, null, 1))}</textarea></label>`;
  if (typeof v === 'number') return `<label>${h(label)}<input class="inp" type="number" min="0" step="${o.step || 1}" name="${k}" value="${v}"></label>`;
  return `<label>${h(label)}<input class="inp" name="${k}" value="${h(v ?? '')}"></label>`;
}

async function domainsPage(view) {
  async function load() {
    const [{ items }, { settings: s }] = await Promise.all([get('/api/domains'), get('/api/settings')]);
    view.innerHTML = `<div id="d-form"></div><div class="card section"><h2>Dominios <span class="right"><button class="btn primary sm" id="add">+ Añadir dominio</button></span></h2>
      ${table([
        { label: 'Dominio', html: d => `<b>${h(d.hostname)}</b>${s['factory.default_domain_id'] === d.id ? ' <span class="pill accent">Predeterminado</span>' : ''}<div class="tiny dim">${h(d.base_url)}</div>` },
        { label: 'Estado', html: d => `<span class="pill ${d.status === 'active' ? 'ok' : ''}">${h(d.status)}</span>` }, { label: 'Páginas', r: 1, key: 'pages' },
        { label: 'Publicación', get: d => d.publish_target?.type ? `${d.publish_target.type}: ${d.publish_target.type === 'ssh' ? `${d.publish_target.user || ''}@${d.publish_target.host || ''}:${d.publish_target.path || ''}` : d.publish_target.path || ''}` : 'Sin configurar' },
        { label: 'GA4', get: d => d.ga4_measurement_id || '—' }, { label: 'AdSense', get: d => d.adsense_status },
        { label: '', html: d => `<button class="btn sm" data-edit="${d.id}">Editar</button> <button class="btn sm" data-test="${d.id}">Probar destino</button> <button class="btn sm" data-rebuild="${d.id}">Reconstruir</button>${s['factory.default_domain_id'] !== d.id ? ` <button class="btn sm" data-def="${d.id}">Predeterminar</button>` : ''}` },
      ], items, { empty: 'Añada el primer dominio para poder publicar.' })}
      <p class="tiny dim">“Reconstruir” regenera índice, categorías, páginas legales, sitemap, robots.txt y ads.txt (sólo si AdSense está aprobado).</p></div>`;
    view.querySelector('#add').onclick = () => form(view.querySelector('#d-form'), null, load);
    view.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => form(view.querySelector('#d-form'), items.find(d => d.id === +b.dataset.edit), load));
    view.querySelectorAll('[data-test]').forEach(b => b.onclick = async () => { const r = await post(`/api/domains/${b.dataset.test}/test-target`); toast(r.detail || (r.ok ? 'OK' : 'Error'), r.ok ? 'ok' : 'err'); });
    view.querySelectorAll('[data-rebuild]').forEach(b => b.onclick = async () => { const r = await action(() => post(`/api/domains/${b.dataset.rebuild}/rebuild`)); toast(`Sitio reconstruido: ${r.pages} páginas, ${r.categories} categorías`, 'ok'); });
    view.querySelectorAll('[data-def]').forEach(b => b.onclick = () => action(() => patch('/api/settings', { 'factory.default_domain_id': +b.dataset.def }), 'Dominio predeterminado').then(load));
  }
  await load();
}

function form(el, d, onDone) {
  const t = d?.publish_target || { type: 'localfs' };
  el.innerHTML = `<div class="card section"><h2>${d ? `Editar ${h(d.hostname)}` : 'Nuevo dominio'} <span class="right"><button class="btn sm" id="cx">Cerrar</button></span></h2>
    <form class="form" id="df">
      <label>Hostname<input class="inp" name="hostname" required value="${h(d?.hostname || '')}" placeholder="tools.example.com"></label>
      <label>URL base (https)<input class="inp" name="base_url" value="${h(d?.base_url || '')}" placeholder="https://tools.example.com"></label>
      <label>Nombre del sitio<input class="inp" name="site_name" value="${h(d?.site_name || '')}"></label>
      <label>Idioma por defecto<select class="inp" name="default_language">${[['es', 'Español'], ['en', 'Inglés'], ['pt', 'Portugués']].map(([l, n]) => `<option value="${l}" ${l === (d?.default_language || 'es') ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>País por defecto<input class="inp" name="default_country" maxlength="2" value="${h(d?.default_country || 'US')}"></label>
      <label>Email de contacto (página de contacto)<input class="inp" type="email" name="contact_email" value="${h(d?.contact_email || '')}"></label>
      ${d ? `<label>Estado<select class="inp" name="status"><option value="active" ${d.status === 'active' ? 'selected' : ''}>Activo</option><option value="paused" ${d.status === 'paused' ? 'selected' : ''}>Pausado</option></select></label>` : ''}
      <label>Destino de publicación<select class="inp" name="t_type"><option value="localfs" ${t.type === 'localfs' ? 'selected' : ''}>Carpeta local del VPS</option><option value="ssh" ${t.type === 'ssh' ? 'selected' : ''}>SSH / rsync a otro servidor</option></select></label>
      <label>Carpeta raíz del sitio<input class="inp" name="t_root" value="${h(t.path || '')}" placeholder="/var/www/sites/tools.example.com"></label>
      <label>Host SSH<input class="inp" name="t_host" value="${h(t.host || '')}" placeholder="solo SSH"></label>
      <label>Usuario SSH<input class="inp" name="t_user" value="${h(t.user || '')}"></label>
      <label>Puerto SSH<input class="inp" type="number" name="t_port" value="${h(t.port || 22)}"></label>
      <label>GA4 ID de medición<input class="inp" name="ga4_measurement_id" value="${h(d?.ga4_measurement_id || '')}" placeholder="G-XXXXXXX"></label>
      <label>GA4 ID de propiedad<input class="inp" name="ga4_property_id" value="${h(d?.ga4_property_id || '')}" placeholder="123456789"></label>
      <label>Propiedad de Search Console<input class="inp" name="gsc_site_url" value="${h(d?.gsc_site_url || '')}" placeholder="sc-domain:example.com"></label>
      <label>AdSense client ID<input class="inp" name="adsense_client_id" value="${h(d?.adsense_client_id || '')}" placeholder="ca-pub-…"></label>
      <div class="full row"><button class="btn primary">Guardar</button><span class="tiny dim">El estado de AdSense se sincroniza desde Google; puede ajustarse manualmente en Ingresos → Monetización.</span></div>
    </form></div>`;
  el.querySelector('#cx').onclick = () => { el.innerHTML = ''; };
  el.querySelector('#df').onsubmit = async (e) => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(e.target));
    const target = b.t_type === 'ssh' ? { type: 'ssh', path: b.t_root, host: b.t_host, user: b.t_user, port: Number(b.t_port) || 22 } : { type: 'localfs', path: b.t_root };
    for (const k of Object.keys(b)) if (k.startsWith('t_')) delete b[k];
    b.publish_target = target;
    for (const k of ['ga4_measurement_id', 'ga4_property_id', 'gsc_site_url', 'adsense_client_id', 'contact_email', 'base_url']) if (!b[k]) b[k] = null;
    if (!b.base_url) delete b.base_url;
    await action(() => (d ? patch(`/api/domains/${d.id}`, b) : post('/api/domains', b)), 'Dominio guardado');
    el.innerHTML = ''; onDone();
  };
}

async function accountPage(view) {
  const me = await get('/api/auth/me');
  view.innerHTML = `<div class="card section" style="max-width:560px"><h2>Cuenta</h2><dl class="kv"><dt>Usuario</dt><dd>${h(me.user.username)}</dd><dt>Rol</dt><dd>${h(me.user.role || 'admin')}</dd></dl></div>
    <div class="card" style="max-width:560px"><h2>Cambiar contraseña</h2><form class="form" id="pf" style="grid-template-columns:1fr">
      <label>Contraseña actual<input class="inp" type="password" name="current" required autocomplete="current-password"></label>
      <label>Nueva contraseña (mín. 12 caracteres)<input class="inp" type="password" name="password" required minlength="12" autocomplete="new-password"></label>
      <div><button class="btn primary">Actualizar</button></div></form></div>`;
  view.querySelector('#pf').onsubmit = async (e) => { e.preventDefault(); await action(() => post('/api/auth/password', Object.fromEntries(new FormData(e.target))), 'Contraseña actualizada'); e.target.reset(); };
}
