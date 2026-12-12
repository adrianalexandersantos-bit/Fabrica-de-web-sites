// Finanzas: ingresos vs. costos, beneficio, ROI, proyección y registro de costos fijos.
import { get, post, del } from '../lib/api.js';
import { h, kpi, fmtN, fmtUsd, fmtDate, table, rangeFilter, rangeQs, action, badge } from '../lib/ui.js';

export default async function finance(view, { sub }) {
  if (sub === 'costos') return costsPage(view);
  const state = JSON.parse(sessionStorage.getItem('wf-fin-range') || '{"range":"30d"}');
  view.innerHTML = '<div class="filters" id="f-filter"></div><div id="f-body"></div>';
  async function load() {
    sessionStorage.setItem('wf-fin-range', JSON.stringify(state));
    const f = await get(`/api/finance?${rangeQs(state)}`);
    view.querySelector('#f-body').innerHTML = `
      <div class="kpis">${kpi('Ingresos', f.revenue, { fmt: v => fmtUsd(v) })}${kpi('Costos de IA', f.ai_costs, { fmt: v => fmtUsd(v, 2) })}${kpi('Costos fijos (prorrateados)', f.fixed_costs, { fmt: v => fmtUsd(v) })}
        ${kpi('Costos totales', f.total_costs, { fmt: v => fmtUsd(v) })}${kpi('Beneficio', f.profit, { fmt: v => `<span class="${v >= 0 ? 'ok' : 'err'}">${fmtUsd(v)}</span>` })}${kpi('ROI', f.roi_pct, { fmt: v => `${fmtN(v, 1)}%` })}
        ${kpi('Costo IA por página publicada', f.cost_per_page, { fmt: v => fmtUsd(v, 3) })}${kpi('Proyección ingresos 30 d', f.projection, { fmt: v => fmtUsd(v) })}</div>
      <div class="cols-2 section"><div class="card"><h2>Por dominio</h2>${table([{ label: 'Dominio', key: 'hostname' }, { label: 'AdSense', key: 'adsense_status' }, { label: 'Ingresos', r: 1, get: d => d.earnings == null ? '—' : fmtUsd(d.earnings) }, { label: 'RPM', r: 1, get: d => d.rpm == null ? '—' : fmtUsd(d.rpm) }], f.by_domain)}</div>
        <div class="card"><h2>Por país</h2>${table([{ label: 'País', key: 'country' }, { label: 'Ingresos', r: 1, get: c => fmtUsd(c.earnings) }, { label: 'RPM', r: 1, get: c => c.rpm == null ? '—' : fmtUsd(c.rpm) }, { label: 'Vistas', r: 1, get: c => fmtN(c.page_views) }], f.by_country, { empty: 'Sin datos de AdSense por país' })}</div></div>
      <div class="card section"><h2>Rentabilidad por categoría ${badge({ kind: 'estimated', note: 'Ingreso del dominio repartido por páginas vistas; costo = IA de producción' })}</h2>${table([
        { label: 'Categoría', key: 'category' }, { label: 'Páginas', r: 1, key: 'pages' }, { label: 'Ingreso est.', r: 1, get: c => c.revenue_est == null ? '—' : fmtUsd(c.revenue_est) },
        { label: 'Costo', r: 1, get: c => fmtUsd(c.cost, 3) }, { label: 'Beneficio est.', r: 1, html: c => c.profit_est == null ? '—' : `<span class="${c.profit_est >= 0 ? 'ok' : 'err'}">${fmtUsd(c.profit_est)}</span>` }, { label: 'RPM est.', r: 1, get: c => c.rpm_est == null ? '—' : fmtUsd(c.rpm_est) }], f.by_category)}</div>
      ${f.fixed_costs.items.length ? `<div class="card"><h2>Costos fijos imputados al período</h2>${table([{ label: 'Fecha', get: c => fmtDate(c.date) }, { label: 'Concepto', key: 'description' }, { label: 'Tipo', key: 'category' }, { label: 'Recurrencia', key: 'recurring' }, { label: 'Imputado', r: 1, get: c => fmtUsd(c.prorated_usd) }], f.fixed_costs.items)}</div>` : ''}
      <p class="tiny dim">Ingresos: ${h(f.revenue.source)}${f.revenue.note ? ' · ' + h(f.revenue.note) : ''}. Costos de IA: ${h(f.ai_costs.source)} — ${h(f.ai_costs.note)}. ${f.projection.note ? 'Proyección: ' + h(f.projection.note) : ''}</p>`;
  }
  rangeFilter(view.querySelector('#f-filter'), state, load);
  await load();
}

async function costsPage(view) {
  const domains = (await get('/api/domains')).items;
  async function load() {
    const { items } = await get('/api/costs');
    view.innerHTML = `<div class="card section"><h2>Registrar costo</h2><form class="form" id="cf">
      <label>Fecha<input class="inp" type="date" name="date" required value="${new Date().toISOString().slice(0, 10)}"></label>
      <label>Concepto<input class="inp" name="description" required maxlength="200" placeholder="VPS Hostinger"></label>
      <label>Tipo<select class="inp" name="category"><option value="hosting">Hosting</option><option value="domain">Dominio</option><option value="api">API</option><option value="software">Software</option><option value="other">Otro</option></select></label>
      <label>Importe (USD)<input class="inp" type="number" step="0.01" min="0" name="amount_usd" required></label>
      <label>Recurrencia<select class="inp" name="recurring"><option value="none">Único</option><option value="monthly">Mensual</option><option value="yearly">Anual</option></select></label>
      <label>Dominio<select class="inp" name="domain_id"><option value="">General</option>${domains.map(d => `<option value="${d.id}">${h(d.hostname)}</option>`).join('')}</select></label>
      <div class="full"><button class="btn primary">Guardar</button></div></form></div>
      <div class="card"><h2>Costos registrados</h2>${table([{ label: 'Fecha', get: c => fmtDate(c.date) }, { label: 'Concepto', key: 'description' }, { label: 'Tipo', key: 'category' }, { label: 'Recurrencia', key: 'recurring' }, { label: 'Dominio', get: c => c.hostname || 'General' }, { label: 'Importe', r: 1, get: c => fmtUsd(c.amount_usd) }, { label: '', html: c => `<button class="btn sm danger" data-del="${c.id}">Eliminar</button>` }], items, { empty: 'Sin costos registrados. Los costos de IA se registran automáticamente.' })}
      <p class="tiny dim">Los costos recurrentes se prorratean por día en los informes. Los costos de IA se calculan automáticamente con los tokens de cada llamada.</p></div>`;
    view.querySelector('#cf').onsubmit = async (e) => {
      e.preventDefault();
      const b = Object.fromEntries(new FormData(e.target)); b.amount_usd = Number(b.amount_usd); b.domain_id = b.domain_id ? Number(b.domain_id) : null;
      await action(() => post('/api/costs', b), 'Costo registrado'); load();
    };
    view.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { if (confirm('¿Eliminar este costo?')) { await action(() => del(`/api/costs/${b.dataset.del}`), 'Eliminado'); load(); } });
  }
  await load();
}
