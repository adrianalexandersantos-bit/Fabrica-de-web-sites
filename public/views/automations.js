// Automatizaciones: tareas programadas reales (scheduler persistente) con ejecución manual.
import { get, post, patch } from '../lib/api.js';
import { h, fmtDateTime, ago, table, action, debounce } from '../lib/ui.js';
import { onLive } from '../lib/live.js';

const fmtInterval = (s) => s % 86400 === 0 ? `${s / 86400} d` : s % 3600 === 0 ? `${s / 3600} h` : `${Math.round(s / 60)} min`;

export default async function automations(view) {
  async function load() {
    const [{ items, auto_mode }, queue] = await Promise.all([get('/api/schedules'), get('/api/queue')]);
    const running = new Set(queue.recent.filter(t => t.status === 'running' || t.status === 'queued').map(t => t.kind));
    view.innerHTML = `<div class="card section"><h2>Tareas programadas <span class="right small muted">Modo automático de la fábrica: <b class="${auto_mode ? 'ok' : ''}">${auto_mode ? 'activado' : 'desactivado'}</b> (se cambia en Fábrica)</span></h2>
      ${table([
        { label: 'Activa', html: s => `<label class="switch"><input type="checkbox" data-en="${h(s.name)}" ${s.enabled ? 'checked' : ''}><span></span></label>` },
        { label: 'Automatización', html: s => `<b>${h(s.name)}</b><div class="tiny dim">${h(s.description || '')}</div>` },
        { label: 'Cada', html: s => `<select class="inp" data-iv="${h(s.name)}">${[300, 900, 3600, 3 * 3600, 6 * 3600, 12 * 3600, 86400, 7 * 86400].concat(s.interval_seconds).filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b).map(v => `<option value="${v}" ${v === s.interval_seconds ? 'selected' : ''}>${fmtInterval(v)}</option>`).join('')}</select>` },
        { label: 'Última ejecución', get: s => s.last_run_at ? `${fmtDateTime(s.last_run_at)} (${ago(s.last_run_at)})` : 'Nunca' },
        { label: 'Próxima', get: s => s.enabled ? fmtDateTime(s.next_run_at) : '—' },
        { label: 'Estado', html: s => running.has(s.task_kind) ? '<span class="pill accent">En cola / ejecutando</span>' : '<span class="pill">Inactiva</span>' },
        { label: '', html: s => `<button class="btn sm" data-run="${h(s.name)}">Ejecutar ahora</button>` },
      ], items)}
      <p class="tiny dim">Las sincronizaciones se omiten (sin error) mientras la integración no esté configurada. El piloto automático sólo produce si el modo automático está activo, hay presupuesto, capacidad y oportunidades que superan el umbral de calidad; sin oportunidades de calidad, no produce.</p></div>`;
    view.querySelectorAll('[data-en]').forEach(i => i.onchange = () => action(() => patch(`/api/schedules/${i.dataset.en}`, { enabled: i.checked }), 'Actualizada').then(load));
    view.querySelectorAll('[data-iv]').forEach(i => i.onchange = () => action(() => patch(`/api/schedules/${i.dataset.iv}`, { interval_seconds: Number(i.value) }), 'Intervalo actualizado').then(load));
    view.querySelectorAll('[data-run]').forEach(b => b.onclick = () => action(() => post(`/api/schedules/${b.dataset.run}/run`), 'En cola').then(load));
  }
  await load();
  const off = onLive(debounce((ev) => { if (ev.type === 'task') load(); }, 1200));
  return { cleanup: off };
}
