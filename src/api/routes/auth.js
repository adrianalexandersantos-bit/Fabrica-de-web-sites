import { q } from '../../db/index.js';
import { login, logout, createUser, setPassword, COOKIE, cookieOptions } from '../auth.js';
import { verifyPassword } from '../../lib/crypto.js';
import { badRequest } from '../app.js';

export default async function (app) {
  app.post('/api/auth/login', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (req, reply) => {
    const { username, password } = req.body || {};
    const r = login(String(username || ''), String(password || ''), { ip: req.ip, ua: req.headers['user-agent'] });
    if (!r) return reply.code(401).send({ error: 'Credenciales incorrectas' });
    reply.setCookie(COOKIE, r.token, cookieOptions());
    return { user: r.user };
  });
  // Alta inicial: sólo si no hay usuarios y con SETUP_TOKEN del servidor.
  app.post('/api/auth/setup', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } }, async (req, reply) => {
    if (q.get('SELECT 1 FROM users')) return reply.code(409).send({ error: 'Ya existe un administrador' });
    if (!process.env.SETUP_TOKEN || req.body?.setup_token !== process.env.SETUP_TOKEN) return reply.code(403).send({ error: 'SETUP_TOKEN inválido' });
    try { createUser(req.body.username, req.body.password); } catch (e) { throw badRequest(e.message); }
    return { ok: true };
  });
  app.get('/api/auth/me', async (req) => ({ user: req.user ? { id: req.user.id, username: req.user.username, role: req.user.role } : null, needs_setup: !q.get('SELECT 1 FROM users') }));
  app.post('/api/auth/logout', async (req, reply) => { logout(req.cookies[COOKIE]); reply.clearCookie(COOKIE, { path: '/' }); return { ok: true }; });
  app.post('/api/auth/password', async (req) => {
    const u = q.get('SELECT * FROM users WHERE id = ?', req.user.id);
    if (!verifyPassword(String(req.body?.current || ''), u.password_hash)) throw badRequest('Contraseña actual incorrecta');
    try { setPassword(u.id, String(req.body?.password || '')); } catch (e) { throw badRequest(e.message); }
    return { ok: true, note: 'Todas las sesiones se cerraron' };
  });
}
