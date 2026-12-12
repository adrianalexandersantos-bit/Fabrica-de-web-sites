// Procedencia de métricas: cada cifra del panel declara su tipo, fuente y fecha.
export const KINDS = ['real', 'estimated', 'projection', 'pending', 'unavailable', 'demo'];

export function metric(value, { kind = 'real', source, updatedAt = null, note = null, unit = null } = {}) {
  if (!KINDS.includes(kind)) throw new Error(`data_kind inválido: ${kind}`);
  if (value == null && (kind === 'real' || kind === 'estimated')) kind = 'unavailable';
  return { value: value ?? null, kind, source, updated_at: updatedAt, note, unit };
}

export const unavailable = (source, note) => metric(null, { kind: 'unavailable', source, note });
export const pending = (source, note) => metric(null, { kind: 'pending', source, note });

/**
 * Crecimiento porcentual con explicación cuando la base es cero
 * (no se inventa un % infinito ni engañoso).
 */
export function growth(current, previous) {
  if (current == null || previous == null) return { pct: null, note: 'Datos insuficientes para comparar.' };
  if (previous === 0) {
    return current === 0
      ? { pct: 0, note: 'Sin actividad en ambos períodos.' }
      : { pct: null, note: `Período anterior en 0: no se calcula porcentaje (aumento absoluto +${round(current)}).`, abs: current };
  }
  return { pct: round(((current - previous) / previous) * 100, 1), abs: round(current - previous) };
}

export const round = (n, d = 2) => (n == null ? null : Math.round(n * 10 ** d) / 10 ** d);

/** El tipo de dato más débil domina (si hay demo, todo es demo, etc.). */
export function combineKinds(kinds) {
  const order = ['demo', 'unavailable', 'pending', 'projection', 'estimated', 'real'];
  const set = new Set(kinds.filter(Boolean));
  for (const k of order) if (set.has(k)) return k;
  return 'unavailable';
}
