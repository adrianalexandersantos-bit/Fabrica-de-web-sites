import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setupDb, tmpDir, staticServer, addDomain, bmiSpec, goodReview, researchResult } from './helpers.js';
import { q, parseJson } from '../src/db/index.js';
import { setSetting } from '../src/lib/settings.js';
import { setMockProvider } from '../src/ai/provider.js';
import { WorkerPool } from '../src/queue/worker.js';
import { enqueue } from '../src/queue/queue.js';
import '../src/handlers.js';
import { createOpportunity } from '../src/engine/opportunities.js';
import { autopilotTick } from '../src/engine/cycle.js';
import { approveProduction, retryProduction, createProductionFromOpportunity } from '../src/pipeline/production.js';
import { kanban, factoryStats } from '../src/analytics/queries.js';
import { unpublishPage } from '../src/publish/publisher.js';
import { bus } from '../src/lib/events.js';

let site, root, domainId, pool;
const calls = [];
let specFor = () => bmiSpec();

before(async () => {
  setupDb();
  root = tmpDir('wf-site-');
  site = await staticServer(root);
  domainId = addDomain({ baseUrl: site.url, root });
  setSetting('quality.browser_smoke_test', 'auto');
  setMockProvider(async (req) => {
    calls.push(req.operation);
    if (req.operation === 'research') return researchResult();
    if (req.operation === 'build') return { json: specFor(req), usage: { input_tokens: 4000, output_tokens: 6000 } };
    if (req.operation === 'review') return { json: goodReview, usage: { input_tokens: 3000, output_tokens: 300 } };
    throw new Error(`operación inesperada ${req.operation}`);
  });
  pool = new WorkerPool({ workerId: 'test', concurrency: 2 });
});
after(() => site.close());

test('ciclo completo: oportunidad → investigación → construir → comprobar → revisar → aprobar → publicar', async () => {
  const events = [];
  const listener = (e) => events.push(e.type);
  bus.on('event', listener);

  const { opportunity } = createOpportunity({ title: 'BMI calculator metric', page_type: 'calculator', category: 'Health calculators', country: 'US', language: 'en', origin: 'manual' });
  assert.equal(opportunity.status, 'detected');
  assert.equal(kanban().columns.find(c => c.id === 'detected').total, 1);

  enqueue('opportunity.research', { opportunityId: opportunity.id });
  await pool.drain();
  const researched = q.get('SELECT * FROM opportunities WHERE id=?', opportunity.id);
  assert.equal(researched.status, 'researched', researched.status_reason);
  assert.equal(parseJson(researched.sources).length, 2, 'fuentes reales de la búsqueda');
  assert.ok(researched.score > 0.55);

  const prod = createProductionFromOpportunity(opportunity.id);
  assert.equal(prod.stage, 'queued');
  await pool.drain();
  let p = q.get('SELECT * FROM productions WHERE id=?', prod.id);
  assert.equal(p.stage, 'awaiting_approval', p.error);
  assert.equal(p.steps_done, 3);
  const tr = parseJson(p.test_result);
  assert.ok(tr.passed && tr.cases.length >= 5);
  assert.ok(tr.browser, 'se ejecutó la prueba en navegador');
  const rv = parseJson(p.review_result);
  assert.ok(rv.passed, JSON.stringify(rv.checks.filter(c => !c.ok)));
  assert.deepEqual(rv.checks.map(c => c.id), ['functional', 'correct_results', 'value', 'unique', 'original', 'policy', 'mobile', 'cost', 'sources', 'security']);

  approveProduction(prod.id);
  await pool.drain();
  p = q.get('SELECT * FROM productions WHERE id=?', prod.id);
  assert.equal(p.stage, 'published', p.error);
  assert.equal(p.steps_done, 6);

  const page = q.get('SELECT * FROM pages WHERE id=?', p.page_id);
  assert.equal(page.status, 'published');
  assert.equal(page.url, `${site.url}/bmi-calculator/`);
  assert.equal(page.adsense_enabled, 0, 'dominio sin aprobación AdSense => sin anuncios');
  assert.equal(page.ga_enabled, 1);
  const html = fs.readFileSync(path.join(root, 'bmi-calculator/index.html'), 'utf8');
  assert.match(html, /gtag\/js\?id=G-TEST123/);
  assert.ok(!html.includes('adsbygoogle'));
  const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
  assert.ok(sitemap.includes(page.url));
  for (const f of ['index.html', 'robots.txt', 'privacy/index.html', 'about/index.html', 'contact/index.html', 'category/health-calculators/index.html']) assert.ok(fs.existsSync(path.join(root, f)), f);
  assert.ok(!fs.existsSync(path.join(root, 'ads.txt')), 'sin ads.txt sin aprobación');
  assert.equal(q.get('SELECT COUNT(*) n FROM page_versions WHERE page_id=?', page.id).n, 1);
  assert.equal(q.get(`SELECT status FROM opportunities WHERE id=?`, opportunity.id).status, 'converted');

  const actions = q.all('SELECT action FROM activity ORDER BY id').map(a => a.action);
  for (const a of ['Nueva oportunidad detectada', 'Investigación completada', 'Página creada', 'Prueba aprobada', 'Pendiente de aprobación', 'Sitemap actualizado', 'Publicación completada']) assert.ok(actions.includes(a), a);
  assert.ok(events.includes('activity') && events.includes('production'), 'eventos SSE emitidos');
  bus.off('event', listener);

  const cost = q.get('SELECT SUM(cost_usd) c FROM api_usage WHERE production_id=?', prod.id).c;
  assert.ok(cost > 0, 'costo registrado por producción');
  const stats = factoryStats();
  assert.equal(stats.published_today.value, 1);
  assert.equal(stats.total_public.value, 1);
  assert.equal(stats.avg_cost_usd.kind, 'estimated');
  assert.equal(kanban().columns.find(c => c.id === 'published').cards[0].progress, 100);
});

test('rechaza duplicados en revisión', async () => {
  const { opportunity } = createOpportunity({ title: 'Adult body mass index tool', page_type: 'calculator', category: 'Health calculators', origin: 'manual' });
  q.run(`UPDATE opportunities SET status='researched', score=0.9 WHERE id=?`, opportunity.id);
  const prod = createProductionFromOpportunity(opportunity.id);
  await pool.drain();
  const p = q.get('SELECT * FROM productions WHERE id=?', prod.id);
  assert.equal(p.stage, 'rejected');
  assert.match(p.error, /No duplica|Tema duplicado/);
});

test('modo flexible: tras un intento de corrección, pasa a aprobación con las pruebas fallidas como aviso', async () => {
  setSetting('factory.max_build_attempts', 3);
  specFor = () => { const s = bmiSpec({ title: 'Hip to waist ratio tool' }); s.tool.examples[0].expected[0].value = 99; return s; };
  const { opportunity } = createOpportunity({ title: 'Hip to waist ratio tool', page_type: 'calculator', origin: 'manual' });
  q.run(`UPDATE opportunities SET status='researched', score=0.9 WHERE id=?`, opportunity.id);
  setSetting('quality.max_similarity', 0.99);
  const prod = createProductionFromOpportunity(opportunity.id);
  await pool.drain();
  const p = q.get('SELECT * FROM productions WHERE id=?', prod.id);
  assert.equal(p.stage, 'awaiting_approval', p.error);
  assert.equal(p.attempts, 2, 'un intento de corrección');
  assert.ok(q.get(`SELECT 1 FROM production_logs WHERE production_id=? AND message LIKE 'Pasa a revisión con%'`, prod.id));
  q.run(`UPDATE productions SET stage='cancelled' WHERE id=?`, prod.id);
  setSetting('quality.max_similarity', 0.45);
  specFor = () => bmiSpec();
});

test('pruebas fallidas devuelven a construcción con retroalimentación y agotan intentos', async () => {
  setSetting('quality.strictness', 'strict');
  setSetting('factory.max_build_attempts', 2);
  specFor = () => { const s = bmiSpec({ title: 'Waist to height ratio calculator' }); s.tool.examples[0].expected[0].value = 99; return s; };
  const { opportunity } = createOpportunity({ title: 'Waist to height ratio calculator', page_type: 'calculator', origin: 'manual' });
  q.run(`UPDATE opportunities SET status='researched', score=0.9 WHERE id=?`, opportunity.id);
  const prod = createProductionFromOpportunity(opportunity.id);
  await pool.drain();
  const p = q.get('SELECT * FROM productions WHERE id=?', prod.id);
  assert.equal(p.stage, 'error');
  assert.equal(p.failed_stage, 'building', 'reintento reconstruye');
  assert.match(p.error, /Sin superar testing/);
  assert.equal(p.attempts, 2);
  assert.match(parseJson(p.feedback)[0], /esperado 99/);
  assert.equal(kanban().columns.find(c => c.id === 'error').total, 1);

  // Reintento manual con un spec correcto
  specFor = () => bmiSpec({ title: 'Waist to height ratio calculator', sections: bmiSpec().sections.map(s => ({ ...s, paragraphs: s.paragraphs.map(x => x.replace(/BMI|body mass index/g, 'waist ratio metric')) })) });
  setSetting('factory.approval_mode', 'auto');
  setSetting('quality.max_similarity', 0.95);
  retryProduction(prod.id);
  await pool.drain();
  const p2 = q.get('SELECT * FROM productions WHERE id=?', prod.id);
  assert.equal(p2.stage, 'published', p2.error);
  setSetting('factory.approval_mode', 'manual');
  setSetting('quality.max_similarity', 0.45);
  setSetting('quality.strictness', 'flexible');
  specFor = () => bmiSpec();
});

test('presupuesto: la producción se pospone sin perder intentos', async () => {
  setSetting('budget.daily_usd', 0.0001);
  const { opportunity } = createOpportunity({ title: 'Ideal weight calculator', page_type: 'calculator', origin: 'manual' });
  q.run(`UPDATE opportunities SET status='researched', score=0.9 WHERE id=?`, opportunity.id);
  const prod = createProductionFromOpportunity(opportunity.id);
  await pool.drain();
  const t = q.get(`SELECT * FROM tasks WHERE kind='production.build' AND json_extract(payload,'$.productionId')=? ORDER BY id DESC`, prod.id);
  assert.equal(t.status, 'queued');
  assert.match(t.last_error, /Presupuesto diario/);
  assert.ok(t.run_at > new Date().toISOString());
  assert.ok(q.get(`SELECT 1 FROM activity WHERE action='Presupuesto alcanzado'`));
  q.run(`UPDATE tasks SET status='cancelled' WHERE id=?`, t.id);
  setSetting('budget.daily_usd', 5);
});

test('AdSense sólo en dominios aprobados (incluye ads.txt) y despublicación', async () => {
  const root2 = tmpDir('wf-site2-');
  const site2 = await staticServer(root2);
  const d2 = addDomain({ baseUrl: site2.url, root: root2, adsense: 'approved', hostname: 'money.example.com' });
  setSetting('factory.approval_mode', 'auto');
  specFor = () => bmiSpec({ title: 'Loan payment calculator', sections: [{ heading: 'How loans work', paragraphs: Array(8).fill('Amortized loans spread repayment over equal monthly installments that combine principal and interest; early payments are mostly interest while later payments mostly reduce principal, which you can verify in any amortization table from your lender or regulator.') }, { heading: 'Rates', paragraphs: ['APR includes fees.'] }] });
  const { opportunity } = createOpportunity({ title: 'Loan payment calculator', page_type: 'calculator', origin: 'manual', domain_id: d2 });
  q.run(`UPDATE opportunities SET status='researched', score=0.9 WHERE id=?`, opportunity.id);
  const prod = createProductionFromOpportunity(opportunity.id);
  await pool.drain();
  const p = q.get('SELECT * FROM productions WHERE id=?', prod.id);
  assert.equal(p.stage, 'published', p.error);
  const page = q.get('SELECT * FROM pages WHERE id=?', p.page_id);
  assert.equal(page.adsense_enabled, 1);
  assert.match(fs.readFileSync(path.join(root2, `${page.slug}/index.html`), 'utf8'), /adsbygoogle\.js\?client=ca-pub-1234567890123456/);
  assert.equal(fs.readFileSync(path.join(root2, 'ads.txt'), 'utf8').trim(), 'google.com, pub-1234567890123456, DIRECT, f08c47fec0942fa0');

  await unpublishPage(page.id, 'test');
  assert.ok(!fs.existsSync(path.join(root2, page.slug)));
  assert.ok(!fs.readFileSync(path.join(root2, 'sitemap.xml'), 'utf8').includes(page.url));
  assert.equal(q.get('SELECT status FROM pages WHERE id=?', page.id).status, 'unpublished');
  assert.equal(q.get('SELECT COUNT(*) n FROM page_versions WHERE page_id=?', page.id).n, 1, 'conserva historial');
  await site2.close();
  setSetting('factory.approval_mode', 'manual');
});

test('piloto automático: respeta modo, capacidad y se detiene sin oportunidades de calidad', async () => {
  assert.equal(autopilotTick().skipped, 'Modo automático desactivado');
  setSetting('factory.auto_mode', true);
  setSetting('factory.max_pages_per_day', 100);
  setSetting('factory.min_opportunity_score', 0.99);
  const r = autopilotTick();
  assert.equal(r.started, 0);
  // Sin temas pendientes: adelanta la búsqueda de temas nuevos en vez de quedarse quieta.
  assert.equal(r.discovering, true);
  assert.ok(q.get(`SELECT 1 FROM tasks WHERE kind='engine.discover' AND status='queued'`));
  assert.ok(q.get(`SELECT 1 FROM activity WHERE action='Buscando temas nuevos'`));
  q.run(`UPDATE tasks SET status='cancelled' WHERE status='queued'`);
  // Una búsqueda reciente: no se repite antes de 6 h y se avisa de que no hay temas con calidad.
  q.run(`INSERT INTO discovery_runs (started_at) VALUES (?)`, new Date().toISOString());
  assert.equal(autopilotTick().discovering, undefined);
  assert.ok(q.get(`SELECT 1 FROM activity WHERE action='Sin oportunidades con calidad suficiente'`));
  setSetting('factory.min_opportunity_score', 0.5);
  const { opportunity } = createOpportunity({ title: 'Body fat percentage calculator navy method', page_type: 'calculator', origin: 'discovery', category: 'Fitness tools' });
  q.run(`UPDATE opportunities SET status='researched', score=0.8 WHERE id=?`, opportunity.id);
  const r2 = autopilotTick();
  assert.equal(r2.started, 1);
  assert.equal(q.get('SELECT status FROM opportunities WHERE id=?', opportunity.id).status, 'queued');
  q.run(`UPDATE tasks SET status='cancelled' WHERE status='queued'`);
  setSetting('factory.max_pages_per_day', 1);
  assert.equal(autopilotTick().started, 0, 'capacidad diaria alcanzada');
  setSetting('factory.auto_mode', false);
});

test('verificación de AdSense: metaetiqueta con dominio pendiente, sin script de anuncios', async () => {
  const { renderPage } = await import('../src/publish/render.js');
  const { buildSiteFiles } = await import('../src/publish/site.js');
  const domain = { id: 999, hostname: 'pending.example.com', base_url: 'https://pending.example.com', site_name: 'P', default_language: 'en', adsense_status: 'pending', adsense_client_id: 'ca-pub-2222222222222222', ga4_measurement_id: null };
  const { html, adsenseOn } = renderPage({ spec: bmiSpec(), pageType: 'calculator', domain, slug: 'bmi', language: 'en', categoryId: null, monetize: true });
  assert.equal(adsenseOn, false);
  assert.match(html, /<meta name="google-adsense-account" content="ca-pub-2222222222222222">/);
  assert.doesNotMatch(html, /adsbygoogle/);
  const { files } = buildSiteFiles(domain);
  assert.match(files['index.html'], /google-adsense-account/);
  assert.equal(files['ads.txt'], undefined);
});
