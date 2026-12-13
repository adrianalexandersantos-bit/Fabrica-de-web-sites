import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyCookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import path from 'node:path';
import { config } from '../config.js';
import { COOKIE, sessionUser } from './auth.js';
import authRoutes from './routes/auth.js';
import factoryRoutes from './routes/factory.js';
import pagesRoutes from './routes/pages.js';
import opportunitiesRoutes from './routes/opportunities.js';
import analyticsRoutes from './routes/analytics.js';
import financeRoutes from './routes/finance.js';
import systemRoutes from './routes/system.js';
import eventsRoutes from './routes/events.js';
import setupRoutes from './routes/setup.js';

const PANEL_CSP = "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

export async function buildApp({ logger = false } = {}) {
  const app = Fastify({ logger, trustProxy: true, bodyLimit: 2 * 1024 * 1024 });
  await app.register(fastifyCookie);
  await app.register(rateLimit, { global: false });

  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Robots-Tag', 'noindex, nofollow');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Content-Type-Options', 'nosniff');
    if (!reply.getHeader('content-security-policy')) reply.header('Content-Security-Policy', PANEL_CSP);
    return payload;
  });

  // Autenticación + protección CSRF (cabecera personalizada + cookie SameSite=Strict).
  app.decorateRequest('user', null);
  app.addHook('preHandler', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    const open = ['/api/auth/login', '/api/auth/setup', '/api/health'].some(p => req.url.startsWith(p)) || req.url === '/api/auth/me' || req.url.startsWith('/api/tls/ask') || req.url.startsWith('/api/integrations/google/oauth/callback');
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-wf-csrf'] !== '1') return reply.code(403).send({ error: 'Falta cabecera CSRF' });
    req.user = sessionUser(req.cookies[COOKIE]);
    if (!open && !req.user) return reply.code(401).send({ error: 'No autenticado' });
  });

  app.setErrorHandler((err, req, reply) => {
    const status = err.statusCode && err.statusCode < 500 ? err.statusCode : (err.expose ? 400 : 500);
    if (status >= 500 && !config.isTest) req.log.error(err);
    reply.code(err.validation ? 400 : status === 500 && err.userError ? 400 : status).send({ error: err.message });
  });

  app.get('/api/health', async () => ({ ok: true, time: new Date().toISOString() }));
  await app.register(authRoutes);
  await app.register(eventsRoutes);
  await app.register(factoryRoutes);
  await app.register(pagesRoutes);
  await app.register(opportunitiesRoutes);
  await app.register(analyticsRoutes);
  await app.register(financeRoutes);
  await app.register(systemRoutes);
  await app.register(setupRoutes);

  // El service worker y el manifiesto no se guardan en caché, para que las actualizaciones lleguen enseguida.
  app.addHook('onSend', async (req, reply, payload) => {
    if (req.url === '/sw.js' || req.url === '/manifest.webmanifest') reply.header('cache-control', 'no-cache');
    if (req.url === '/manifest.webmanifest') reply.header('content-type', 'application/manifest+json; charset=utf-8');
    return payload;
  });
  const nm = path.join(config.root, 'node_modules');
  await app.register(fastifyStatic, { root: path.join(config.root, 'public'), prefix: '/', index: ['index.html'] });
  const vendor = { 'd3-geo.js': 'd3-geo/dist/d3-geo.min.js', 'd3-array.js': 'd3-array/dist/d3-array.min.js', 'topojson.js': 'topojson-client/dist/topojson-client.min.js', 'countries-110m.json': 'world-atlas/countries-110m.json' };
  app.get('/vendor/:file', (req, reply) => {
    const f = vendor[req.params.file];
    if (!f) return reply.code(404).send({ error: 'No encontrado' });
    reply.header('cache-control', 'public, max-age=86400');
    return reply.sendFile(f, nm);
  });
  // SPA: rutas del panel devuelven index.html
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'Ruta inexistente' });
    return reply.sendFile('index.html');
  });
  return app;
}

/** Error de uso (400) para lanzar desde rutas. */
export function badRequest(msg) { const e = new Error(msg); e.statusCode = 400; return e; }
