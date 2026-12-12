import { q, parseJson } from '../../db/index.js';
import { unpublishPage, getDomain, rebuildSite } from '../../publish/publisher.js';
import { createOptimization } from '../../pipeline/production.js';
import { enqueue } from '../../queue/queue.js';
import { badRequest } from '../app.js';
import { pagePerformance } from '../../engine/scoring.js';

const PREVIEW_CSP = "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'";

export default async function (app) {
  app.get('/api/pages', async (req) => {
    const where = ['1=1'], p = [];
    if (req.query.status) { where.push('p.status = ?'); p.push(req.query.status); }
    if (req.query.domain_id) { where.push('p.domain_id = ?'); p.push(Number(req.query.domain_id)); }
    if (req.query.type) { where.push('p.page_type = ?'); p.push(req.query.type); }
    if (req.query.q) { where.push('p.title LIKE ?'); p.push(`%${req.query.q}%`); }
    const rows = q.all(`SELECT p.id, p.title, p.url, p.slug, p.page_type, p.country, p.language, p.status, p.current_version, p.adsense_enabled, p.ga_enabled, p.indexed, p.index_checked_at,
      p.published_at, p.updated_at, p.is_demo, c.name category, d.hostname FROM pages p LEFT JOIN categories c ON c.id = p.category_id JOIN domains d ON d.id = p.domain_id
      WHERE ${where.join(' AND ')} ORDER BY p.published_at DESC LIMIT 500`, ...p);
    const perf = Object.fromEntries(pagePerformance({ days: 28 }).map(x => [x.id, x]));
    return { items: rows.map(r => ({ ...r, perf28: perf[r.id] ? { clicks: perf[r.id].clicks, impressions: perf[r.id].impressions, pageviews: perf[r.id].pageviews, revenue_est: perf[r.id].revenue_est, cost: perf[r.id].cost } : null })) };
  });

  app.get('/api/pages/:id', async (req, reply) => {
    const page = q.get('SELECT p.*, c.name category, d.hostname FROM pages p LEFT JOIN categories c ON c.id=p.category_id JOIN domains d ON d.id=p.domain_id WHERE p.id = ?', Number(req.params.id));
    if (!page) return reply.code(404).send({ error: 'No encontrada' });
    const versions = q.all('SELECT version, content_hash, note, created_at FROM page_versions WHERE page_id = ? ORDER BY version DESC', page.id);
    const productions = q.all('SELECT id, kind, stage, created_at, finished_at FROM productions WHERE page_id = ? ORDER BY id DESC', page.id);
    const gsc = q.all(`SELECT date, clicks, impressions, position FROM gsc_daily WHERE dimension='page' AND value = ? ORDER BY date DESC LIMIT 90`, page.url);
    const ga = q.all(`SELECT date, users, sessions, pageviews FROM ga4_daily WHERE dimension='page' AND domain_id = ? AND value = ? ORDER BY date DESC LIMIT 90`, page.domain_id, page.path);
    return { page: { ...page, fingerprint: undefined }, versions, productions, gsc, ga };
  });

  app.get('/api/pages/:id/versions/:v/preview', async (req, reply) => {
    const v = q.get('SELECT html FROM page_versions WHERE page_id = ? AND version = ?', Number(req.params.id), Number(req.params.v));
    if (!v) return reply.code(404).send({ error: 'No encontrada' });
    reply.header('content-security-policy', PREVIEW_CSP).type('text/html; charset=utf-8');
    return v.html;
  });

  app.post('/api/pages/:id/unpublish', async (req) => {
    try { return await unpublishPage(Number(req.params.id), req.body?.reason || `Manual (${req.user.username})`); } catch (e) { throw badRequest(e.message); }
  });
  app.post('/api/pages/:id/optimize', async (req) => {
    try { return { production: createOptimization(Number(req.params.id), req.body?.reason || 'Optimización manual', req.body?.feedback || []) }; } catch (e) { throw badRequest(e.message); }
  });
  // Restaurar una versión anterior: crea una producción de optimización con ese spec que pasa todos los controles.
  app.post('/api/pages/:id/rollback', async (req) => {
    const pageId = Number(req.params.id);
    const v = q.get('SELECT spec FROM page_versions WHERE page_id = ? AND version = ?', pageId, Number(req.body?.version));
    if (!v) throw badRequest('Versión inexistente');
    const prod = createOptimization(pageId, `Restaurar versión ${req.body.version}`);
    q.run('UPDATE productions SET spec = ? WHERE id = ?', v.spec, prod.id);
    q.run(`UPDATE tasks SET status='cancelled' WHERE status='queued' AND json_extract(payload,'$.productionId') = ?`, prod.id);
    q.run(`UPDATE productions SET stage='testing', state='waiting', html=NULL WHERE id = ?`, prod.id);
    const { renderPage } = await import('../../publish/render.js');
    const page = q.get('SELECT * FROM pages WHERE id = ?', pageId);
    const { html } = renderPage({ spec: parseJson(v.spec), pageType: page.page_type, domain: getDomain(page.domain_id), slug: page.slug, language: page.language, categoryId: page.category_id });
    q.run('UPDATE productions SET html = ?, steps_done = 1 WHERE id = ?', html, prod.id);
    enqueue('production.test', { productionId: prod.id }, { priority: 60, dedupeKey: `prod:${prod.id}:test` });
    return { production_id: prod.id };
  });
  app.post('/api/domains/:id/rebuild', async (req) => {
    const d = getDomain(Number(req.params.id));
    if (!d) throw badRequest('Dominio inexistente');
    const r = await rebuildSite(d);
    return { pages: r.pageCount, categories: r.categoryCount };
  });
}
