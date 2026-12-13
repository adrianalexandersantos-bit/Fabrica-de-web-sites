// Inteligencia artificial: estado del proveedor, consumo y costos por operación, modelo y tarifas.
import { get, patch } from '../lib/api.js';
import { h, kpi, fmtN, fmtUsd, fmtDateTime, table, rangeFilter, rangeQs, action, badge } from '../lib/ui.js';
import { barChart } from '../lib/charts.js';
import { MODELS } from './wizard.js';

export default async function ai(view, { sub }) {
  if (sub === 'modelo') return modelPage(view);
  const state = { range: '30d' };
  view.innerHTML = '<div id="ai-status"></div><div class="filters" id="ai-filter"></div><div id="ai-body"></div>';
  const st = await get('/api/ai/status');
  const s = st.spend;
  view.querySelector('#ai-status').innerHTML = `<div class="kpis">
    <div class="kpi"><div class="label">Proveedor</div><div class="value" style="font-size:16px">${h(st.provider.provider)} · ${st.provider.ready ? '<span class="ok">listo</span>' : '<span class="err">sin configurar</span>'}</div><div class="sub">${h(st.provider.note || st.model)}</div></div>
    ${kpi('Gasto hoy', { value: s.day, kind: 'estimated', source: 'Tokens × tarifa' }, { fmt: v => fmtUsd(v, 3), sub: `Presupuesto diario ${fmtUsd(s.dailyBudget)}` })}
    ${kpi('Gasto este mes', { value: s.month, kind: 'estimated', source: 'Tokens × tarifa' }, { fmt: v => fmtUsd(v, 2), sub: `Presupuesto mensual ${fmtUsd(s.monthlyBudget)}` })}
    ${kpi('Restante hoy', { value: s.dailyRemaining, kind: 'estimated' }, { fmt: v => fmtUsd(v) })}${kpi('Restante mes', { value: s.monthlyRemaining, kind: 'estimated' }, { fmt: v => fmtUsd(v) })}</div>`;
  async function load() {
    const u = await get(`/api/ai/usage?${rangeQs(state)}`);
    const body = view.querySelector('#ai-body');
    body.innerHTML = `<div class="card section"><h2>Costo diario de IA ${badge({ kind: u.kind, note: u.note })}</h2><div id="ai-chart"></div></div>
      <div class="card section"><h2>Por operación</h2>${table([{ label: 'Operación', key: 'operation' }, { label: 'Modelo', key: 'model' }, { label: 'Llamadas', r: 1, get: r => fmtN(r.calls) }, { label: 'Tokens entrada', r: 1, get: r => fmtN(r.input_tokens) }, { label: 'Tokens salida', r: 1, get: r => fmtN(r.output_tokens) }, { label: 'Búsquedas web', r: 1, get: r => fmtN(r.web_searches) }, { label: 'Errores', r: 1, html: r => r.errors ? `<span class="err">${r.errors}</span>` : '0' }, { label: 'Costo', r: 1, get: r => fmtUsd(r.cost, 4) }], u.by_operation, { empty: 'Sin llamadas en el período' })}</div>
      <div class="card"><h2>Últimas llamadas</h2>${table([{ label: 'Hora', get: r => fmtDateTime(r.ts) }, { label: 'Operación', key: 'operation' }, { label: 'Modelo', key: 'model' }, { label: 'Producción', get: r => r.production_id ? `#${r.production_id}` : r.opportunity_id ? `Oport. #${r.opportunity_id}` : '—' }, { label: 'Tokens', r: 1, get: r => fmtN(r.input_tokens + r.output_tokens) }, { label: 'Costo', r: 1, get: r => fmtUsd(r.cost_usd, 4) }, { label: 'Resultado', html: r => r.ok ? '<span class="ok">OK</span>' : `<span class="err" title="${h(r.error)}">Error</span>` }], u.recent)}</div>`;
    barChart(body.querySelector('#ai-chart'), u.daily.map(d => ({ key: d.date, value: d.cost })), { fmt: v => fmtUsd(v, 2), height: 220, tipHtml: (d, i) => { const x = u.daily[i]; return `<b>${x.date}</b><br><span class="k">Costo:</span> ${fmtUsd(x.cost, 4)}<br><span class="k">Llamadas:</span> ${x.calls}<br><span class="k">Tokens:</span> ${fmtN(x.input_tokens + x.output_tokens)}`; } });
  }
  rangeFilter(view.querySelector('#ai-filter'), state, load);
  await load();
}

async function modelPage(view) {
  const { settings: s } = await get('/api/settings');
  const pricing = s['ai.pricing'] || {};
  view.innerHTML = `<div class="card section"><h2>Modelo y esfuerzo</h2><form class="form" id="mf">
    <label>Modelo<select class="inp" name="ai.model">${[...MODELS, ...(MODELS.some(m => m.id === s['ai.model']) ? [] : [{ id: s['ai.model'], name: s['ai.model'] }])].map(m => `<option value="${h(m.id)}" ${m.id === s['ai.model'] ? 'selected' : ''}>${h(m.name)}</option>`).join('')}</select></label>
    <label>Esfuerzo al construir<select class="inp" name="ai.effort_build">${['low', 'medium', 'high', 'xhigh', 'max'].map(e => `<option ${e === s['ai.effort_build'] ? 'selected' : ''}>${e}</option>`).join('')}</select></label>
    <label>Esfuerzo al investigar<select class="inp" name="ai.effort_research">${['low', 'medium', 'high', 'xhigh', 'max'].map(e => `<option ${e === s['ai.effort_research'] ? 'selected' : ''}>${e}</option>`).join('')}</select></label>
    <label class="full" style="display:flex;gap:8px;align-items:flex-start"><input type="checkbox" name="ai.economy_mode" ${s['ai.economy_mode'] ? 'checked' : ''}><span><b>Modo económico</b> — investiga cada tema con las pruebas que ya encontró al descubrirlo, sin volver a buscar en internet, y como máximo 3 búsquedas por ronda de descubrimiento. Cuesta varias veces menos por página; la investigación es algo menos completa.</span></label>
    <label>Búsquedas web máx. por investigación<input class="inp" type="number" min="0" max="20" name="ai.max_web_searches" value="${s['ai.max_web_searches']}"></label>
    <label>Búsqueda web (USD por 1.000)<input class="inp" type="number" step="0.01" min="0" name="ai.web_search_usd_per_1000" value="${s['ai.web_search_usd_per_1000']}"></label>
    <div class="full"><button class="btn primary">Guardar</button></div></form>
    <p class="tiny dim">Mayor esfuerzo = más calidad y más tokens. Los cambios se aplican a las siguientes llamadas.</p></div>
    <div class="card"><h2>Tarifas usadas para estimar costos (USD por millón de tokens)</h2>${table([{ label: 'Modelo', get: r => r[0] }, { label: 'Entrada', r: 1, get: r => fmtUsd(r[1].input) }, { label: 'Salida', r: 1, get: r => fmtUsd(r[1].output) }, { label: 'Lectura de caché', r: 1, get: r => r[1].cache_read != null ? fmtUsd(r[1].cache_read) : '—' }], Object.entries(pricing))}
    <p class="tiny dim">Revise periódicamente las tarifas oficiales; los costos del panel son estimaciones y deben conciliarse con la facturación del proveedor.</p></div>`;
  view.querySelector('#mf').onsubmit = (e) => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(e.target));
    b['ai.economy_mode'] = !!e.target['ai.economy_mode'].checked;
    b['ai.max_web_searches'] = Number(b['ai.max_web_searches']); b['ai.web_search_usd_per_1000'] = Number(b['ai.web_search_usd_per_1000']);
    action(() => patch('/api/settings', b), 'Guardado');
  };
}
