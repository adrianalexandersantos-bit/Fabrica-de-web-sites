import crypto from 'node:crypto';
import { config } from '../config.js';
import { q, nowIso } from '../db/index.js';

// ---- Contraseñas (scrypt) ----
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
export function verifyPassword(password, stored) {
  const [alg, saltHex, hashHex] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const hash = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(hashHex, 'hex');
  return expected.length === hash.length && crypto.timingSafeEqual(expected, hash);
}

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (n = 32) => crypto.randomBytes(n).toString('base64url');

// ---- Cifrado de credenciales (AES-256-GCM con MASTER_KEY) ----
let testKey = null;
function masterKey() {
  const raw = config.masterKey || (config.isTest ? (testKey ??= crypto.randomBytes(32).toString('hex')) : '');
  if (!raw) throw new Error('MASTER_KEY no configurada: no se pueden guardar credenciales cifradas.');
  const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (buf.length !== 32) throw new Error('MASTER_KEY debe tener 32 bytes (64 hex o base64).');
  return buf;
}
export function hasMasterKey() {
  try { masterKey(); return true; } catch { return false; }
}

export function setSecret(name, value) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', masterKey(), iv);
  const ct = Buffer.concat([c.update(typeof value === 'string' ? value : JSON.stringify(value), 'utf8'), c.final()]);
  q.run(`INSERT INTO secrets (name, ciphertext, iv, tag, updated_at) VALUES (?,?,?,?,?)
         ON CONFLICT(name) DO UPDATE SET ciphertext=excluded.ciphertext, iv=excluded.iv, tag=excluded.tag, updated_at=excluded.updated_at`,
    name, ct.toString('base64'), iv.toString('base64'), c.getAuthTag().toString('base64'), nowIso());
}
export function getSecret(name) {
  const row = q.get('SELECT * FROM secrets WHERE name = ?', name);
  if (!row) return null;
  const d = crypto.createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(row.iv, 'base64'));
  d.setAuthTag(Buffer.from(row.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(row.ciphertext, 'base64')), d.final()]).toString('utf8');
}
export function getSecretJson(name) {
  const v = getSecret(name);
  if (v == null) return null;
  try { return JSON.parse(v); } catch { return v; }
}
export function deleteSecret(name) { q.run('DELETE FROM secrets WHERE name = ?', name); }
export function secretMeta(name) {
  const row = q.get('SELECT updated_at FROM secrets WHERE name = ?', name);
  return row ? { configured: true, updated_at: row.updated_at } : { configured: false };
}
