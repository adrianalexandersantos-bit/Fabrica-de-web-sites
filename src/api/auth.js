import { q, nowIso } from '../db/index.js';
import { hashPassword, verifyPassword, randomToken, sha256 } from '../lib/crypto.js';
import { config } from '../config.js';

const SESSION_DAYS = 14;
export const COOKIE = 'wf_session';

export function createUser(username, password) {
  if (!/^[a-zA-Z0-9_.-]{3,40}$/.test(username)) throw new Error('Usuario inválido (3–40 caracteres alfanuméricos)');
  if (String(password).length < 12) throw new Error('La contraseña debe tener al menos 12 caracteres');
  return q.run('INSERT INTO users (username, password_hash) VALUES (?, ?)', username, hashPassword(password)).lastInsertRowid;
}

export function setPassword(userId, password) {
  if (String(password).length < 12) throw new Error('La contraseña debe tener al menos 12 caracteres');
  q.run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(password), userId);
  q.run('DELETE FROM sessions WHERE user_id = ?', userId);
}

export function login(username, password, { ip, ua } = {}) {
  const u = q.get('SELECT * FROM users WHERE username = ?', username);
  // Verificación constante aunque el usuario no exista (evita enumeración por tiempo).
  const ok = verifyPassword(password, u?.password_hash || 'scrypt$00$00');
  if (!u || !ok) return null;
  const token = randomToken();
  q.run('INSERT INTO sessions (id, user_id, expires_at, ip, user_agent) VALUES (?,?,?,?,?)', sha256(token), u.id, new Date(Date.now() + SESSION_DAYS * 86400e3).toISOString(), ip || null, (ua || '').slice(0, 200));
  q.run('UPDATE users SET last_login_at = ? WHERE id = ?', nowIso(), u.id);
  return { token, user: { id: u.id, username: u.username } };
}

export function sessionUser(token) {
  if (!token) return null;
  const s = q.get(`SELECT s.*, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ?`, sha256(token), nowIso());
  return s ? { id: s.user_id, username: s.username } : null;
}

export function logout(token) { if (token) q.run('DELETE FROM sessions WHERE id = ?', sha256(token)); }

export const cookieOptions = () => ({ path: '/', httpOnly: true, sameSite: 'strict', secure: config.cookieSecure, maxAge: SESSION_DAYS * 86400 });
