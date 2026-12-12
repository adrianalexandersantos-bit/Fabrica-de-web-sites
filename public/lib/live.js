// Conexión SSE única compartida por todas las vistas.
const listeners = new Set();
let es = null, connected = false;
const statusListeners = new Set();

export function connectLive() {
  if (es) return;
  es = new EventSource('/api/events');
  const types = ['activity', 'production', 'production.log', 'opportunity', 'task', 'page', 'usage'];
  for (const t of types) es.addEventListener(t, (e) => { const ev = JSON.parse(e.data); for (const fn of listeners) fn(ev); });
  es.onopen = () => setStatus(true);
  es.onerror = () => setStatus(false);
}
function setStatus(v) { connected = v; for (const fn of statusListeners) fn(v); }
export function onLive(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function onLiveStatus(fn) { statusListeners.add(fn); fn(connected); return () => statusListeners.delete(fn); }
export function disconnectLive() { es?.close(); es = null; setStatus(false); }
