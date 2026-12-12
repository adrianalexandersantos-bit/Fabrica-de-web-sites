// Destino local: el panel corre en el mismo VPS de Hostinger que sirve los sitios
// (nginx apunta a <path>). Escritura atómica: archivo temporal + rename.
import fs from 'node:fs/promises';
import path from 'node:path';

function safeJoin(root, rel) {
  const full = path.resolve(root, rel);
  if (!full.startsWith(path.resolve(root) + path.sep) && full !== path.resolve(root)) throw new Error(`Ruta fuera del sitio: ${rel}`);
  return full;
}

export function localFsTarget({ path: root }) {
  if (!root || !path.isAbsolute(root)) throw new Error('localfs requiere una ruta absoluta');
  return {
    type: 'localfs',
    async writeFiles(files) {
      for (const [rel, content] of Object.entries(files)) {
        const full = safeJoin(root, rel);
        await fs.mkdir(path.dirname(full), { recursive: true });
        const tmp = `${full}.tmp-${process.pid}-${Date.now()}`;
        await fs.writeFile(tmp, content);
        await fs.rename(tmp, full);
      }
    },
    async removeDir(rel) { await fs.rm(safeJoin(root, rel), { recursive: true, force: true }); },
    async readFile(rel) { try { return await fs.readFile(safeJoin(root, rel), 'utf8'); } catch { return null; } },
    async check() {
      await fs.mkdir(root, { recursive: true });
      const probe = safeJoin(root, '.wf-write-test');
      await fs.writeFile(probe, String(Date.now())); await fs.rm(probe);
      return { ok: true, detail: `Escritura correcta en ${root}` };
    },
  };
}
