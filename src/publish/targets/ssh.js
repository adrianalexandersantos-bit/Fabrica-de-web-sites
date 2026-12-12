// Destino remoto por SSH/rsync (otro VPS u hosting de Hostinger con acceso SSH).
// La clave privada se guarda cifrada en `secrets` y se escribe temporalmente con permisos 0600.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getSecret } from '../../lib/crypto.js';

const run = promisify(execFile);
const SAFE = /^[A-Za-z0-9._\/-]+$/;

export function sshTarget({ host, port = 22, user, path: remoteRoot, key_secret = 'hostinger.ssh_key' }) {
  for (const [k, v] of Object.entries({ host, user, remoteRoot })) if (!v || !SAFE.test(v)) throw new Error(`Parámetro SSH inválido: ${k}`);
  async function withKey(fn) {
    const key = getSecret(key_secret);
    if (!key) throw new Error(`Falta la clave SSH (${key_secret})`);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wf-ssh-'));
    const keyFile = path.join(dir, 'id');
    await fs.writeFile(keyFile, key.endsWith('\n') ? key : key + '\n', { mode: 0o600 });
    try { return await fn(keyFile, dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
  }
  const sshArgs = (keyFile) => ['-i', keyFile, '-p', String(port), '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=15'];
  return {
    type: 'ssh',
    async writeFiles(files) {
      await withKey(async (keyFile, dir) => {
        const stage = path.join(dir, 'stage');
        for (const [rel, content] of Object.entries(files)) {
          if (rel.includes('..')) throw new Error(`Ruta inválida ${rel}`);
          const full = path.join(stage, rel);
          await fs.mkdir(path.dirname(full), { recursive: true });
          await fs.writeFile(full, content);
        }
        await run('rsync', ['-rz', '--chmod=D755,F644', '-e', ['ssh', ...sshArgs(keyFile)].join(' '), stage + '/', `${user}@${host}:${remoteRoot.replace(/\/$/, '')}/`], { timeout: 120000 });
      });
    },
    async removeDir(rel) {
      if (!SAFE.test(rel) || rel.includes('..') || !rel.trim()) throw new Error('Ruta inválida');
      await withKey((keyFile) => run('ssh', [...sshArgs(keyFile), `${user}@${host}`, 'rm', '-rf', '--', `${remoteRoot.replace(/\/$/, '')}/${rel}`], { timeout: 60000 }));
    },
    async readFile() { return null; },
    async check() {
      const { stdout } = await withKey((keyFile) => run('ssh', [...sshArgs(keyFile), `${user}@${host}`, 'test', '-w', remoteRoot, '&&', 'echo', 'ok'], { timeout: 30000 }));
      return { ok: stdout.trim() === 'ok', detail: stdout.trim() === 'ok' ? `Escritura permitida en ${host}:${remoteRoot}` : 'Sin permisos de escritura' };
    },
  };
}
