// Configuración de proceso. Los parámetros de negocio (presupuestos, umbrales,
// capacidad) viven en la tabla `settings` y se editan desde el panel.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
if (process.env.NODE_ENV !== 'test') loadDotEnv();

const env = process.env;

export const config = {
  root: ROOT,
  env: env.NODE_ENV || 'production',
  isTest: env.NODE_ENV === 'test',
  host: env.HOST || '127.0.0.1',
  port: Number(env.PORT || 3070),
  // URL pública del panel (para OAuth callback). Ej: https://panel.midominio.com
  publicUrl: env.PANEL_PUBLIC_URL || `http://127.0.0.1:${env.PORT || 3070}`,
  dataDir: env.DATA_DIR || path.join(ROOT, 'data'),
  dbFile: env.DB_FILE || path.join(env.DATA_DIR || path.join(ROOT, 'data'), 'webfactory.db'),
  // Clave maestra (32 bytes en hex o base64) para cifrar credenciales en la BD.
  masterKey: env.MASTER_KEY || '',
  // Carpeta donde se publican los sitios (servidos por Caddy/nginx) e IP pública del VPS (para comprobar DNS).
  sitesRoot: env.SITES_ROOT || '/var/www/sites',
  publicIp: env.PUBLIC_IP || '',
  workerId: env.WORKER_ID || `w-${process.pid}`,
  disableWorkers: env.DISABLE_WORKERS === '1',
  disableScheduler: env.DISABLE_SCHEDULER === '1',
  cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === '1' : env.NODE_ENV === 'production',
};

export function ensureDataDir() {
  fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });
}
