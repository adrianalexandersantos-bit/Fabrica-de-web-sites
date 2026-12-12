// Ingresos (AdSense): KPIs reales sincronizados, por dominio y país, monetización de dominios y pagos.
import { get, post, patch } from '../lib/api.js';
import { h, kpi, fmtN, fmtUsd, fmtDate, fmtDateTime, table, rangeFilter, rangeQs, ago, action, badge } from '../lib/ui.js';
import { barChart, worldMap } from '../lib/charts.js';

const ADS = { none: ['Sin solicitar', ''], pending: ['En revisión', 'warn'], approved: ['Aprobado', 'ok'], needs_attention: ['Requiere atención', 'warn'], rejected: ['Rechazado', 'err'] };
const METRICS = [['earnings', 'Ingresos'], ['page_views', 'Páginas vistas'], ['impressions', 'Impresiones'], ['clicks', 'Clics'], ['page_rpm', 'RPM']];

export default async function revenue(view, { sub, actions }) {
  const state = JSON.parse(sessionStorage.getItem('wf-rev-range') || '{"range":"30d"}');
  let metric = 'earnings';
  actions.innerHTML = '<button class="btn" id="sync">Sincronizar AdSense</button>';
  actions.querySelector('#sync').onclick = () => action(() => post('/api/sync/adsense'), 'Sincronización en cola');
  view.innerHTML = `${sub !== 'monetizacion' && sub !== 'pagos' ? '<div class="filters" id="r-filter"></div>' : ''}<div id="r-body"></div>`;

  async function load() {
    sessionStorage.setItem('wf-rev-range', JSON.stringify(state));
    const r = await get(`/api/revenue?${rangeQs(state)}`);
    const body = view.querySelector('#r-body');
    const syncLine = `<div class="sync-note" style="margin:-6px 0 12px">${r.sync ? `AdSense sincronizado ${ago(r.sync.last_success)} (${fmtDateTime(r.sync.last_success)})` : 'AdSense sin sincronizar: conecte Google con OAuth en Integraciones (las cuentas de servicio no tienen acceso a AdSense).'} · ${r.notes.map(h).join(' · ')}</div>`;
    if (!sub) {
      const k = r.kpis;
      body.innerHTML = `${syncLine}<div class="kpis">${kpi('Ingresos', k.earnings, { fmt: v => fmtUsd(v) })}${kpi('RPM de página', k.rpm, { fmt: v => fmtUsd(v) })}${kpi('Impresiones', k.impressions)}${kpi('CTR', k.ctr, { fmt: v => `${fmtN(v, 2)}%` })}${kpi('CPC', k.cpc, { fmt: v => fmtUsd(v) })}</div>
        <div class="card section"><h2>Evolución diaria <span class="right"><span class="seg" id="r-seg"></span></span></h2><div id="r-chart"></div><div class="tiny dim">Barras con borde punteado = día con estimación provisional de Google.</div></div>
        <div class="card"><h2>Por dominio</h2>${domainTable(r.by_domain)}</div>`;
      const seg = body.querySelector('#r-seg');
      const drawSeg = () => { seg.innerHTML = METRICS.map(([k2, l]) => `<button data-k="${k2}" class="${k2 === metric ? 'active' : ''}">${l}</button>`).join(''); seg.querySelectorAll('button').forEach(b => b.onclick = () => { metric = b.dataset.k; drawSeg(); draw(); }); };
      const money = () => ['earnings', 'page_rpm'].includes(metric);
      const draw = () => barChart(body.querySelector('#r-chart'), r.daily.map(d => ({ key: d.date, value: d[metric] ?? 0 })), {
        fmt: money() ? (v) => fmtUsd(v) : fmtN, aria: 'Ingresos diarios',
        tipHtml: (d, i) => { const x = r.daily[i]; return `<b>${fmtDate(x.date)}</b> ${x.data_kind === 'estimated' ? '<span class="k">(provisional)</span>' : ''}<br><span class="k">Ingresos:</span> ${fmtUsd(x.earnings)}<br><span class="k">Vistas:</span> ${fmtN(x.page_views)}<br><span class="k">Impresiones:</span> ${fmtN(x.impressions)}<br><span class="k">Clics:</span> ${fmtN(x.clicks)}<br><span class="k">RPM:</span> ${fmtUsd(x.page_rpm)}`; },
      });
      drawSeg(); draw();
      if (!r.daily.length) body.querySelector('#r-chart').innerHTML = `<div class="empty">${r.sync ? 'Sin ingresos en el período' : 'Pendiente de sincronizar AdSense'}</div>`;
    } else if (sub === 'paises') {
      body.innerHTML = `${syncLine}<div class="card section"><h2>Ingresos por país</h2><div id="r-map"></div></div><div class="card">${table([
        { label: 'País', get: c => c.name || c.country }, { label: 'Ingresos', r: 1, get: c => fmtUsd(c.earnings) }, { label: 'RPM', r: 1, get: c => c.rpm == null ? '—' : fmtUsd(c.rpm) },
        { label: 'Vistas', r: 1, get: c => fmtN(c.page_views) }, { label: 'Impresiones', r: 1, get: c => fmtN(c.impressions) }, { label: 'Clics', r: 1, get: c => fmtN(c.clicks) },
        { label: 'CTR', r: 1, get: c => c.impressions ? `${fmtN(c.clicks / c.impressions * 100, 2)}%` : '—' }], r.by_country, { empty: 'Sin datos de AdSense por país' })}</div>`;
      worldMap(body.querySelector('#r-map'), r.by_country.map(c => ({ ...c, value: c.earnings || 0 })), { metricName: 'Ingresos', fmt: (v) => fmtUsd(v) });
    } else if (sub === 'monetizacion') {
      body.innerHTML = `<div class="card section"><h2>Monetización de dominios</h2>
        <p class="small muted">Los anuncios sólo se insertan en dominios con estado <b>Aprobado</b> y un ID de cliente <code>ca-pub-…</code>. El estado se sincroniza desde AdSense (Sitios); la solicitud y verificación del dominio en AdSense puede requerir pasos manuales en la cuenta de Google. El panel nunca muestra anuncios y nunca genera clics.</p>
        ${table([{ label: 'Dominio', key: 'hostname' }, { label: 'Estado AdSense', html: d => `<span class="pill ${ADS[d.adsense_status]?.[1] || ''}">${ADS[d.adsense_status]?.[0] || h(d.adsense_status)}</span> <span class="tiny dim">${d.adsense_status_source === 'manual' ? 'manual' : d.adsense_status_source ? 'AdSense API' : ''}</span>` },
          { label: 'Cliente', get: d => d.adsense_client_id || '—' }, { label: 'Páginas con anuncios', r: 1, get: d => `${d.pages_with_ads}/${d.pages}` },
          { label: 'Cambiar estado manualmente', html: d => `<select class="inp" data-d="${d.id}">${Object.entries(ADS).map(([k2, [l]]) => `<option value="${k2}" ${k2 === d.adsense_status ? 'selected' : ''}>${l}</option>`).join('')}</select>` }], r.monetization, { empty: 'Sin dominios' })}
        <p class="tiny dim">Al pasar un dominio a Aprobado se regeneran ads.txt y las páginas con el código de anuncios (botón “Reconstruir” en Configuración → Dominios).</p></div>`;
      body.querySelectorAll('[data-d]').forEach(s => s.onchange = () => action(() => patch(`/api/domains/${s.dataset.d}`, { adsense_status: s.value }), 'Estado actualizado').then(load));
    } else if (sub === 'pagos') {
      body.innerHTML = `<div class="card"><h2>Pagos de AdSense</h2>${table([{ label: 'Fecha', get: p => p.date ? fmtDate(p.date) : 'Saldo pendiente' }, { label: 'Importe', r: 1, get: p => `${p.amount} ${p.currency || ''}` }, { label: 'Sincronizado', get: p => fmtDateTime(p.synced_at) }], r.payments, { empty: 'Sin pagos sincronizados' })}
        <div class="tiny dim">Fuente: AdSense Management API (accounts.payments). ${badge({ kind: r.sync ? 'real' : 'pending', source: 'AdSense' })}</div></div>`;
    }
  }
  const f = view.querySelector('#r-filter'); if (f) rangeFilter(f, state, load);
  await load();
}

function domainTable(rows) {
  return table([{ label: 'Dominio', get: d => d.domain }, { label: 'Estado', html: d => `<span class="pill ${ADS[d.adsense_status]?.[1] || ''}">${ADS[d.adsense_status]?.[0] || '—'}</span>` },
    { label: 'Ingresos', r: 1, get: d => fmtUsd(d.earnings) }, { label: 'RPM', r: 1, get: d => d.rpm == null ? '—' : fmtUsd(d.rpm) }, { label: 'Vistas', r: 1, get: d => fmtN(d.page_views) },
    { label: 'Impresiones', r: 1, get: d => fmtN(d.impressions) }, { label: 'CTR', r: 1, get: d => d.impressions ? `${fmtN(d.clicks / d.impressions * 100, 2)}%` : '—' }], rows, { empty: 'Sin datos por dominio' });
}
