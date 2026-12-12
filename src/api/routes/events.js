// Server-Sent Events: actividad, Kanban y métricas internas en directo.
import { bus } from '../../lib/events.js';

export default async function (app) {
  app.get('/api/events', (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write(`retry: 3000\n\n`);
    const send = (ev) => res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
    bus.on('event', send);
    const ping = setInterval(() => res.write(`: ping ${Date.now()}\n\n`), 20000);
    req.raw.on('close', () => { clearInterval(ping); bus.off('event', send); });
  });
}
