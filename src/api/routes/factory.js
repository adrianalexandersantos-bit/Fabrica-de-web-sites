import { q, parseJson } from '../../db/index.js';
import { factoryStats, kanban } from '../../analytics/queries.js';
import { getProduction, pauseProduction, resumeProduction, cancelProduction, retryProduction, approveProduction, rejectProduction, productionCost } from '../../pipeline/production.js';
import { setSetting } from '../../lib/settings.js';
import { logActivity } from '../../lib/events.js';
import { badRequest } from '../app.js';

const PREVIEW_CSP = "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'";

export default async function (app) {
  app.get('/api/factory/stats', async () => factoryStats());
  app.get('/api/factory/kanban', async (req) => kanban({ publishedDays: Number(req.query.published_days || 7) }));
  app.post('/api/factory/auto', async (req) => {
    const enabled = !!req.body?.enabled;
    setSetting('factory.auto_mode', enabled);
    logActivity({ action: enabled ? 'Modo automático activado' : 'Modo automático desactivado', label: req.user.username, status: 'info' });
    return { auto_mode: enabled };
  });

  app.get('/api/activity', async (req) => {
    const limit = Math.min(Number(req.query.limit || 50), 500);
    const before = Number(req.query.before || 0);
    const rows = before ? q.all('SELECT * FROM activity WHERE id < ? ORDER BY id DESC LIMIT ?', before, limit) : q.all('SELECT * FROM activity ORDER BY id DESC LIMIT ?', limit);
    return { items: rows.map(r => ({ ...r, data: parseJson(r.data) })) };
  });

  app.get('/api/productions/:id', async (req, reply) => {
    const p = getProduction(Number(req.params.id));
    if (!p) return reply.code(404).send({ error: 'No encontrada' });
    const logs = q.all('SELECT * FROM production_logs WHERE production_id = ? ORDER BY id', p.id).map(l => ({ ...l, data: parseJson(l.data) }));
    const tasks = q.all(`SELECT id, kind, status, attempts, max_attempts, run_at, last_error, created_at, finished_at FROM tasks WHERE json_extract(payload,'$.productionId') = ? ORDER BY id`, p.id);
    const usage = q.all('SELECT ts, model, operation, input_tokens, output_tokens, web_searches, cost_usd, ok, error FROM api_usage WHERE production_id = ? ORDER BY id', p.id);
    const opp = p.opportunity_id ? q.get('SELECT id, title, score, scores, sources, origin, research FROM opportunities WHERE id = ?', p.opportunity_id) : null;
    const domain = q.get('SELECT id, hostname, base_url FROM domains WHERE id = ?', p.domain_id);
    const page = p.page_id ? q.get('SELECT id, url, status FROM pages WHERE id = ?', p.page_id) : null;
    return {
      production: { ...p, html: undefined, has_html: !!p.html, spec: parseJson(p.spec), test_result: parseJson(p.test_result), review_result: parseJson(p.review_result), feedback: parseJson(p.feedback), cost_usd: productionCost(p.id), progress: Math.round(p.steps_done / p.steps_total * 100) },
      logs, tasks, usage, domain, page, opportunity: opp && { ...opp, scores: parseJson(opp.scores), sources: parseJson(opp.sources, []), research: parseJson(opp.research) },
    };
  });

  app.get('/api/productions/:id/preview', async (req, reply) => {
    const p = getProduction(Number(req.params.id));
    if (!p?.html) return reply.code(404).send({ error: 'Sin vista previa' });
    reply.header('content-security-policy', PREVIEW_CSP).type('text/html; charset=utf-8');
    return p.html;
  });

  const actions = { pause: pauseProduction, resume: resumeProduction, cancel: cancelProduction, retry: retryProduction, approve: (id, req) => approveProduction(id, req.user.username), reject: (id, req) => rejectProduction(id, req.body?.reason || `Rechazada por ${req.user.username}`) };
  app.post('/api/productions/:id/:action', async (req) => {
    const fn = actions[req.params.action];
    if (!fn) throw badRequest('Acción desconocida');
    if (!getProduction(Number(req.params.id))) throw badRequest('Producción inexistente');
    try { return { production: fn(Number(req.params.id), req) }; } catch (e) { throw badRequest(e.message); }
  });
}
