import { q, parseJson, nowIso } from '../../db/index.js';
import { createOpportunity } from '../../engine/opportunities.js';
import { createProductionFromOpportunity } from '../../pipeline/production.js';
import { categoryPerformance } from '../../engine/scoring.js';
import { recentDiscoveryRuns } from '../../engine/cycle.js';
import { enqueue } from '../../queue/queue.js';
import { badRequest } from '../app.js';

export default async function (app) {
  app.get('/api/opportunities', async (req) => {
    const where = ['1=1'], p = [];
    if (req.query.status) { where.push('o.status = ?'); p.push(req.query.status); }
    if (req.query.country) { where.push('o.country = ?'); p.push(req.query.country.toUpperCase()); }
    if (req.query.origin) { where.push('o.origin = ?'); p.push(req.query.origin); }
    const rows = q.all(`SELECT o.*, c.name category FROM opportunities o LEFT JOIN categories c ON c.id = o.category_id WHERE ${where.join(' AND ')} ORDER BY o.score DESC, o.id DESC LIMIT 500`, ...p);
    return { items: rows.map(r => ({ ...r, scores: parseJson(r.scores, {}), sources: parseJson(r.sources, []), risks: parseJson(r.risks, []), research: parseJson(r.research) })) };
  });
  app.get('/api/opportunities/:id', async (req, reply) => {
    const r = q.get('SELECT o.*, c.name category FROM opportunities o LEFT JOIN categories c ON c.id = o.category_id WHERE o.id = ?', Number(req.params.id));
    if (!r) return reply.code(404).send({ error: 'No encontrada' });
    const usage = q.all('SELECT ts, model, operation, cost_usd, web_searches, ok FROM api_usage WHERE opportunity_id = ? ORDER BY id', r.id);
    return { opportunity: { ...r, scores: parseJson(r.scores, {}), sources: parseJson(r.sources, []), risks: parseJson(r.risks, []), research: parseJson(r.research) }, usage };
  });
  app.post('/api/opportunities', async (req) => {
    const b = req.body || {};
    if (!b.title || !b.page_type) throw badRequest('title y page_type son obligatorios');
    const r = createOpportunity({ title: String(b.title), page_type: b.page_type, category: b.category, keyword: b.keyword, country: b.country, language: b.language, rationale: b.rationale, domain_id: b.domain_id ? Number(b.domain_id) : null, origin: 'manual' });
    if (!r.opportunity) throw badRequest(r.skipped);
    return r;
  });
  app.post('/api/opportunities/:id/research', async (req) => {
    const o = q.get('SELECT * FROM opportunities WHERE id = ?', Number(req.params.id));
    if (!o) throw badRequest('No existe');
    if (o.status === 'error') q.run(`UPDATE opportunities SET status='detected' WHERE id=?`, o.id);
    return { task: enqueue('opportunity.research', { opportunityId: o.id }, { priority: 80, dedupeKey: `opp:${o.id}:research` }) };
  });
  app.post('/api/opportunities/:id/produce', async (req) => {
    try { return { production: createProductionFromOpportunity(Number(req.params.id), { priority: 90 }) }; } catch (e) { throw badRequest(e.message); }
  });
  app.post('/api/opportunities/:id/reject', async (req) => {
    q.run(`UPDATE opportunities SET status='rejected', status_reason=?, updated_at=? WHERE id=? AND status NOT IN ('queued','converted')`, req.body?.reason || `Rechazada por ${req.user.username}`, nowIso(), Number(req.params.id));
    return { ok: true };
  });
  app.get('/api/categories', async () => ({ items: q.all('SELECT c.*, (SELECT COUNT(*) FROM pages p WHERE p.category_id=c.id AND p.status=\'published\') pages FROM categories c ORDER BY name') }));
  app.get('/api/categories/performance', async (req) => ({ items: categoryPerformance({ days: Number(req.query.days || 28) }), note: 'Ingresos por categoría estimados: AdSense de cada dominio repartido según páginas vistas (GA4)' }));
  app.get('/api/discovery/runs', async () => ({ items: recentDiscoveryRuns(20) }));
  app.post('/api/discovery/run', async () => ({ task: enqueue('engine.discover', {}, { priority: 80, dedupeKey: 'sched:discover' }) }));
  app.post('/api/analyze/run', async () => ({ task: enqueue('engine.analyze', {}, { priority: 80, dedupeKey: 'sched:analyze' }) }));
}
