// Fábrica de páginas web: indicadores, flujo, Kanban y registro en directo.
// Todo refleja el estado real del backend (SSE); nada se anima de forma simulada.
import { get, post } from '../lib/api.js';
import { h, kpi, fmtN, fmtUsd, fmtDur, fmtTime, fmtDateTime, ago, table, drawer, closeDrawer, action, debounce, toast, PAGE_TYPE_LABEL, badge } from '../lib/ui.js';
import { onLive } from '../lib/live.js';

const FLOW = [
  ['ANALIZAR PÁGINAS EXISTENTES', (s, k, sch) => sch.analyze ? `<span class="tiny">${ago(sch.analyze)}</span>` : '—'],
  ['DETECTAR OPORTUNIDADES', (s, k) => colTotal(k, 'detected')],
  ['INVESTIGAR', (s, k) => colTotal(k, 'researching')],
  ['CONSTRUIR', (s, k) => colTotal(k, 'queued') + colTotal(k, 'building')],
  ['COMPROBAR', (s, k) => colTotal(k, 'testing')],
  ['REVISAR', (s, k) => colTotal(k, 'reviewing') + colTotal(k, 'awaiting_approval')],
  ['PUBLICAR', (s, k) => colTotal(k, 'publishing')],
  ['MEDIR', (s, k, sch) => sch.sync ? `<span class="tiny">${ago(sch.sync)}</span>` : '—'],
  ['OPTIMIZAR', (s, k) => colTotal(k, 'optimizing')],
];
const ACTIVE_FLOW = { 2: 'researching', 3: ['queued', 'building'], 4: 'testing', 5: 'reviewing', 6: 'publishing', 8: 'optimizing' };
const colTotal = (k, id) => k.columns.find(c => c.id === id)?.total || 0;

export default async function factory(view, { sub, actions }) {
  if (sub === 'registro') return activityPage(view);
  if (sub === 'cola') return queuePage(view);

  let stats, board, mobileCol = localStorage.getItem('wf-kanban-col') || 'building';
  const sched = {};
  view.innerHTML = `
    <div class="kpis" id="f-kpis"></div>
    <div class="card section"><h2>Flujo de producción <span class="right small muted" id="f-status"></span></h2><div class="flow" id="f-flow"></div>
      <div class="kanban-mobile-select"><select class="inp" id="f-colsel" aria-label="Etapa" style="width:100%"></select></div>
      <div class="kanban" id="f-kanban"></div></div>
    <div class="card"><h2>Registro de actividad en directo <span class="right"><a href="/fabrica/registro" data-link class="small">Ver todo</a></span></h2><div id="f-log"></div></div>`;

  actions.innerHTML = `<label class="row small muted" title="Ciclo continuo: investiga, produce y publica según capacidad, presupuesto y calidad">Modo automático <span class="switch"><input type="checkbox" id="auto"><span></span></span></label>`;
  const autoInp = actions.querySelector('#auto');
  autoInp.onchange = () => action(() => post('/api/factory/auto', { enabled: autoInp.checked }), autoInp.checked ? 'Modo automático activado' : 'Modo automático desactivado').catch(() => { autoInp.checked = !autoInp.checked; });

  async function loadStats() {
    stats = await get('/api/factory/stats');
    autoInp.checked = stats.auto_mode;
    const sc = stats.status;
    const cls = { running: 'accent', auto: 'ok', manual: '', idle: '', budget: 'err', not_configured: 'warn' }[sc.code];
    view.querySelector('#f-status').innerHTML = `<span class="pill ${cls}">${h(sc.label)}</span> <span title="${h(sc.detail)}">${h(sc.detail)}</span>`;
    const s = stats;
    view.querySelector('#f-kpis').innerHTML = [
      kpi('Publicadas hoy', s.published_today), kpi('Publicadas ayer', s.published_yesterday), kpi('Esta semana', s.published_week), kpi('Este mes', s.published_month),
      kpi('Total páginas públicas', s.total_public), kpi('Récord por hora', s.record_hour), kpi('Récord por día', s.record_day),
      kpi('En producción', s.in_production), kpi('Pendientes', s.pending), kpi('Con errores', s.errors),
      kpi('Tiempo medio de producción', s.avg_production_s, { fmt: fmtDur }), kpi('Costo medio por página', s.avg_cost_usd, { fmt: v => fmtUsd(v, 3) }),
      kpi('Consumo de API hoy', s.api_today, { fmt: v => fmtUsd(v, 3), sub: `${fmtN(s.api_today.calls)} llamadas · ${fmtN(s.api_today.tokens)} tokens${s.api_today.errors ? ` · <span class="err">${s.api_today.errors} errores</span>` : ''}` }),
      kpi('Presupuesto restante hoy', s.budget_remaining, { fmt: v => fmtUsd(v), sub: `de ${fmtUsd(s.budget_remaining.daily_budget)} · mes ${fmtUsd(s.budget_remaining.monthly_remaining)}/${fmtUsd(s.budget_remaining.monthly_budget)}` }),
      `<div class="kpi"><div class="label">Estado de la fábrica</div><div class="value" style="font-size:17px"><span class="pill ${cls}" style="font-size:13px">${h(sc.label)}</span></div><div class="sub">${s.approval_mode === 'auto' ? 'Publicación automática' : 'Aprobación manual'}</div></div>`,
    ].join('');
  }

  async function loadSchedules() {
    try {
      const r = await get('/api/schedules');
      sched.analyze = r.items.find(x => x.name === 'analyze')?.last_run_at;
      sched.sync = r.items.filter(x => x.name.startsWith('sync-')).map(x => x.last_run_at).filter(Boolean).sort().pop();
    } catch { /* opcional */ }
  }

  function renderFlow() {
    const f = view.querySelector('#f-flow');
    f.innerHTML = FLOW.map(([name, n], i) => {
      const act = ACTIVE_FLOW[i]; const ids = Array.isArray(act) ? act : act ? [act] : [];
      const running = ids.some(id => colTotal(board, id) > 0);
      return `${i ? '<span class="arrow">→</span>' : ''}<div class="step ${running ? 'active' : ''}">${name}<span class="n">${n(stats, board, sched)}</span></div>`;
    }).join('');
  }

  function card(c) {
    const running = c.status === 'running' || c.status === 'researching';
    const cls = c.status === 'failed' ? 'failed' : c.stage === 'published' ? 'done' : running ? 'running' : '';
    const prog = c.progress == null ? `<div class="prog indet"><i></i></div>` : `<div class="prog"><i style="width:${c.progress}%"></i></div>`;
    const elapsedStart = running && c.started_at ? `data-start="${h(c.started_at)}"` : '';
    return `<div class="kcard ${cls}" data-kind="${c.kind}" data-id="${c.id}" tabindex="0">
      <div class="t">${h(c.name)}</div>
      <div class="meta"><span>${h(PAGE_TYPE_LABEL[c.page_type] || c.page_type)}</span>${c.category ? `<span>${h(c.category)}</span>` : ''}<span>${h(c.country)} · ${h(c.language)}</span>${c.domain ? `<span>${h(c.domain)}</span>` : ''}</div>
      ${prog}
      <div class="meta"><span class="pill ${c.status === 'failed' ? 'err' : running ? 'accent' : c.stage === 'published' ? 'ok' : ''}">${h(statusLabel(c))}</span>
        ${c.test_summary ? `<span class="${c.test_summary.ok ? 'ok' : 'err'}">Pruebas ${c.test_summary.passed}/${c.test_summary.total}</span>` : ''}
        ${c.attempts ? `<span>Intento ${c.attempts}</span>` : ''}${c.is_exploration ? '<span class="pill">Exploración</span>' : ''}</div>
      <div class="foot"><span title="Inicio ${h(fmtDateTime(c.started_at))}">${c.started_at ? fmtTime(c.started_at) : '—'} · <span ${elapsedStart}>${fmtDur(c.elapsed_s)}</span></span>
        <span>${c.progress != null ? c.progress + '% · ' : ''}${fmtUsd(c.cost_usd, 3)}</span></div>
      <div class="foot"><span>${h(c.ai_model || '')}</span><span>P${c.priority}</span></div></div>`;
  }

  function renderBoard() {
    const kb = view.querySelector('#f-kanban');
    const sel = view.querySelector('#f-colsel');
    sel.innerHTML = board.columns.map(c => `<option value="${c.id}" ${c.id === mobileCol ? 'selected' : ''}>${h(c.label)} (${c.total})</option>`).join('');
    sel.onchange = () => { mobileCol = sel.value; localStorage.setItem('wf-kanban-col', mobileCol); renderBoard(); };
    const scroll = kb.scrollLeft;
    kb.innerHTML = board.columns.map(col => `<section class="kcol ${col.id === mobileCol ? 'mobile-active' : ''}" aria-label="${h(col.label)}">
      <header>${h(col.label)}<span class="count">${col.total}</span></header>
      <div class="cards">${col.cards.length ? col.cards.map(card).join('') : '<div class="empty small">Vacío</div>'}${col.total > col.cards.length ? `<div class="dim tiny" style="text-align:center">+${col.total - col.cards.length} más</div>` : ''}</div></section>`).join('');
    kb.scrollLeft = scroll;
    kb.querySelectorAll('.kcard').forEach(el => { el.onclick = () => openCard(el.dataset.kind, +el.dataset.id); el.onkeydown = (e) => { if (e.key === 'Enter') el.click(); }; });
  }

  async function loadBoard() { board = await get('/api/factory/kanban'); renderBoard(); renderFlow(); }

  async function loadLog() {
    const r = await get('/api/activity?limit=40');
    view.querySelector('#f-log').innerHTML = activityTable(r.items);
  }

  await Promise.all([loadStats(), loadSchedules()]);
  await loadBoard();
  await loadLog();

  const refresh = debounce(async () => { await Promise.all([loadStats(), loadBoard()]).catch(() => {}); }, 700);
  const off = onLive((ev) => {
    if (ev.type === 'activity') {
      const tb = view.querySelector('#f-log tbody');
      if (tb) { tb.insertAdjacentHTML('afterbegin', activityRow(ev.data)); while (tb.children.length > 60) tb.lastElementChild.remove(); }
      else loadLog();
    }
    if (['production', 'opportunity', 'activity', 'page'].includes(ev.type)) refresh();
    if (ev.type === 'production.log' && openId?.kind === 'production' && openId.id === ev.data.productionId) refreshDrawer();
  });
  // Tiempo transcurrido: reloj local a partir de la hora real de inicio.
  const timer = setInterval(() => view.querySelectorAll('[data-start]').forEach(e => { e.textContent = fmtDur((Date.now() - new Date(e.dataset.start)) / 1000); }), 1000);
  const poll = setInterval(refresh, 30000);

  let openId = null;
  const refreshDrawer = debounce(() => openId && openCard(openId.kind, openId.id, true), 600);
  async function openCard(kind, id, keep = false) {
    openId = { kind, id };
    if (kind === 'opportunity') return openOpportunity(id, () => { openId = null; refresh(); });
    const d = await get(`/api/productions/${id}`);
    const p = d.production;
    const scroll = keep ? document.querySelector('#wf-drawer .body')?.scrollTop : 0;
    const can = {
      pause: !['published', 'cancelled', 'rejected', 'error'].includes(p.stage) && p.state !== 'paused', resume: p.state === 'paused',
      cancel: !['published', 'cancelled', 'rejected'].includes(p.stage), retry: p.stage === 'error',
      approve: p.stage === 'awaiting_approval', reject: !['published', 'cancelled', 'rejected'].includes(p.stage),
    };
    const tr = p.test_result, rv = p.review_result;
    const body = `
      <div class="actions">
        ${can.approve ? '<button class="btn primary" data-a="approve">Aprobar y publicar</button>' : ''}
        ${can.reject ? '<button class="btn danger" data-a="reject">Rechazar</button>' : ''}
        ${can.pause ? '<button class="btn" data-a="pause">Pausar</button>' : ''}${can.resume ? '<button class="btn" data-a="resume">Reanudar</button>' : ''}
        ${can.retry ? '<button class="btn" data-a="retry">Reintentar</button>' : ''}${can.cancel ? '<button class="btn danger" data-a="cancel">Cancelar</button>' : ''}
        ${p.has_html ? `<a class="btn" href="/api/productions/${p.id}/preview" target="_blank" rel="noopener">Abrir vista previa</a>` : ''}
        ${d.page?.status === 'published' ? `<a class="btn success" href="${h(d.page.url)}" target="_blank" rel="noopener">Abrir página publicada ↗</a>` : ''}
      </div>
      <dl class="kv">
        <dt>Etapa / estado</dt><dd><span class="pill">${h(p.stage)}</span> ${h(p.state)} · progreso ${p.progress}%</dd>
        <dt>Tipo</dt><dd>${h(PAGE_TYPE_LABEL[p.page_type] || p.page_type)}${p.kind === 'optimization' ? ' · optimización' : ''}</dd>
        <dt>Dominio / URL</dt><dd>${h(d.domain?.hostname)} /${h(p.slug)}/</dd>
        <dt>País · idioma</dt><dd>${h(p.country)} · ${h(p.language)}</dd>
        <dt>Modelo IA</dt><dd>${h(p.ai_model || '—')}</dd>
        <dt>Costo acumulado</dt><dd>${fmtUsd(p.cost_usd, 4)} <span class="badge estimated">Estimado</span></dd>
        <dt>Prioridad · intentos</dt><dd>${p.priority} · ${p.attempts}</dd>
        <dt>Inicio · fin</dt><dd>${fmtDateTime(p.started_at)} · ${fmtDateTime(p.finished_at)}</dd>
        ${p.error ? `<dt>Error</dt><dd class="err">${h(p.error)}</dd>` : ''}
        ${d.opportunity ? `<dt>Oportunidad</dt><dd>#${d.opportunity.id} · ${h(d.opportunity.origin)} · puntuación ${fmtN(d.opportunity.score, 2)}</dd>` : ''}
      </dl>
      ${tr ? `<div class="card"><h3>Pruebas ${tr.passed ? '<span class="pill ok">Superadas</span>' : '<span class="pill err">Fallidas</span>'} <span class="right small muted">${tr.browser ? 'incluye navegador headless' : 'sin navegador'}</span></h3>
        <div class="checks">${tr.cases.map(c => `<div><span class="${c.ok === true ? 'ok' : c.ok === false ? 'err' : 'warn'}">${c.ok === true ? '✔' : c.ok === false ? '✘' : '!'}</span> ${h(c.name)} ${c.expected != null ? `<span class="d">esperado ${h(num(c.expected))} · obtenido ${h(num(c.got))}</span>` : ''}${c.error ? `<span class="d">${h(c.error)}</span>` : ''}</div>`).join('')}</div></div>` : ''}
      ${rv ? `<div class="card"><h3>Control de calidad ${rv.passed ? '<span class="pill ok">Aprobado</span>' : '<span class="pill err">No superado</span>'}</h3>
        <div class="checks">${rv.checks.map(c => `<div><span class="${c.ok ? 'ok' : c.blocking ? 'err' : 'warn'}">${c.ok ? '✔' : '✘'}</span> ${h(c.label)} <span class="d">${h(c.detail || '')}</span></div>`).join('')}</div></div>` : ''}
      ${p.feedback?.length ? `<div class="card"><h3>Correcciones solicitadas a la IA</h3><ul class="small">${p.feedback.map(f => `<li>${h(f)}</li>`).join('')}</ul></div>` : ''}
      <div class="card"><h3>Registro de ejecución</h3><div class="log">${d.logs.map(l => `<div class="${l.level}">${fmtTime(l.ts)} [${h(l.stage || '-')}] ${h(l.message)}</div>`).join('')}</div></div>
      <div class="card"><h3>Llamadas a la API de IA</h3>${table([{ label: 'Hora', get: r => fmtTime(r.ts) }, { label: 'Operación', key: 'operation' }, { label: 'Modelo', key: 'model' }, { label: 'Tokens', r: 1, get: r => fmtN(r.input_tokens + r.output_tokens) }, { label: 'Búsquedas', r: 1, key: 'web_searches' }, { label: 'Costo', r: 1, get: r => fmtUsd(r.cost_usd, 4) }, { label: '', html: r => r.ok ? '' : `<span class="err" title="${h(r.error)}">error</span>` }], d.usage)}</div>
      <div class="card"><h3>Tareas en cola</h3>${table([{ label: '#', key: 'id' }, { label: 'Tipo', key: 'kind' }, { label: 'Estado', key: 'status' }, { label: 'Intentos', get: r => `${r.attempts}/${r.max_attempts}` }, { label: 'Último error', get: r => r.last_error || '' }], d.tasks)}</div>
      ${p.has_html ? `<div class="card"><h3>Vista previa (aislada, sin red)</h3><iframe class="preview" sandbox="allow-scripts" src="/api/productions/${p.id}/preview" title="Vista previa"></iframe></div>` : ''}`;
    const dr = keep && document.getElementById('wf-drawer') ? document.getElementById('wf-drawer') : drawer(h(p.name), body, { onClose: () => { openId = null; } });
    if (keep) { dr.querySelector('.body').innerHTML = body; dr.querySelector('.body').scrollTop = scroll; }
    dr.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
      const a = b.dataset.a;
      let payload = {};
      if (a === 'reject') { const reason = prompt('Motivo del rechazo'); if (reason === null) return; payload = { reason }; }
      if (a === 'cancel' && !confirm('¿Cancelar esta producción?')) return;
      await action(() => post(`/api/productions/${p.id}/${a}`, payload), 'Acción aplicada');
      openCard('production', p.id, true); refresh();
    });
  }

  return { cleanup() { off(); clearInterval(timer); clearInterval(poll); closeDrawer(); } };
}

const num = (v) => (typeof v === 'number' && !Number.isInteger(v) ? Number(v.toPrecision(8)) : v);

function statusLabel(c) {
  if (c.kind === 'opportunity') return c.status === 'researching' ? 'Investigando' : `Puntuación ${fmtN(c.score, 2)}`;
  return { running: 'En curso', waiting: 'En espera', paused: 'Pausada', done: c.stage === 'published' ? 'Publicada' : 'Finalizada', failed: 'Error' }[c.status] || c.status;
}

export async function openOpportunity(id, onDone) {
  let o;
  try { o = (await get(`/api/opportunities/${id}`)).opportunity; } catch { return toast('Oportunidad no encontrada', 'err'); }
  const res = o.research;
  const comps = Object.entries(o.scores || {});
  const dr = drawer(h(o.title), `
    <div class="actions">
      ${['detected', 'error'].includes(o.status) ? '<button class="btn" data-a="research">Investigar ahora</button>' : ''}
      ${['researched', 'detected'].includes(o.status) ? '<button class="btn primary" data-a="produce">Enviar a producción</button>' : ''}
      ${['discarded', 'rejected', 'error'].includes(o.status) ? '<button class="btn primary" data-a="produce" data-force="1">Producir de todos modos</button>' : ''}
      ${!['converted', 'queued', 'rejected'].includes(o.status) ? '<button class="btn danger" data-a="reject">Rechazar</button>' : ''}
    </div>
    <dl class="kv"><dt>Estado</dt><dd><span class="pill">${h(o.status)}</span> ${h(o.status_reason || '')}</dd>
      <dt>Tipo · categoría</dt><dd>${h(PAGE_TYPE_LABEL[o.page_type] || o.page_type)} · ${h(o.category || '—')}</dd>
      <dt>País · idioma</dt><dd>${h(o.country)} · ${h(o.language)}</dd><dt>Origen</dt><dd>${h(o.origin)}${o.is_exploration ? ' · exploración (categoría nueva)' : ''}</dd>
      <dt>Palabra clave</dt><dd>${h(o.keyword || '—')}</dd><dt>Puntuación</dt><dd><b>${fmtN(o.score, 3)}</b> · calidad de datos ${h(o.data_quality)}</dd>
      <dt>Costo estimado</dt><dd>${o.est_cost_usd != null ? fmtUsd(o.est_cost_usd, 3) : '—'}</dd></dl>
    ${o.rationale ? `<div class="card"><h3>Justificación</h3><p class="small" style="white-space:pre-wrap">${h(o.rationale)}</p></div>` : ''}
    <div class="card"><h3>Componentes de la puntuación</h3>${table([{ label: 'Factor', get: r => r[0] }, { label: 'Valor', r: 1, get: r => fmtN(r[1].value, 2) }, { label: 'Base', get: r => r[1].basis }], comps)}</div>
    ${res ? `<div class="card"><h3>Investigación <span class="pill ${res.verdict === 'go' ? 'ok' : 'err'}">${h(res.verdict)}</span></h3>
      <p class="small">${h(res.differentiation || '')}</p>
      ${res.demand_evidence?.length ? `<b class="small">Evidencia de demanda</b><ul class="small">${res.demand_evidence.map(x => `<li>${h(x)}</li>`).join('')}</ul>` : ''}
      ${res.competitors?.length ? `<b class="small">Competencia</b><ul class="small">${res.competitors.map(c => `<li>${h(c.name)} — ${h(c.weakness)}</li>`).join('')}</ul>` : ''}
      ${(o.risks || []).length ? `<b class="small">Riesgos</b><ul class="small">${o.risks.map(x => `<li>${h(x)}</li>`).join('')}</ul>` : ''}</div>` : ''}
    <div class="card"><h3>Fuentes (${o.sources.length})</h3>${o.sources.length ? `<ul class="small">${o.sources.map(s => `<li>${/^https?:/.test(s.url) ? `<a href="${h(s.url)}" target="_blank" rel="noopener noreferrer">${h(s.title || s.url)}</a>` : h(s.title)} <span class="dim">${h(s.kind || '')}</span></li>`).join('')}</ul>` : '<div class="empty">Sin fuentes todavía</div>'}</div>`, { onClose: onDone });
  dr.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
    const a = b.dataset.a;
    if (b.dataset.force && !confirm('Este tema fue descartado. La página se construirá igualmente y pasará por las comprobaciones de calidad; usted la aprueba antes de publicarla. ¿Continuar?')) return;
    const payload = a === 'reject' ? { reason: prompt('Motivo') || undefined } : {};
    await action(() => post(`/api/opportunities/${id}/${a}`, payload), a === 'produce' ? 'Enviada a producción' : a === 'research' ? 'Investigación en cola' : 'Rechazada');
    closeDrawer(); onDone?.();
  });
}

// ---------- Registro de actividad ----------
const ST = { ok: 'ok', error: 'err', warn: 'warn', info: '' };
export function activityRow(a) {
  return `<tr><td class="num">${fmtTime(a.ts)}</td><td><span class="pill ${ST[a.status] ?? ''}">${h(a.action)}</span>${a.label ? ` <span class="dim small">${h(a.label)}</span>` : ''}</td>
    <td>${h(a.page || '')}</td><td>${h(a.category || '')}</td><td>${h(a.country || '')}</td><td>${h(a.domain || '')}</td>
    <td class="${ST[a.status] ?? ''}">${h({ ok: 'Correcto', error: 'Error', warn: 'Aviso', info: 'Info' }[a.status] || a.status)}</td><td class="r">${a.duration_ms != null ? fmtDur(a.duration_ms / 1000) : ''}</td><td class="r">${a.cost_usd != null ? fmtUsd(a.cost_usd, 4) : ''}</td></tr>`;
}
export function activityTable(items) {
  if (!items.length) return '<div class="empty">Sin actividad todavía. Configure la IA y un dominio, y cree o descubra oportunidades.</div>';
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Hora</th><th>Acción realizada</th><th>Página</th><th>Categoría</th><th>País</th><th>Dominio</th><th>Estado</th><th class="r">Duración</th><th class="r">Costo</th></tr></thead><tbody>${items.map(activityRow).join('')}</tbody></table></div>`;
}

async function activityPage(view) {
  view.innerHTML = '<div class="card"><h2>Registro de actividad</h2><div id="a-tbl"></div><div style="margin-top:10px"><button class="btn" id="more">Cargar más</button></div></div>';
  let items = (await get('/api/activity?limit=100')).items;
  const draw = () => { view.querySelector('#a-tbl').innerHTML = activityTable(items).replace('tbl-wrap', 'tbl-wrap tall'); };
  draw();
  view.querySelector('#more').onclick = async () => { const more = (await get(`/api/activity?limit=100&before=${items.at(-1)?.id || 0}`)).items; items = items.concat(more); draw(); };
  const off = onLive(ev => { if (ev.type === 'activity') { items.unshift(ev.data); draw(); } });
  return { cleanup: off };
}

async function queuePage(view) {
  async function load() {
    const r = await get('/api/queue');
    view.innerHTML = `<div class="card section"><h2>Resumen de la cola</h2>${table([{ label: 'Tipo', key: 'kind' }, { label: 'Estado', key: 'status' }, { label: 'Tareas', r: 1, key: 'n' }], r.stats, { empty: 'Cola vacía' })}</div>
      <div class="card"><h2>Últimas tareas</h2>${table([{ label: '#', key: 'id' }, { label: 'Tipo', key: 'kind' }, { label: 'Estado', html: t => `<span class="pill ${t.status === 'done' ? 'ok' : t.status === 'dead' ? 'err' : t.status === 'running' ? 'accent' : ''}">${h(t.status)}</span>` },
        { label: 'Prioridad', r: 1, key: 'priority' }, { label: 'Intentos', get: t => `${t.attempts}/${t.max_attempts}` }, { label: 'Programada', get: t => fmtDateTime(t.run_at) }, { label: 'Error', get: t => t.last_error || '' },
        { label: '', html: t => t.status === 'dead' ? `<button class="btn sm" data-retry="${t.id}">Reintentar</button>` : '' }], r.recent)}</div>`;
    view.querySelectorAll('[data-retry]').forEach(b => b.onclick = () => action(() => post(`/api/tasks/${b.dataset.retry}/retry`), 'Reencolada').then(load));
  }
  await load();
  const off = onLive(debounce(ev => { if (ev.type === 'task') load(); }, 1000));
  return { cleanup: off };
}
