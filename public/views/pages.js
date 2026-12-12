// Páginas web: inventario publicado/despublicado, detalle con versiones y rendimiento, tipos de página.
import { get, post, patch } from '../lib/api.js';
import { h, fmtN, fmtUsd, fmtDate, fmtDateTime, table, drawer, closeDrawer, action, debounce, PAGE_TYPE_LABEL, badge } from '../lib/ui.js';
import { barChart } from '../lib/charts.js';

export default async function pages(view, { sub, navigate }) {
  if (sub === 'tipos') return typesPage(view);
  const status = sub === 'despublicadas' ? 'unpublished' : 'published';
  const f = { q: '', type: '', domain_id: '' };
  const domains = (await get('/api/domains')).items;
  view.innerHTML = `<div class="filters"><input class="inp" id="p-q" placeholder="Buscar por título…" style="min-width:240px">
    <select class="inp" id="p-type"><option value="">Todos los tipos</option>${Object.entries(PAGE_TYPE_LABEL).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
    <select class="inp" id="p-dom"><option value="">Todos los dominios</option>${domains.map(d => `<option value="${d.id}">${h(d.hostname)}</option>`).join('')}</select>
    <span class="spacer"></span><span class="small dim" id="p-count"></span></div>
    <div class="card"><div id="p-tbl"></div><div class="tiny dim" style="margin-top:8px">Rendimiento de los últimos 28 días. Ingresos por página ${badge({ kind: 'estimated', note: 'AdSense no informa por página: se reparte el ingreso del dominio según páginas vistas' })}.</div></div>`;

  async function load() {
    const qs = new URLSearchParams({ status, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) });
    const r = await get(`/api/pages?${qs}`);
    view.querySelector('#p-count').textContent = `${r.items.length} páginas`;
    view.querySelector('#p-tbl').innerHTML = table([
      { label: 'Página', html: p => `<a href="#" data-id="${p.id}">${h(p.title)}</a>${p.is_demo ? ' <span class="badge demo">Demo</span>' : ''}<div class="tiny dim">${h(p.hostname)} · /${h(p.slug)}/</div>` },
      { label: 'Tipo', get: p => PAGE_TYPE_LABEL[p.page_type] || p.page_type }, { label: 'Categoría', get: p => p.category || '—' }, { label: 'País', get: p => `${p.country} · ${p.language}` },
      { label: status === 'published' ? 'Publicada' : 'Actualizada', get: p => fmtDate(p.published_at || p.updated_at) }, { label: 'v', r: 1, key: 'current_version' },
      { label: 'Indexada', html: p => p.indexed === 1 ? '<span class="ok">Sí</span>' : p.indexed === 0 ? '<span class="warn">No</span>' : '<span class="dim">?</span>' },
      { label: 'Anuncios', html: p => p.adsense_enabled ? '<span class="ok">Sí</span>' : '<span class="dim">No</span>' },
      { label: 'Vistas', r: 1, get: p => p.perf28 ? fmtN(p.perf28.pageviews) : '—' }, { label: 'Clics GSC', r: 1, get: p => p.perf28 ? fmtN(p.perf28.clicks) : '—' },
      { label: 'Ingreso est.', r: 1, get: p => p.perf28?.revenue_est != null ? fmtUsd(p.perf28.revenue_est) : '—' }, { label: 'Costo', r: 1, get: p => p.perf28?.cost != null ? fmtUsd(p.perf28.cost, 3) : '—' },
    ], r.items, { empty: status === 'published' ? 'Todavía no hay páginas publicadas' : 'No hay páginas despublicadas', cls: 'tall' });
    view.querySelectorAll('[data-id]').forEach(a => a.onclick = (e) => { e.preventDefault(); openPage(+a.dataset.id, load, navigate); });
  }
  const reload = debounce(load, 250);
  view.querySelector('#p-q').oninput = (e) => { f.q = e.target.value.trim(); reload(); };
  view.querySelector('#p-type').onchange = (e) => { f.type = e.target.value; load(); };
  view.querySelector('#p-dom').onchange = (e) => { f.domain_id = e.target.value; load(); };
  await load();
  return { cleanup: closeDrawer };
}

async function openPage(id, onChange, navigate) {
  const d = await get(`/api/pages/${id}`);
  const p = d.page;
  const gsc = [...d.gsc].reverse(), ga = [...d.ga].reverse();
  const dr = drawer(h(p.title), `
    <div class="actions">
      <a class="btn" href="${h(p.url)}" target="_blank" rel="noopener">Abrir página ↗</a>
      ${p.status === 'published' ? '<button class="btn" data-a="optimize">Optimizar</button><button class="btn danger" data-a="unpublish">Despublicar</button>' : ''}
    </div>
    <dl class="kv"><dt>URL</dt><dd>${h(p.url)}</dd><dt>Estado</dt><dd>${h(p.status)}${p.unpublish_reason ? ` · ${h(p.unpublish_reason)}` : ''}</dd>
      <dt>Tipo · categoría</dt><dd>${h(PAGE_TYPE_LABEL[p.page_type] || p.page_type)} · ${h(p.category || '—')}</dd><dt>País · idioma</dt><dd>${h(p.country)} · ${h(p.language)}</dd>
      <dt>Publicada</dt><dd>${fmtDateTime(p.published_at)}</dd><dt>Indexación</dt><dd>${p.indexed === 1 ? 'Indexada' : p.indexed === 0 ? 'No indexada' : 'Desconocida'}${p.index_checked_at ? ` (comprobado ${fmtDateTime(p.index_checked_at)})` : ''}</dd>
      <dt>Analytics · AdSense</dt><dd>${p.ga_enabled ? 'GA4 activo' : 'Sin GA4'} · ${p.adsense_enabled ? 'anuncios activos' : 'sin anuncios'}</dd><dt>Calidad</dt><dd>${p.quality_score != null ? fmtN(p.quality_score, 2) : '—'}</dd></dl>
    <div class="card"><h3>Clics en Google (Search Console, 90 días)</h3><div id="pg-gsc"></div></div>
    <div class="card"><h3>Páginas vistas (Analytics, 90 días)</h3><div id="pg-ga"></div></div>
    <div class="card"><h3>Versiones</h3>${table([{ label: 'Versión', key: 'version' }, { label: 'Fecha', get: v => fmtDateTime(v.created_at) }, { label: 'Nota', get: v => v.note || '' },
      { label: '', html: v => `<a class="btn sm" target="_blank" rel="noopener" href="/api/pages/${p.id}/versions/${v.version}/preview">Ver</a>${v.version !== p.current_version && p.status === 'published' ? ` <button class="btn sm" data-rb="${v.version}">Restaurar</button>` : ''}` }], d.versions)}</div>
    <div class="card"><h3>Producciones</h3>${table([{ label: '#', key: 'id' }, { label: 'Tipo', key: 'kind' }, { label: 'Etapa', key: 'stage' }, { label: 'Inicio', get: x => fmtDateTime(x.created_at) }], d.productions)}</div>`, {});
  barChart(dr.querySelector('#pg-gsc'), gsc.map(r => ({ key: r.date, value: r.clicks })), { height: 160 });
  barChart(dr.querySelector('#pg-ga'), ga.map(r => ({ key: r.date, value: r.pageviews })), { height: 160 });
  dr.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
    if (b.dataset.a === 'unpublish') {
      const reason = prompt('Motivo de la despublicación'); if (reason === null) return;
      await action(() => post(`/api/pages/${p.id}/unpublish`, { reason }), 'Página despublicada');
    } else {
      const reason = prompt('¿Qué debe mejorar la optimización?', 'Mejorar utilidad y contenido según el rendimiento'); if (reason === null) return;
      await action(() => post(`/api/pages/${p.id}/optimize`, { reason, feedback: [reason] }), 'Optimización en cola');
      closeDrawer(); return navigate('/fabrica');
    }
    closeDrawer(); onChange();
  });
  dr.querySelectorAll('[data-rb]').forEach(b => b.onclick = async () => {
    if (!confirm(`¿Restaurar la versión ${b.dataset.rb}? Pasará de nuevo por pruebas y control de calidad.`)) return;
    await action(() => post(`/api/pages/${p.id}/rollback`, { version: +b.dataset.rb }), 'Restauración en curso');
    closeDrawer(); navigate('/fabrica');
  });
}

async function typesPage(view) {
  async function load() {
    const { items } = await get('/api/page-types');
    view.innerHTML = `<div class="card section"><h2>Tipos de página (motores) <span class="right small muted">Cada tipo tiene plantillas, pruebas y criterios de calidad propios</span></h2>
      ${table([
        { label: 'Activo', html: t => `<label class="switch"><input type="checkbox" data-t="${t.type}" ${t.enabled ? 'checked' : ''}><span></span></label>` },
        { label: 'Tipo', html: t => `<b>${h(t.label)}</b><div class="tiny dim">${h(t.description || '')}</div>` },
        { label: 'Formatos que cubre', html: t => t.formats.map(f => `<span class="pill" style="margin:1px">${h(f)}</span>`).join(' ') || '—' },
        { label: 'APIs externas', get: t => t.costProfile?.externalApis ? 'Sí' : 'No' }, { label: 'Mantenimiento', get: t => t.costProfile?.maintenance || '—' },
        { label: 'Coste por uso', r: 1, get: t => fmtUsd(t.costProfile?.runtimeCost || 0) }, { label: 'Prueba en navegador', get: t => t.requiresBrowserTest ? 'Obligatoria' : 'Si disponible' },
        { label: 'Estado', get: t => t.status || 'estable' },
      ], items)}
      <p class="tiny dim">Las páginas se generan como HTML estático autónomo: sin coste de servidor por visita ni APIs de pago en tiempo de ejecución. Las apps web libres se revisan con análisis estático de APIs prohibidas y prueba obligatoria en navegador.</p></div>`;
    view.querySelectorAll('[data-t]').forEach(i => i.onchange = () => action(() => patch(`/api/page-types/${i.dataset.t}`, { enabled: i.checked }), 'Tipo actualizado').catch(load));
  }
  await load();
}
