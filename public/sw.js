// Service worker mínimo: permite instalar el panel como app. No guarda datos en caché:
// el panel siempre muestra datos en vivo del servidor. Sin conexión, muestra un aviso.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(
    '<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sin conexión</title>' +
    '<body style="background:#0D0B09;color:#F5F5F5;font:15px system-ui;display:grid;place-items:center;height:100vh;margin:0;text-align:center">' +
    '<div><h2>Sin conexión</h2><p style="color:#A1A1AA">No se puede llegar al panel. Compruebe su internet y vuelva a intentarlo.</p>' +
    '<button onclick="location.reload()" style="background:#FF7839;border:0;border-radius:8px;padding:10px 18px;font-weight:600;cursor:pointer">Reintentar</button></div>',
    { headers: { 'content-type': 'text/html; charset=utf-8' } })));
});
