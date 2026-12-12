// Uso: npm run create-admin -- <usuario>   (pide la contraseña por stdin)
import readline from 'node:readline';
import { openDb } from '../src/db/index.js';
import { createUser, setPassword } from '../src/api/auth.js';
import { q } from '../src/db/index.js';

const username = process.argv[2];
if (!username) { console.error('Uso: npm run create-admin -- <usuario>'); process.exit(1); }
openDb();
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const password = process.env.ADMIN_PASSWORD || await new Promise(r => rl.question('Contraseña (mín. 12 caracteres): ', r));
rl.close();
const existing = q.get('SELECT id FROM users WHERE username = ?', username);
try {
  if (existing) { setPassword(existing.id, password); console.log('Contraseña actualizada.'); }
  else { createUser(username, password); console.log(`Administrador ${username} creado.`); }
} catch (e) { console.error(e.message); process.exit(1); }
