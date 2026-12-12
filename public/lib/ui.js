// Utilidades de interfaz: escape, formato, tarjetas KPI con procedencia, tablas, drawer, toasts.
export const h = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const nf = new Intl.NumberFormat('es-ES');
export const fmtN = (n, d = 0) => (n == null || Number.isNaN(n) ? '—' : new Intl.NumberFormat('es-ES', { maximumFractionDigits: d, minimumFractionDigits: 0 }).format(n));
export const fmtUsd = (n, d = 2) => (n == null ? '—' : new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'USD', minimumFractionDigits: d, maximumFractionDigits: d }).format(n));
export const fmtPct = (n, d = 1) => (n == null ? '—' : `${n > 0 ? '+' : ''}${fmtN(n, d)}%`);
export const fmtCompact = (n) => (n == null ? '—' : Math.abs(n) >= 10000 ? new Intl.NumberFormat('es-ES', { notation: 'compact', maximumFractionDigits: 1 }).format(n) : nf.format(Math.round(n * 100) / 100));
export function fmtDur(s) {
  if (s == null) return '—';
  s = Math.max(0, Math.round(s));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
}
export const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
export const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : '—');
export const fmtDate = (d) => (d ? new Date(d.length === 10 ? d + 'T00:00:00Z' : d).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', timeZone: 'UTC' }) : '—');
export function ago(iso) {
  if (!iso) return 'nunca';
  const s = (Date.now() - new Date(iso)) / 1000;
  if (s < 60) return 'hace segundos'; if (s < 3600) return `hace ${Math.floor(s / 60)} min`;
  if (s < 86400) return `hace ${Math.floor(s / 3600)} h`; return `hace ${Math.floor(s / 86400)} d`;
}

const KIND_LABEL = { real: 'Real', estimated: 'Estimado', projection: 'Proyección', pending: 'Pendiente', unavailable: 'No disponible', demo: 'Demo' };
export function badge(m) {
  if (!m?.kind) return '';
  const tip = [m.source && `Fuente: ${m.source}`, m.updated_at && `Actualizado: ${fmtDateTime(m.updated_at)}`, m.note].filter(Boolean).join('\n');
  return `<span class="badge ${m.kind}" title="${h(tip)}">${KIND_LABEL[m.kind] || m.kind}</span>`;
}

/** Tarjeta KPI. m = {value, kind, source, updated_at, note, growth:{pct,note}} */
export function kpi(label, m, { fmt = fmtN, sub = null } = {}) {
  const v = m?.value;
  let delta = '';
  if (m?.growth) {
    if (m.growth.pct != null) delta = `<span class="delta ${m.growth.pct > 0 ? 'up' : m.growth.pct < 0 ? 'down' : ''}" title="${h(m.growth.note || 'vs. período anterior')}">${fmtPct(m.growth.pct)}</span> <span class="dim">vs. anterior</span>`;
    else if (m.growth.note) delta = `<span class="dim" title="${h(m.growth.note)}">${h(m.growth.abs != null ? `+${fmtN(m.growth.abs)} (base 0)` : m.growth.note)}</span>`;
  }
  return `<div class="kpi"><div class="label">${h(label)} ${badge(m)}</div>
    <div class="value">${v == null ? '<span class="dim">—</span>' : fmt(v)}</div>
    <div class="sub">${sub ?? (delta || h(m?.note || ''))}</div></div>`;
}

export function table(cols, rows, { empty = 'Sin datos', cls = '' } = {}) {
  if (!rows?.length) return `<div class="empty">${h(empty)}</div>`;
  return `<div class="tbl-wrap ${cls}"><table class="tbl"><thead><tr>${cols.map(c => `<th class="${c.r ? 'r' : ''}">${h(c.label)}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(r => `<tr>${cols.map(c => `<td class="${c.r ? 'r' : ''}">${c.html ? c.html(r) : h(c.get ? c.get(r) : r[c.key])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

export function toast(msg, type = '') {
  const el = document.createElement('div');
  el.className = `toast ${type}`; el.textContent = msg;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), type === 'err' ? 7000 : 3500);
}

export function drawer(title, bodyHtml, { onClose } = {}) {
  closeDrawer();
  const ov = document.createElement('div'); ov.className = 'overlay'; ov.id = 'wf-overlay';
  const d = document.createElement('aside'); d.className = 'drawer'; d.id = 'wf-drawer'; d.setAttribute('role', 'dialog');
  d.innerHTML = `<header><h2>${title}</h2><button class="close-x" aria-label="Cerrar">×</button></header><div class="body">${bodyHtml}</div>`;
  const close = () => { closeDrawer(); onClose?.(); };
  ov.onclick = close; d.querySelector('.close-x').onclick = close;
  document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc); } });
  document.body.append(ov, d);
  return d;
}
export function closeDrawer() { document.getElementById('wf-overlay')?.remove(); document.getElementById('wf-drawer')?.remove(); }

export async function action(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg, 'ok'); return r; } catch (e) { toast(e.message, 'err'); throw e; }
}

export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

export const RANGES = [['today', 'Hoy'], ['yesterday', 'Ayer'], ['first4', 'Primeros 4 días'], ['7d', '7 días'], ['12d', '12 días'], ['30d', '30 días'], ['90d', '90 días'], ['6m', '6 meses'], ['1y', '1 año'], ['all', 'Histórico'], ['custom', 'Personalizado']];

/** Selector de período. state = {range, from, to}; onChange(state) */
export function rangeFilter(container, state, onChange) {
  container.innerHTML = `<div class="seg" role="group">${RANGES.map(([k, l]) => `<button data-r="${k}" class="${state.range === k ? 'active' : ''}">${l}</button>`).join('')}</div>
    <span class="row custom ${state.range === 'custom' ? '' : 'hidden'}"><input type="date" class="inp" name="from" value="${h(state.from || '')}"> – <input type="date" class="inp" name="to" value="${h(state.to || '')}"><button class="btn sm">Aplicar</button></span>`;
  container.querySelectorAll('[data-r]').forEach(b => b.onclick = () => {
    state.range = b.dataset.r;
    if (state.range !== 'custom') onChange(state); else rangeFilter(container, state, onChange);
  });
  const c = container.querySelector('.custom button');
  if (c) c.onclick = () => { state.from = container.querySelector('[name=from]').value; state.to = container.querySelector('[name=to]').value; if (state.from && state.to) onChange(state); };
}
export const rangeQs = (s) => `range=${encodeURIComponent(s.range)}${s.range === 'custom' ? `&from=${s.from}&to=${s.to}` : ''}`;

export function syncNote(sync) {
  if (!sync) return '';
  const part = (name, s) => s ? `${name}: ${s.last_success ? `sincronizado ${ago(s.last_success)}` : 'sin sincronizar'}${s.last_status === 'error' ? ' <span class="err">(último intento con error)</span>' : ''}${s.lag ? ` · <span title="${h(s.lag)}">ⓘ</span>` : ''}` : '';
  return `<span class="sync-note">${[part('Analytics', sync.ga4), part('Search Console', sync.gsc), part('AdSense', sync.adsense)].filter(Boolean).join(' · ')}</span>`;
}

export function hbars(rows, { label = r => r.value, value = r => r.n, fmt = fmtN, max = null, limit = 12 } = {}) {
  if (!rows?.length) return '<div class="empty">Sin datos</div>';
  const list = rows.slice(0, limit);
  const m = max ?? Math.max(...list.map(value), 1);
  return list.map(r => `<div class="hbar"><span class="name" title="${h(label(r))}">${h(label(r))}</span><span class="track"><i style="width:${(value(r) / m) * 100}%"></i></span><span class="n">${fmt(value(r))}</span></div>`).join('');
}

export const PAGE_TYPE_LABEL = { calculator: 'Calculadora', converter: 'Convertidor', quiz: 'Quiz', generator: 'Generador', planner: 'Planificador', guide: 'Guía', comparator: 'Comparador', directory: 'Directorio', webapp: 'App web' };
