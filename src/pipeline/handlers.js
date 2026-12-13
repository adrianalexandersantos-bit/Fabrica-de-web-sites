// Handlers de la cola para cada etapa de producción.
import { q, nowIso, parseJson } from '../db/index.js';
import { enqueue } from '../queue/queue.js';
import { registerHandler } from '../queue/worker.js';
import { logActivity } from '../lib/events.js';
import { getSetting } from '../lib/settings.js';
import { BudgetExceededError, NonRetryableError } from '../lib/errors.js';
import { aiCall } from '../ai/provider.js';
import { BUILDER_SYSTEM, buildPrompt, REVIEW_SYSTEM, reviewPrompt, REVIEW_SCHEMA } from '../ai/prompts.js';
import { getPageType, specSchemaFor, validateSpec } from '../pagetypes/registry.js';
import { renderPage } from '../publish/render.js';
import { runQualityGate } from '../quality/gate.js';
import { smokeTest, browserAvailable } from '../quality/browser.js';
import { publishProduction } from '../publish/publisher.js';
import { getProduction, setStage, updateProduction, prodLog, failProduction, productionCost } from './production.js';

const domainOf = (p) => q.get('SELECT * FROM domains WHERE id = ?', p.domain_id);
const catName = (id) => (id ? q.get('SELECT name FROM categories WHERE id=?', id)?.name : null);

function activity(p, action, status = 'ok', extra = {}) {
  return logActivity({ action, page: p.name, category: catName(p.category_id), country: p.country, domain: domainOf(p)?.hostname, status, productionId: p.id, costUsd: productionCost(p.id), ...extra });
}

/** Ejecuta una etapa: ignora producciones pausadas/canceladas y marca error terminal. */
function stage(kind, stageName, fn) {
  registerHandler(kind, async (payload, task) => {
    const p = getProduction(payload.productionId);
    if (!p) return { skipped: 'missing' };
    if (p.state === 'paused' || ['cancelled', 'rejected', 'published'].includes(p.stage)) return { skipped: p.state === 'paused' ? 'paused' : p.stage };
    try {
      return await fn(p, task);
    } catch (e) {
      if (e instanceof BudgetExceededError) {
        updateProduction(p.id, { state: 'waiting' });
        prodLog(p.id, `${e.message}. Se reanudará automáticamente.`, { level: 'warn', stage: stageName });
        if (!q.get(`SELECT 1 FROM activity WHERE action='Presupuesto alcanzado' AND ts > ?`, new Date(Date.now() - 3600e3).toISOString())) {
          logActivity({ action: 'Presupuesto alcanzado', label: e.message, status: 'warn' });
        }
        throw e;
      }
      const terminal = e instanceof NonRetryableError || task.attempts >= task.max_attempts;
      if (terminal) failProduction(p.id, stageName, e);
      else prodLog(p.id, `Fallo temporal (intento ${task.attempts}/${task.max_attempts}): ${e.message}`, { level: 'warn', stage: stageName });
      throw e;
    }
  });
}

/** Devuelve a construcción con retroalimentación o marca error si se agotaron intentos. */
function sendBackToBuild(p, problems, stageName) {
  const max = Number(getSetting('factory.max_build_attempts'));
  if (p.attempts >= max) {
    // El reintento debe reconstruir (el spec actual no supera la etapa).
    failProduction(p.id, 'building', new Error(`Sin superar ${stageName} tras ${p.attempts} intentos: ${problems.slice(0, 4).join('; ')}`));
    return { failed: true };
  }
  updateProduction(p.id, { feedback: JSON.stringify(problems), stage: 'queued', state: 'waiting' });
  prodLog(p.id, `Devuelta a construcción con ${problems.length} correcciones`, { level: 'warn', stage: stageName, data: problems });
  enqueue('production.build', { productionId: p.id }, { priority: p.priority, dedupeKey: `prod:${p.id}:build` });
  return { sentBack: true };
}

// ---------- 1. Construir ----------
stage('production.build', 'building', async (p) => {
  const pt = getPageType(p.page_type);
  setStage(p.id, 'building', 'running', { attempts: p.attempts + 1, steps_done: 0 });
  const opp = p.opportunity_id ? q.get('SELECT * FROM opportunities WHERE id=?', p.opportunity_id) : null;
  const oppObj = opp ? { ...opp, sources: parseJson(opp.sources, []) } : null;
  const feedback = parseJson(p.feedback, []);
  const previousSpec = p.kind === 'optimization' ? parseJson(p.spec) : null;
  const t0 = Date.now();
  const res = await aiCall({
    operation: 'build', system: BUILDER_SYSTEM, effort: getSetting('ai.effort_build'), productionId: p.id, opportunityId: p.opportunity_id,
    prompt: buildPrompt({ production: p, opportunity: oppObj, research: parseJson(opp?.research), pageType: pt, feedback, previousSpec }),
    schema: specSchemaFor(p.page_type), maxTokens: 32000,
  });
  const spec = res.json;
  const errors = validateSpec(p.page_type, spec);
  updateProduction(p.id, { ai_model: res.model, spec: JSON.stringify(spec) });
  if (errors.length) {
    prodLog(p.id, `Spec inválido: ${errors.length} problemas`, { level: 'warn', stage: 'building', data: errors });
    return sendBackToBuild(getProduction(p.id), errors, 'building');
  }
  const { html } = renderPage({ spec, pageType: p.page_type, domain: domainOf(p), slug: p.slug, language: p.language, categoryId: p.category_id, monetize: false });
  updateProduction(p.id, { html, steps_done: 1, state: 'waiting' });
  prodLog(p.id, `Página construida con ${res.model} en ${((Date.now() - t0) / 1000).toFixed(1)} s (${res.cost.toFixed(4)} USD)`, { stage: 'building' });
  activity(getProduction(p.id), p.kind === 'optimization' ? 'Página corregida' : 'Página creada', 'ok', { durationMs: Date.now() - t0 });
  setStage(p.id, 'testing', 'waiting');
  enqueue('production.test', { productionId: p.id }, { priority: p.priority, dedupeKey: `prod:${p.id}:test` });
  return { built: true };
});

// ---------- 2. Comprobar ----------
stage('production.test', 'testing', async (p) => {
  setStage(p.id, 'testing', 'running');
  const pt = getPageType(p.page_type);
  const spec = parseJson(p.spec);
  const t0 = Date.now();
  const cases = [...(await pt.test(spec.tool, { checkLinks: getSetting('quality.check_source_urls') }))];
  const mode = getSetting('quality.browser_smoke_test');
  let browser = { available: false };
  if (mode !== 'off' && (await browserAvailable())) {
    const { smokeSelector } = renderPage({ spec, pageType: p.page_type, domain: domainOf(p), slug: p.slug, language: p.language, categoryId: p.category_id });
    browser = await smokeTest(p.html, { selector: smokeSelector });
    cases.push(...browser.cases);
  } else if (mode === 'required' || pt.requiresBrowserTest) {
    cases.push({ name: 'Prueba en navegador headless', ok: false, error: 'Playwright/Chromium no disponible en el servidor' });
  }
  const failed = cases.filter(c => c.ok === false);
  const result = { cases, passed: failed.length === 0, browser: browser.available, ran_at: nowIso(), duration_ms: Date.now() - t0 };
  updateProduction(p.id, { test_result: JSON.stringify(result) });
  prodLog(p.id, `Pruebas: ${cases.length - failed.length}/${cases.length} correctas${browser.available ? ' (incluye navegador)' : ''}`, { stage: 'testing', level: failed.length ? 'warn' : 'info', data: failed });
  // Flexible: un intento de corrección; si sigue fallando, pasa a revisión con avisos y decide la persona.
  const flexible = getSetting('quality.strictness') !== 'strict';
  if (failed.length && !(flexible && p.attempts >= 2)) {
    activity(getProduction(p.id), 'Error encontrado', 'error', { durationMs: Date.now() - t0, data: { failed: failed.map(f => f.name) } });
    return sendBackToBuild(getProduction(p.id), failed.map(f => `Prueba fallida: ${f.name}${f.expected != null ? ` (esperado ${f.expected}, obtenido ${f.got})` : ''}${f.error ? ` — ${f.error}` : ''}`), 'testing');
  }
  if (failed.length) prodLog(p.id, `Pasa a revisión con ${failed.length} prueba(s) fallida(s) como aviso (modo flexible)`, { stage: 'testing', level: 'warn' });
  else activity(getProduction(p.id), 'Prueba aprobada', 'ok', { durationMs: Date.now() - t0 });
  updateProduction(p.id, { steps_done: 2 });
  setStage(p.id, 'reviewing', 'waiting');
  enqueue('production.review', { productionId: p.id }, { priority: p.priority, dedupeKey: `prod:${p.id}:review` });
  return { passed: true };
});

// ---------- 3. Revisar ----------
stage('production.review', 'reviewing', async (p) => {
  setStage(p.id, 'reviewing', 'running');
  const spec = parseJson(p.spec);
  const t0 = Date.now();
  let aiReview = null;
  if (getSetting('quality.ai_review')) {
    const r = await aiCall({ operation: 'review', system: REVIEW_SYSTEM, prompt: reviewPrompt(spec, p.page_type), schema: REVIEW_SCHEMA, effort: 'low', maxTokens: 8000, productionId: p.id });
    aiReview = r.json;
  }
  const gate = await runQualityGate({ production: p, spec, html: p.html, testResult: parseJson(p.test_result), costUsd: productionCost(p.id), aiReview, excludePageId: p.page_id });
  updateProduction(p.id, { review_result: JSON.stringify({ ...gate, fingerprint: undefined, aiReview, ran_at: nowIso() }) });
  const failed = gate.checks.filter(c => !c.ok && c.blocking);
  const warnings = gate.checks.filter(c => !c.ok && !c.blocking);
  if (warnings.length) prodLog(p.id, `Avisos para revisar al aprobar: ${warnings.map(c => c.label).join('; ')}`, { stage: 'reviewing', level: 'warn' });
  prodLog(p.id, `Control de calidad: ${gate.checks.length - failed.length}/${gate.checks.length}`, { stage: 'reviewing', level: failed.length ? 'warn' : 'info', data: failed });
  if (!gate.passed) {
    const hard = failed.filter(c => ['unique', 'policy', 'security'].includes(c.id));
    if (hard.length) {
      const reason = `Rechazada por control de calidad: ${hard.map(c => `${c.label} (${c.detail})`).join('; ')}`;
      updateProduction(p.id, { stage: 'rejected', state: 'done', error: reason, finished_at: nowIso() });
      if (p.opportunity_id) q.run(`UPDATE opportunities SET status='rejected', status_reason=?, updated_at=? WHERE id=?`, reason.slice(0, 300), nowIso(), p.opportunity_id);
      activity(getProduction(p.id), 'Página rechazada en revisión', 'error', { durationMs: Date.now() - t0, data: { reason } });
      return { rejected: true };
    }
    return sendBackToBuild(getProduction(p.id), [...failed.map(c => `${c.label}: ${c.detail || 'no superado'}`), ...(aiReview?.issues || [])], 'reviewing');
  }
  updateProduction(p.id, { steps_done: 3 });
  if (getSetting('factory.approval_mode') === 'auto') {
    prodLog(p.id, 'Aprobación automática (modo auto)', { stage: 'awaiting_approval' });
    updateProduction(p.id, { steps_done: 4 });
    setStage(p.id, 'publishing', 'waiting');
    enqueue('production.publish', { productionId: p.id }, { priority: p.priority + 10, dedupeKey: `prod:${p.id}:publish`, maxAttempts: 4 });
  } else {
    setStage(p.id, 'awaiting_approval', 'waiting');
    activity(getProduction(p.id), 'Pendiente de aprobación', 'info', { durationMs: Date.now() - t0 });
  }
  return { passed: true };
});

// ---------- 4. Publicar ----------
stage('production.publish', 'publishing', async (p) => {
  setStage(p.id, 'publishing', 'running');
  const t0 = Date.now();
  const r = await publishProduction(p.id, (msg, data, level = 'info') => prodLog(p.id, msg, { stage: 'publishing', data, level }));
  updateProduction(p.id, { stage: 'published', state: 'done', steps_done: 6, finished_at: nowIso(), error: null });
  if (p.opportunity_id) q.run(`UPDATE opportunities SET status='converted', updated_at=? WHERE id=?`, nowIso(), p.opportunity_id);
  const total = p.started_at ? Date.now() - new Date(p.started_at).getTime() : Date.now() - t0;
  activity(getProduction(p.id), p.kind === 'optimization' ? 'Optimización completada' : 'Publicación completada', 'ok', { durationMs: total, pageId: r.pageId, label: r.url, data: { adsense: r.adsenseOn, analytics: r.gaOn, version: r.version } });
  return r;
});
