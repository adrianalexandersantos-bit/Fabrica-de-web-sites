// Dashboard: resumen ejecutivo con datos reales de cada módulo y estado de configuración.
import { get } from '../lib/api.js';
import { h, kpi, fmtN, fmtUsd, fmtDate, ago, table, syncNote, debounce } from '../lib/ui.js';
import { barChart } from '../lib/charts.js';
import { onLive } from '../lib/live.js';
import { activityTable } from './factory.js';

export default async function dashboard(view) {
  view.innerHTML = `<div id="d-setup"></div>
    <div class="kpis" id="d-kpis"></div>
    <div class="cols-2 section"><div class="card"><h2>Ingresos AdSense (30 días) <span class="right" id="d-rev-badge"></span></h2><div id="d-rev"></div></div>
      <div class="card"><h2>Clics orgánicos de Google (30 días)</h2><div id="d-org"></div></div></div>
    <div class="cols-2 section"><div class="card"><h2>Mejores oportunidades</h2><div id="d-opps"></div></div><div class="card"><h2>Actividad reciente <span class="right"><a href="/fabrica/registro" data-link class="small">Ver todo</a></span></h2><div id="d-act"></div></div></div>`;

  async function load() {
    const [st, fin, ov, org, rev, opps, act, integ] = await Promise.all([
      get('/api/factory/stats'), get('/api/finance?range=30d'), get('/api/visits/overview?range=30d'), get('/api/visits/organic?range=30d'),
      get('/api/revenue?range=30d'), get('/api/opportunities?status=researched'), get('/api/activity?limit=12'), get('/api/integrations'),
    ]);
    const steps = [
      [integ.master_key, 'MASTER_KEY configurada en el servidor (cifrado de credenciales)', '/integraciones'],
      [integ.ai.ready, 'Proveedor de IA (Anthropic) configurado', '/integraciones'],
      [integ.domains.length > 0, 'Al menos un dominio con destino de publicación', '/configuracion/dominios'],
      [integ.google.oauth_connected || integ.google.service_account, 'Google conectado (Analytics, Search Console, AdSense)', '/integraciones'],
      [integ.domains.some(d => d.ga4_property_id), 'Propiedad GA4 asignada a un dominio', '/configuracion/dominios'],
      [integ.domains.some(d => d.adsense_status === 'approved'), 'Dominio aprobado en AdSense (lo decide Google)', '/ingresos/monetizacion'],
    ];
    const pending = steps.filter(s => !s[0]);
    view.querySelector('#d-setup').innerHTML = pending.length ? `<div class="card section"><h2>Puesta en marcha <span class="right small muted">${steps.length - pending.length}/${steps.length} completados</span></h2>
      <div class="checks">${steps.map(([ok, label, href]) => `<div><span class="${ok ? 'ok' : 'warn'}">${ok ? '✔' : '○'}</span> ${ok ? h(label) : `<a href="${href}" data-link>${h(label)}</a>`}</div>`).join('')}</div></div>` : '';

    const k = ov.kpis;
    view.querySelector('#d-kpis').innerHTML = [
      `<div class="kpi"><div class="label">Estado de la fábrica</div><div class="value" style="font-size:16px">${h(st.status.label)}</div><div class="sub" title="${h(st.status.detail)}">${h(st.status.detail)}</div></div>`,
      kpi('Páginas públicas', st.total_public), kpi('Publicadas hoy', st.published_today), kpi('En producción', st.in_production),
      kpi('Ingresos 30 d', fin.revenue, { fmt: v => fmtUsd(v) }), kpi('Costos 30 d', fin.total_costs, { fmt: v => fmtUsd(v) }), kpi('Beneficio 30 d', fin.profit, { fmt: v => fmtUsd(v) }),
      kpi('Sesiones 30 d', k.sessions), kpi('Clics de Google 30 d', k.organic_clicks), kpi('Presupuesto IA restante hoy', st.budget_remaining, { fmt: v => fmtUsd(v) }),
    ].join('');
    const revEl = view.querySelector('#d-rev');
    if (!rev.sync) revEl.innerHTML = '<div class="empty">AdSense no sincronizado todavía. <a href="/integraciones" data-link>Conectar</a></div>';
    else barChart(revEl, rev.daily.map(d => ({ key: d.date, value: d.earnings })), { fmt: v => fmtUsd(v), height: 220, aria: 'Ingresos diarios' });
    view.querySelector('#d-rev-badge').innerHTML = rev.sync ? `<span class="sync-note">sincronizado ${ago(rev.sync.last_success)}</span>` : '';
    barChart(view.querySelector('#d-org'), org.days.map(d => ({ key: d.date, value: d.gsc_clicks, missing: d.gsc_pending })), { height: 220, aria: 'Clics orgánicos' });
    view.querySelector('#d-org').insertAdjacentHTML('beforeend', `<div class="tiny dim">${syncNote({ gsc: org.sync.gsc })}</div>`);
    view.querySelector('#d-opps').innerHTML = table([{ label: 'Oportunidad', get: o => o.title }, { label: 'País', key: 'country' }, { label: 'Puntuación', r: 1, get: o => fmtN(o.score, 2) }, { label: 'Detectada', get: o => fmtDate(o.created_at) }], opps.items.slice(0, 8), { empty: 'Sin oportunidades investigadas pendientes' });
    view.querySelector('#d-act').innerHTML = activityTable(act.items);
  }
  await load();
  const refresh = debounce(() => load().catch(() => {}), 1500);
  const off = onLive((ev) => { if (['activity', 'production'].includes(ev.type)) refresh(); });
  const poll = setInterval(refresh, 60000);
  return { cleanup() { off(); clearInterval(poll); } };
}
