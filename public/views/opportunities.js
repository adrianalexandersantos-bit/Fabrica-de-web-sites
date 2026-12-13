// Oportunidades: listado con puntuación explicada, alta manual, rendimiento por categoría y descubrimiento diario.
import { get, post } from '../lib/api.js';
import { h, fmtN, fmtUsd, fmtDate, fmtDateTime, table, action, debounce, closeDrawer, PAGE_TYPE_LABEL, badge } from '../lib/ui.js';
import { onLive } from '../lib/live.js';
import { openOpportunity } from './factory.js';

const STATUS = { detected: 'Detectada', researching: 'Investigando', researched: 'Investigada', queued: 'En producción', converted: 'Publicada', rejected: 'Rechazada', discarded: 'Descartada', error: 'Error' };

export default async function opportunities(view, { sub, actions }) {
  if (sub === 'categorias') return categoriesPage(view);
  if (sub === 'descubrimiento') return discoveryPage(view, actions);

  const f = { status: '', country: '', origin: '' };
  actions.innerHTML = '<button class="btn primary" id="new-opp">+ Nueva oportunidad</button>';
  view.innerHTML = `<div id="o-form"></div>
    <div class="filters"><select class="inp" id="f-status"><option value="">Todos los estados</option>${Object.entries(STATUS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
      <input class="inp" id="f-country" placeholder="País (US)" maxlength="2" style="width:110px">
      <select class="inp" id="f-origin"><option value="">Todos los orígenes</option><option value="discovery">Descubrimiento</option><option value="expansion">Expansión</option><option value="manual">Manual</option><option value="optimization">Optimización</option></select>
      <span class="small dim" id="o-count"></span></div>
    <div class="card"><div id="o-tbl"></div></div>`;

  actions.querySelector('#new-opp').onclick = () => newForm(view.querySelector('#o-form'), load);

  async function load() {
    const qs = new URLSearchParams(Object.fromEntries(Object.entries(f).filter(([, v]) => v)));
    const { items } = await get(`/api/opportunities?${qs}`);
    view.querySelector('#o-count').textContent = `${items.length} oportunidades`;
    view.querySelector('#o-tbl').innerHTML = table([
      { label: 'Oportunidad', html: o => `<a href="#" data-id="${o.id}">${h(o.title)}</a>${o.is_exploration ? ' <span class="pill">Exploración</span>' : ''}<div class="tiny dim">${h(o.keyword || '')}</div>` },
      { label: 'Tipo', get: o => PAGE_TYPE_LABEL[o.page_type] || o.page_type }, { label: 'Categoría', get: o => o.category || '—' }, { label: 'País', get: o => `${o.country} · ${o.language}` },
      { label: 'Origen', key: 'origin' }, { label: 'Puntuación', r: 1, html: o => `<b>${fmtN(o.score, 2)}</b>` }, { label: 'Fuentes', r: 1, get: o => o.sources.length },
      { label: 'Costo est.', r: 1, get: o => o.est_cost_usd != null ? fmtUsd(o.est_cost_usd, 3) : '—' }, { label: 'Datos', key: 'data_quality' },
      { label: 'Estado', html: o => `<span class="pill ${o.status === 'error' ? 'err' : o.status === 'researched' ? 'accent' : o.status === 'converted' ? 'ok' : ''}" title="${h(o.status_reason || '')}">${STATUS[o.status] || o.status}</span>` },
      { label: 'Detectada', get: o => fmtDate(o.created_at) },
      { label: '', html: o => ['researched', 'detected', 'discarded', 'rejected', 'error'].includes(o.status) ? `<button class="btn sm primary" data-produce="${o.id}" data-st="${o.status}">Producir</button>` : '' },
    ], items, { empty: 'Sin oportunidades. Ejecute el descubrimiento diario o cree una manualmente.', cls: 'tall' });
    view.querySelectorAll('[data-id]').forEach(a => a.onclick = (e) => { e.preventDefault(); openOpportunity(+a.dataset.id, load); });
    view.querySelectorAll('[data-produce]').forEach(b => b.onclick = async () => {
      if (['discarded', 'rejected', 'error'].includes(b.dataset.st) && !confirm('Este tema fue descartado. La página se construirá igualmente y pasará por las comprobaciones de calidad; usted la aprueba antes de publicarla. ¿Continuar?')) return;
      await action(() => post(`/api/opportunities/${b.dataset.produce}/produce`), 'Enviada a producción');
      load();
    });
  }
  view.querySelector('#f-status').onchange = (e) => { f.status = e.target.value; load(); };
  view.querySelector('#f-country').oninput = debounce((e) => { f.country = e.target.value.trim(); if (!f.country || f.country.length === 2) load(); }, 300);
  view.querySelector('#f-origin').onchange = (e) => { f.origin = e.target.value; load(); };
  await load();
  const off = onLive(debounce((ev) => { if (ev.type === 'opportunity') load(); }, 800));
  return { cleanup() { off(); closeDrawer(); } };
}

async function newForm(el, onDone) {
  const [types, cats] = await Promise.all([get('/api/page-types'), get('/api/categories')]);
  el.innerHTML = `<div class="card section"><h2>Nueva oportunidad manual <span class="right"><button class="btn sm" id="cx">Cerrar</button></span></h2>
    <form class="form" id="nf">
      <label class="full">Título / herramienta propuesta<input class="inp" name="title" required maxlength="160" placeholder="p. ej. Mortgage refinance break-even calculator"></label>
      <label>Tipo de página<select class="inp" name="page_type">${types.items.filter(t => t.enabled).map(t => `<option value="${t.type}">${h(t.label)}</option>`).join('')}</select></label>
      <label>Categoría<input class="inp" name="category" list="cats" placeholder="Finanzas personales"><datalist id="cats">${cats.items.map(c => `<option value="${h(c.name)}">`).join('')}</datalist></label>
      <label>Palabra clave<input class="inp" name="keyword"></label>
      <label>País (ISO-2)<input class="inp" name="country" value="US" maxlength="2"></label>
      <label>Idioma<select class="inp" name="language"><option value="en">en</option><option value="es">es</option><option value="pt">pt</option></select></label>
      <label class="full">Justificación (utilidad real para el usuario)<textarea class="inp" name="rationale" rows="2"></textarea></label>
      <div class="full row"><button class="btn primary">Crear y encolar investigación</button><span class="tiny dim">Se investiga con búsqueda web, se puntúa y sólo pasa a producción si supera el umbral de calidad.</span></div>
    </form></div>`;
  el.querySelector('#cx').onclick = () => { el.innerHTML = ''; };
  el.querySelector('#nf').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    const r = await action(() => post('/api/opportunities', body), 'Oportunidad creada').catch(() => null);
    if (r) { await post(`/api/opportunities/${r.opportunity.id}/research`).catch(() => {}); el.innerHTML = ''; onDone(); }
  };
}

async function categoriesPage(view) {
  const r = await get('/api/categories/performance?days=28');
  const s = (await get('/api/settings')).settings;
  view.innerHTML = `<div class="card section"><h2>Rendimiento por categoría (28 días) <span class="right">${badge({ kind: 'estimated', note: r.note })}</span></h2>
    ${table([
      { label: 'Categoría', key: 'category' }, { label: 'Páginas', r: 1, key: 'pages' }, { label: 'Clics GSC', r: 1, get: c => fmtN(c.clicks) }, { label: 'Impresiones', r: 1, get: c => fmtN(c.impressions) },
      { label: 'Crecimiento', r: 1, get: c => c.growth_pct == null ? 'n/d' : `${fmtN(c.growth_pct, 1)}%` }, { label: 'Vistas', r: 1, get: c => fmtN(c.pageviews) },
      { label: 'Ingreso est.', r: 1, get: c => c.revenue_est == null ? '—' : fmtUsd(c.revenue_est) }, { label: 'RPM est.', r: 1, get: c => c.rpm_est == null ? '—' : fmtUsd(c.rpm_est) },
      { label: 'Costo IA', r: 1, get: c => fmtUsd(c.cost, 3) }, { label: 'Beneficio est.', r: 1, html: c => c.profit_est == null ? '—' : `<span class="${c.profit_est >= 0 ? 'ok' : 'err'}">${fmtUsd(c.profit_est)}</span>` },
      { label: 'Antigüedad', r: 1, get: c => `${c.oldest_days} d` }, { label: 'Calidad datos', key: 'data_quality' },
    ], r.items, { empty: 'Sin páginas publicadas todavía' })}</div>
    <div class="card"><h2>Pesos de la puntuación de expansión</h2>
      <p class="small muted">La expansión a categorías nuevas combina tráfico, crecimiento, ingresos, RPM, costos, rentabilidad, competencia, antigüedad, estacionalidad, utilidad, mantenimiento, riesgo y calidad de datos. Cada componente indica si su base es real, estimada o neutral (sin datos). Exploración: <b>${fmtN(s['factory.exploration_share'] * 100)}%</b> de la capacidad para categorías nuevas.</p>
      ${table([{ label: 'Componente', get: r => r[0] }, { label: 'Peso', r: 1, get: r => fmtN(r[1], 2) }], Object.entries(s['scoring.weights'] || {}))}
      <p class="tiny dim">Edite los pesos y la cuota de exploración en Configuración → Producción.</p></div>`;
}

async function discoveryPage(view, actions) {
  actions.innerHTML = '<button class="btn" id="run-an">Analizar y expandir ahora</button> <button class="btn primary" id="run-disc">Descubrir nichos ahora</button>';
  actions.querySelector('#run-disc').onclick = () => action(() => post('/api/discovery/run'), 'Descubrimiento en cola');
  actions.querySelector('#run-an').onclick = () => action(() => post('/api/analyze/run'), 'Análisis en cola');
  async function load() {
    const [runs, opps] = await Promise.all([get('/api/discovery/runs'), get('/api/opportunities?origin=discovery')]);
    view.innerHTML = `<div class="card section"><h2>Ejecuciones de descubrimiento</h2>
      ${table([{ label: 'Inicio', get: r => fmtDateTime(r.started_at) }, { label: 'Estado', html: r => `<span class="pill ${r.status === 'ok' || r.status === 'done' ? 'ok' : r.status === 'error' ? 'err' : 'accent'}">${h(r.status)}</span>` },
        { label: 'Propuestas', r: 1, key: 'proposals' }, { label: 'Aceptadas', r: 1, key: 'accepted' }, { label: 'Costo', r: 1, get: r => fmtUsd(r.cost_usd, 4) }, { label: 'Notas / error', get: r => r.error || r.notes || '' }],
        runs.items, { empty: 'Aún no se ha ejecutado. Se programa cada 24 h (Automatizaciones).' })}
      <p class="tiny dim">Sólo se aceptan propuestas con fuentes encontradas por la búsqueda web, utilidad real, que no dupliquen páginas existentes y con costo estimado dentro del presupuesto.</p></div>
      <div class="card"><h2>Nichos descubiertos</h2>${table([
        { label: 'Oportunidad', html: o => `<a href="#" data-id="${o.id}">${h(o.title)}</a>` }, { label: 'Justificación', get: o => (o.rationale || '').slice(0, 160) },
        { label: 'Fuentes', r: 1, get: o => o.sources.length }, { label: 'Riesgos', get: o => (o.risks || []).slice(0, 2).join('; ') }, { label: 'Costo est.', r: 1, get: o => o.est_cost_usd != null ? fmtUsd(o.est_cost_usd, 3) : '—' },
        { label: 'Puntuación', r: 1, get: o => fmtN(o.score, 2) }, { label: 'Estado', get: o => STATUS[o.status] || o.status }], opps.items, { empty: 'Sin nichos descubiertos todavía' })}</div>`;
    view.querySelectorAll('[data-id]').forEach(a => a.onclick = (e) => { e.preventDefault(); openOpportunity(+a.dataset.id, load); });
    view.querySelectorAll('[data-produce]').forEach(b => b.onclick = async () => {
      if (['discarded', 'rejected', 'error'].includes(b.dataset.st) && !confirm('Este tema fue descartado. La página se construirá igualmente y pasará por las comprobaciones de calidad; usted la aprueba antes de publicarla. ¿Continuar?')) return;
      await action(() => post(`/api/opportunities/${b.dataset.produce}/produce`), 'Enviada a producción');
      load();
    });
  }
  await load();
  const off = onLive(debounce((ev) => { if (ev.type === 'opportunity' || (ev.type === 'task' && /discover|analyze/.test(ev.data?.kind || ''))) load(); }, 1000));
  return { cleanup() { off(); closeDrawer(); } };
}
