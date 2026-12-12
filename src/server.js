import { config } from './config.js';
import { openDb, closeDb } from './db/index.js';
import { buildApp } from './api/app.js';
import { WorkerPool } from './queue/worker.js';
import { Scheduler } from './scheduler/scheduler.js';
import './handlers.js';

openDb();
const app = await buildApp({ logger: { level: config.env === 'production' ? 'warn' : 'info' } });
await app.listen({ host: config.host, port: config.port });
console.log(`WebFactory AI escuchando en http://${config.host}:${config.port}`);

const workers = new WorkerPool({ workerId: config.workerId });
const scheduler = new Scheduler();
if (!config.disableWorkers) workers.start();
if (!config.disableScheduler) scheduler.start();

async function shutdown(sig) {
  console.log(`${sig}: deteniendo…`);
  scheduler.stop();
  await workers.stop();   // espera a que terminen las tareas en curso
  await app.close();
  closeDb();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
