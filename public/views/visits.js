// Visitas: KPIs, crecimiento de la fábrica, tráfico orgánico, mapa mundial y desgloses.
// Clics de Search Console y sesiones de Analytics se muestran siempre por separado.
import { get } from '../lib/api.js';
import { h, kpi, fmtN, fmtUsd, fmtDate, fmtDur, table, hbars, rangeFilter, rangeQs, syncNote, badge, drawer, PAGE_TYPE_LABEL } from '../lib/ui.js';
import { barChart, worldMap } from '../lib/charts.js';
import { onLive } from '../lib/live.js';

const STATE_KEY = 'wf-visits-range';
const GROWTH_METRICS = [['cumulative', 'Páginas acumuladas'], ['new', 'Nuevas por día'], ['indexed', 'Indexadas'], ['unpublished', 'Despublicadas'], ['growth_pct', 'Crecimiento %']];
const ORGANIC_METRICS = [['gsc_clicks', 'Clics de Google (Search Console)'], ['organic_sessions', 'Sesiones orgánicas (Analytics)'], ['users', 'Usuarios (Analytics)'], ['pageviews', 'Páginas vistas (Analytics)']];
const COUNTRY_METRICS = [['sessions', 'Sesiones'], ['users', 'Usuarios'], ['organic_sessions', 'Sesiones orgánicas'], ['clicks', 'Clics GSC'], ['earnings', 'Ingresos']];
const WEEKDAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

export default async function visits(view, { sub, actions }) {
  const state = JSON.parse(sessionStorage.getItem(STATE_KEY) || '{"range":"30d"}');
  const ui = { growth: 'cumulative', organic: 'gsc_clicks', compare: true, cmetric: 'sessions', country: null };
  const show = (s) => !sub || sub === s;

  view.innerHTML = `
    <div class="filters" id="v-filter"></div>
    <div class="row" style="margin:-6px 0 12px" id="v-sync"></div>
    ${!sub ? `<div class="kpis" id="v-kpis"></div>
    <div class="card section"><h2>Crecimiento de la fábrica <span class="right"><span class="seg" id="g-seg"></span></span></h2><div id="g-chart"></div><div class="tiny dim" id="g-note"></div></div>
    <div class="card section"><h2>Tráfico orgánico <span class="right row"><span class="seg" id="o-seg"></span><label class="row small muted"><input type="checkbox" id="o-cmp" checked> Comparar con período anterior</label></span></h2><div id="o-chart"></div><div class="tiny dim" id="o-note"></div></div>` : ''}
    ${show('paises') ? `<div class="cols-2 section" style="grid-template-columns:1.6fr 1fr"><div class="card"><h2>Audiencia mundial <span class="right"><span class="seg" id="m-seg"></span></span></h2><div id="map"></div></div>
      <div class="card"><h2>Detalle del país</h2><div id="c-detail"><div class="empty">Seleccione un país en el mapa o en la tabla. Mercado inicial: Estados Unidos.</div></div></div></div>
      <div class="cols-2 section"><div class="card"><h2>Ranking de países</h2><div id="t-countries"></div></div><div class="card"><h2>Ranking de ciudades</h2><div id="t-cities"></div></div></div>` : ''}
    ${show('paginas') ? `<div class="card section"><h2>Páginas</h2><div id="t-pages"></div></div>
      <div class="cols-2 section"><div class="card"><h2>Categorías</h2><div id="t-cats"></div></div><div class="card"><h2>Dominios</h2><div id="t-domains"></div></div></div>` : ''}
    ${show('audiencia') ? `<div class="cols-3 section"><div class="card"><h2>Fuentes de tráfico</h2><div id="b-sources"></div></div><div class="card"><h2>Dispositivos</h2><div id="b-devices"></div></div><div class="card"><h2>Navegadores</h2><div id="b-browsers"></div></div></div>
      <div class="cols-3 section"><div class="card"><h2>Idiomas</h2><div id="b-langs"></div></div><div class="card"><h2>Usuarios nuevos y recurrentes</h2><div id="b-users"></div></div><div class="card"><h2>Comportamiento</h2><div id="b-behav"></div></div></div>
      <div class="cols-2 section"><div class="card"><h2>Horas pico <span class="right tiny dim">Sesiones por hora (zona horaria de la propiedad GA4)</span></h2><div id="b-hours"></div></div><div class="card"><h2>Días de mayor tráfico</h2><div id="b-days"></div></div></div>` : ''}`;

  actions.innerHTML = '';
  const seg = (el, opts, cur, fn) => { if (!el) return; el.innerHTML = opts.map(([k, l]) => `<button data-k="${k}" class="${k === cur ? 'active' : ''}">${h(l)}</button>`).join(''); el.querySelectorAll('button').forEach(b => b.onclick = () => { fn(b.dataset.k); seg(el, opts, b.dataset.k, fn); }); };

  let data = {};
  async function load() {
    sessionStorage.setItem(STATE_KEY, JSON.stringify(state));
    const qs = rangeQs(state);
    const tasks = [get(`/api/visits/breakdowns?${qs}`).then(r => { data.bd = r; })];
    if (!sub) {
      tasks.push(get(`/api/visits/overview?${qs}`).then(r => { data.ov = r; }), get(`/api/visits/growth?${qs}`).then(r => { data.gr = r; }), get(`/api/visits/organic?${qs}`).then(r => { data.org = r; }));
    }
    await Promise.all(tasks);
    if (!sub && data.ov?.previous) {
      const p = data.ov.previous;
      data.orgPrev = await get(`/api/visits/organic?range=custom&from=${p.start}&to=${p.end}`).catch(() => null);
    }
    draw();
  }

  function draw() {
    const bd = data.bd;
    view.querySelector('#v-sync').innerHTML = syncNote(bd.sync) + (data.ov ? ` <span class="sync-note">· Período ${fmtDate(data.ov.range.start)} – ${fmtDate(data.ov.range.end)}</span>` : '');
    if (!sub) drawSummary();
    if (show('paises')) drawCountries();
    if (show('paginas')) drawPages();
    if (show('audiencia')) drawAudience();
  }

  function drawSummary() {
    const k = data.ov.kpis;
    view.querySelector('#v-kpis').innerHTML = [
      kpi('Páginas publicadas', k.pages), kpi('Usuarios', k.users), kpi('Sesiones', k.sessions), kpi('Páginas vistas', k.pageviews),
      kpi('Clics orgánicos de Google', k.organic_clicks), kpi('Sesiones orgánicas', k.organic_sessions), kpi('Impresiones en Google', k.impressions),
      kpi('Interacción media', k.avg_engagement_s, { fmt: v => `${fmtN(v, 1)} s` }),
    ].join('');
    seg(view.querySelector('#g-seg'), GROWTH_METRICS, ui.growth, (m) => { ui.growth = m; drawGrowth(); });
    seg(view.querySelector('#o-seg'), ORGANIC_METRICS, ui.organic, (m) => { ui.organic = m; drawOrganic(); });
    const cmp = view.querySelector('#o-cmp'); cmp.checked = ui.compare; cmp.onchange = () => { ui.compare = cmp.checked; drawOrganic(); };
    drawGrowth(); drawOrganic();
  }

  function drawGrowth() {
    const m = ui.growth, days = data.gr.days;
    const pct = m === 'growth_pct';
    barChart(view.querySelector('#g-chart'), days.map(d => ({ key: d.date, value: d[m], missing: d[m] == null })), {
      fmt: pct ? (v) => `${fmtN(v, 1)}%` : fmtN, aria: 'Crecimiento de la fábrica',
      tipHtml: (d, i) => { const r = days[i]; return `<b>${fmtDate(r.date)}</b><br><span class="k">Acumuladas:</span> ${fmtN(r.cumulative)}<br><span class="k">Nuevas:</span> ${fmtN(r.new)}<br><span class="k">Indexadas:</span> ${fmtN(r.indexed)}<br><span class="k">Despublicadas:</span> ${fmtN(r.unpublished)}<br><span class="k">Crecimiento:</span> ${r.growth_pct == null ? 'n/d (base 0)' : fmtN(r.growth_pct, 1) + '%'}`; },
    });
    view.querySelector('#g-note').innerHTML = `Fuente: ${h(data.gr.source)}. ${m === 'indexed' ? badge({ kind: 'estimated', note: data.gr.notes.indexed }) + ' ' + h(data.gr.notes.indexed) : ''}${pct ? h(data.gr.notes.growth_pct) : ''}`;
  }

  function drawOrganic() {
    const m = ui.organic, days = data.org.days, prev = ui.compare && data.orgPrev ? data.orgPrev.days : null;
    const isGsc = m === 'gsc_clicks';
    const label = ORGANIC_METRICS.find(x => x[0] === m)[1];
    barChart(view.querySelector('#o-chart'), days.map(d => ({ key: d.date, value: d[m], missing: isGsc && d.gsc_pending })), {
      aria: label, compare: prev ? days.map((_, i) => ({ value: prev[i]?.[m] ?? null })) : null,
      tipHtml: (d, i) => { const r = days[i]; const p = prev?.[i]; return `<b>${fmtDate(r.date)}</b><br><span class="k">${h(label)}:</span> ${d.missing ? 'pendiente (retraso de Search Console)' : fmtN(d.value)}${p ? `<br><span class="k">Anterior (${fmtDate(p.date)}):</span> ${p[m] == null ? '—' : fmtN(p[m])}` : ''}${isGsc && r.gsc_impressions != null ? `<br><span class="k">Impresiones:</span> ${fmtN(r.gsc_impressions)}` : ''}`; },
    });
    const tot = (arr) => arr.reduce((a, d) => a + (d[m] || 0), 0);
    const cur = tot(days), old = prev ? tot(prev) : null;
    const delta = old == null ? '' : old === 0 ? (cur ? ` · período anterior en 0 (+${fmtN(cur)} absoluto)` : ' · sin actividad en ambos períodos') : ` · ${cur >= old ? '+' : ''}${fmtN(((cur - old) / old) * 100, 1)}% vs. anterior (${fmtN(old)})`;
    view.querySelector('#o-note').innerHTML = `Total del período: <b>${fmtN(cur)}</b>${delta}. ${h(isGsc ? data.org.notes.gsc_clicks + (data.org.gsc_last_date ? ` · último día con datos: ${fmtDate(data.org.gsc_last_date)}` : ' · sin datos todavía') : m === 'organic_sessions' ? data.org.notes.organic_sessions : 'Todas las fuentes de tráfico (Analytics)')}${prev ? ' · Contorno punteado: período anterior.' : ''}`;
  }

  function drawCountries() {
    const bd = data.bd, m = ui.cmetric;
    const mLabel = COUNTRY_METRICS.find(x => x[0] === m)[1];
    const money = m === 'earnings';
    seg(view.querySelector('#m-seg'), COUNTRY_METRICS, m, (k) => { ui.cmetric = k; drawCountries(); });
    worldMap(view.querySelector('#map'), bd.countries.map(c => ({ ...c, value: c[m] || 0 })), { selected: ui.country, metricName: mLabel, fmt: money ? (v) => fmtUsd(v) : fmtN, onSelect: (r) => selectCountry(r.country) });
    view.querySelector('#t-countries').innerHTML = table([
      { label: 'País', html: c => `<a href="#" data-c="${h(c.country)}">${h(c.name)}</a>` }, { label: 'Usuarios', r: 1, get: c => fmtN(c.users) }, { label: 'Sesiones', r: 1, get: c => fmtN(c.sessions) },
      { label: 'Orgánicas', r: 1, get: c => fmtN(c.organic_sessions) }, { label: 'Clics GSC', r: 1, get: c => fmtN(c.clicks) }, { label: 'Ingresos', r: 1, get: c => c.earnings == null ? '—' : fmtUsd(c.earnings) }, { label: 'RPM', r: 1, get: c => c.rpm == null ? '—' : fmtUsd(c.rpm) },
    ], bd.countries, { empty: 'Sin datos de países. Conecte Google Analytics y Search Console.' });
    view.querySelectorAll('[data-c]').forEach(a => a.onclick = (e) => { e.preventDefault(); selectCountry(a.dataset.c); });
    view.querySelector('#t-cities').innerHTML = table([{ label: 'Ciudad', key: 'value' }, { label: 'Usuarios', r: 1, get: c => fmtN(c.users) }, { label: 'Sesiones', r: 1, get: c => fmtN(c.sessions) }], bd.cities, { empty: 'Sin datos de ciudades' });
    if (!ui.country && bd.countries.some(c => c.country === 'US')) selectCountry('US', false);
  }

  async function selectCountry(code, redraw = true) {
    ui.country = code;
    const el = view.querySelector('#c-detail');
    el.innerHTML = '<div class="empty">Cargando…</div>';
    const d = await get(`/api/visits/country/${code}?${rangeQs(state)}`);
    const c = data.bd.countries.find(x => x.country === code) || {};
    el.innerHTML = `<div class="row" style="margin-bottom:8px"><b style="font-size:15px">${h(d.name)}</b><span class="pill">${h(code)}</span></div>
      <div class="kpis" style="grid-template-columns:repeat(2,1fr)">
        ${kpi('Sesiones', { value: c.sessions ?? 0, kind: 'real', source: 'Google Analytics 4' })}${kpi('Clics de Google', { value: c.clicks ?? 0, kind: 'real', source: 'Search Console' })}
        ${kpi('Ingresos', d.revenue, { fmt: v => fmtUsd(v) })}${kpi('RPM', d.rpm, { fmt: v => fmtUsd(v) })}</div>
      <h3>Páginas populares</h3>${table([{ label: 'Página', html: p => p.url ? `<a href="${h(p.url)}" target="_blank" rel="noopener">${h(p.title)}</a>` : h(p.title) }, { label: 'Vistas', r: 1, get: p => fmtN(p.pageviews) }], d.pages.slice(0, 8), { empty: 'Sin datos por página para este país' })}
      <h3 style="margin-top:10px">Categorías</h3>${hbars(d.categories, { value: r => r.pageviews, limit: 6 })}
      <h3 style="margin-top:10px">Oportunidades para este mercado</h3>${table([{ label: 'Oportunidad', get: o => o.title }, { label: 'Tipo', get: o => PAGE_TYPE_LABEL[o.page_type] || o.page_type }, { label: 'Puntuación', r: 1, get: o => fmtN(o.score, 2) }, { label: 'Estado', key: 'status' }], d.opportunities, { empty: 'Sin oportunidades abiertas' })}`;
    if (redraw) drawCountriesMapOnly();
  }
  function drawCountriesMapOnly() {
    const m = ui.cmetric;
    worldMap(view.querySelector('#map'), data.bd.countries.map(c => ({ ...c, value: c[m] || 0 })), { selected: ui.country, metricName: COUNTRY_METRICS.find(x => x[0] === m)[1], fmt: m === 'earnings' ? (v) => fmtUsd(v) : fmtN, onSelect: (r) => selectCountry(r.country) });
  }

  function drawPages() {
    const bd = data.bd;
    view.querySelector('#t-pages').innerHTML = table([
      { label: 'Página', html: p => `<a href="${h(p.url)}" target="_blank" rel="noopener">${h(p.title)}</a><div class="tiny dim">${h(p.hostname)}${h(p.path)}</div>` },
      { label: 'Tipo', get: p => PAGE_TYPE_LABEL[p.page_type] || p.page_type }, { label: 'Categoría', get: p => p.category || '—' },
      { label: 'Vistas', r: 1, get: p => fmtN(p.pageviews) }, { label: 'Sesiones', r: 1, get: p => fmtN(p.sessions) }, { label: 'Clics GSC', r: 1, get: p => fmtN(p.clicks) }, { label: 'Impresiones', r: 1, get: p => fmtN(p.impressions) }, { label: 'Posición', r: 1, get: p => p.position ?? '—' },
    ], bd.pages, { empty: 'Sin páginas publicadas' });
    const aggCols = [{ label: 'Nombre', key: 'value' }, { label: 'Páginas', r: 1, key: 'pages' }, { label: 'Vistas', r: 1, get: r => fmtN(r.pageviews) }, { label: 'Sesiones', r: 1, get: r => fmtN(r.sessions) }, { label: 'Clics GSC', r: 1, get: r => fmtN(r.clicks) }];
    view.querySelector('#t-cats').innerHTML = table(aggCols, bd.categories);
    view.querySelector('#t-domains').innerHTML = table(aggCols, bd.domains);
  }

  function drawAudience() {
    const bd = data.bd;
    const s = (r) => r.sessions;
    view.querySelector('#b-sources').innerHTML = hbars(bd.sources, { value: s });
    view.querySelector('#b-devices').innerHTML = hbars(bd.devices, { value: s });
    view.querySelector('#b-browsers').innerHTML = hbars(bd.browsers, { value: s });
    view.querySelector('#b-langs').innerHTML = hbars(bd.languages, { value: s });
    const ut = { new: 'Nuevos', returning: 'Recurrentes' };
    view.querySelector('#b-users').innerHTML = hbars(bd.user_types, { label: r => ut[r.value] || r.value, value: r => r.users });
    const tot = bd.sources.reduce((a, r) => ({ s: a.s + r.sessions, e: a.e + (r.engagement_seconds || 0), pv: a.pv + r.pageviews }), { s: 0, e: 0, pv: 0 });
    view.querySelector('#b-behav').innerHTML = tot.s ? `<dl class="kv"><dt>Tiempo de interacción medio</dt><dd>${fmtDur(tot.e / tot.s)} por sesión</dd><dt>Páginas por sesión</dt><dd>${fmtN(tot.pv / tot.s, 2)}</dd>
      <dt>Usuarios recurrentes</dt><dd>${(() => { const r = bd.user_types.find(x => x.value === 'returning'), all = bd.user_types.reduce((a, x) => a + x.users, 0); return all ? `${fmtN((r?.users || 0) / all * 100, 1)}%` : '—'; })()}</dd></dl><div class="tiny dim">Fuente: Google Analytics 4</div>` : '<div class="empty">Sin datos</div>';
    const hours = Array.from({ length: 24 }, (_, i) => { const r = bd.hours.find(x => +x.value === i); return { key: String(i), value: r?.sessions || 0 }; });
    barChart(view.querySelector('#b-hours'), hours, { height: 200, xLabel: d => `${d.key}h`, aria: 'Sesiones por hora' });
    const days = Array.from({ length: 7 }, (_, i) => { const r = bd.weekdays.find(x => +x.value === i); return { key: String(i), value: r?.sessions || 0 }; });
    barChart(view.querySelector('#b-days'), days, { height: 200, xLabel: d => WEEKDAYS[+d.key], aria: 'Sesiones por día de la semana' });
  }

  rangeFilter(view.querySelector('#v-filter'), state, () => { ui.country = null; load(); });
  await load();
  const off = onLive((ev) => { if (ev.type === 'activity' && /Sincroniza/i.test(ev.data?.action || '') && ev.data?.status === 'ok') load(); });
  const onResize = debounceResize(draw);
  window.addEventListener('resize', onResize);
  return { cleanup() { off(); window.removeEventListener('resize', onResize); } };
}

function debounceResize(fn) { let t, w = window.innerWidth; return () => { clearTimeout(t); t = setTimeout(() => { if (Math.abs(window.innerWidth - w) > 40) { w = window.innerWidth; fn(); } }, 250); }; }
