import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, ensureDataDir } from '../config.js';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

let db = null;

export function nowIso() { return new Date().toISOString(); }

/** Abre (o devuelve) la conexión. `file` permite BD aisladas en tests. */
export function openDb(file = config.dbFile) {
  if (db) return db;
  if (file !== ':memory:') ensureDataDir();
  db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  migrate(db);
  return db;
}

export function getDb() {
  if (!db) return openDb();
  return db;
}

export function closeDb() {
  if (db) { db.close(); db = null; }
}

/** Migraciones aditivas: nunca borran datos existentes. */
export function migrate(conn) {
  conn.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)`);
  const applied = new Set(conn.prepare('SELECT name FROM schema_migrations').all().map(r => r.name));
  const files = fs.readdirSync(MIGRATIONS_DIR).filter(f => f.endsWith('.sql')).sort();
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    conn.exec('BEGIN');
    try {
      conn.exec(sql);
      conn.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(f, nowIso());
      conn.exec('COMMIT');
    } catch (e) {
      conn.exec('ROLLBACK');
      throw new Error(`Migración ${f} falló: ${e.message}`);
    }
  }
}

/** Ejecuta fn dentro de una transacción. */
export function tx(fn) {
  const conn = getDb();
  conn.exec('BEGIN IMMEDIATE');
  try {
    const r = fn(conn);
    conn.exec('COMMIT');
    return r;
  } catch (e) {
    conn.exec('ROLLBACK');
    throw e;
  }
}

export const q = {
  get: (sql, ...p) => getDb().prepare(sql).get(...p),
  all: (sql, ...p) => getDb().prepare(sql).all(...p),
  run: (sql, ...p) => getDb().prepare(sql).run(...p),
};

export function parseJson(v, fallback = null) {
  if (v == null || v === '') return fallback;
  try { return JSON.parse(v); } catch { return fallback; }
}
