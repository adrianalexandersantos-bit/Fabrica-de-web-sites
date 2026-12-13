import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { setupDb, researchResult } from './helpers.js';
import { q } from '../src/db/index.js';
import { setSetting, getSetting } from '../src/lib/settings.js';
import { setMockProvider } from '../src/ai/provider.js';
import { WorkerPool } from '../src/queue/worker.js';
import { enqueue } from '../src/queue/queue.js';
import '../src/handlers.js';
import { createOpportunity } from '../src/engine/opportunities.js';

const calls = [];
let pool;
before(() => {
  setupDb();
  setMockProvider(async (req) => { calls.push(req); return researchResult(); });
  pool = new WorkerPool({ workerId: 'eco', concurrency: 1 });
});

test('el modo económico viene activado por defecto', () => assert.equal(getSetting('ai.economy_mode'), true));

test('con fuentes del descubrimiento, la investigación no vuelve a buscar en la web', async () => {
  const { opportunity } = createOpportunity({ title: 'Calculadora de interés compuesto', page_type: 'calculator', category: 'Finanzas',
    sources: [{ url: 'https://example.org/foro', title: 'Foro', kind: 'web_search' }] });
  enqueue('opportunity.research', { opportunityId: opportunity.id });
  await pool.drain();
  const r = calls.find(c => c.operation === 'research');
  assert.equal(r.webSearch, false);
  assert.match(r.prompt, /example\.org\/foro/);
});

test('sin fuentes, hace una sola búsqueda', async () => {
  calls.length = 0;
  const { opportunity } = createOpportunity({ title: 'Conversor de tallas de zapatos', page_type: 'converter', category: 'Moda' });
  enqueue('opportunity.research', { opportunityId: opportunity.id });
  await pool.drain();
  const r = calls.find(c => c.operation === 'research');
  assert.equal(r.webSearch, true);
  assert.equal(r.maxWebSearches, 1);
});

test('desactivado, investiga con búsqueda web completa', async () => {
  calls.length = 0; setSetting('ai.economy_mode', false);
  const { opportunity } = createOpportunity({ title: 'Generador de nombres para mascotas', page_type: 'generator', category: 'Mascotas',
    sources: [{ url: 'https://example.org/m', title: 'M', kind: 'web_search' }] });
  enqueue('opportunity.research', { opportunityId: opportunity.id });
  await pool.drain();
  const r = calls.find(c => c.operation === 'research');
  assert.equal(r.webSearch, true);
  assert.equal(r.maxWebSearches, undefined);
  setSetting('ai.economy_mode', true);
});
