// Rangos de fechas para filtros del panel (UTC, YYYY-MM-DD).
export const ymd = (d) => d.toISOString().slice(0, 10);
export function addDays(date, n) { const d = new Date(date); d.setUTCDate(d.getUTCDate() + n); return d; }
export const today = () => ymd(new Date());

/**
 * range: today | yesterday | first4 | 7d | 12d | 30d | 90d | 6m | 1y | all | custom
 * 'first4' = primeros 4 días desde el primer dato/publicación (originStart).
 */
export function resolveRange(range = '30d', { from, to, originStart } = {}) {
  const now = new Date();
  const end = ymd(now);
  const back = (n) => ({ start: ymd(addDays(now, -(n - 1))), end });
  switch (range) {
    case 'today': return { start: end, end };
    case 'yesterday': { const y = ymd(addDays(now, -1)); return { start: y, end: y }; }
    case 'first4': { const s = originStart || end; return { start: s, end: ymd(addDays(new Date(s + 'T00:00:00Z'), 3)) }; }
    case '7d': return back(7);
    case '12d': return back(12);
    case '30d': return back(30);
    case '90d': return back(90);
    case '6m': return back(183);
    case '1y': return back(365);
    case 'all': return { start: originStart || '2000-01-01', end };
    case 'custom':
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '')) throw new Error('Rango personalizado inválido');
      return from <= to ? { start: from, end: to } : { start: to, end: from };
    default: return back(30);
  }
}

/** Período anterior de igual duración. */
export function previousRange({ start, end }) {
  const s = new Date(start + 'T00:00:00Z'), e = new Date(end + 'T00:00:00Z');
  const days = Math.round((e - s) / 86400000) + 1;
  return { start: ymd(addDays(s, -days)), end: ymd(addDays(s, -1)) };
}

export function eachDay(start, end) {
  const out = []; let d = new Date(start + 'T00:00:00Z'); const e = new Date(end + 'T00:00:00Z');
  while (d <= e && out.length < 5000) { out.push(ymd(d)); d = addDays(d, 1); }
  return out;
}
