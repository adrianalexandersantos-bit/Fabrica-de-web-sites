// Capa de IA: control de presupuesto, registro de consumo y proveedores.
// Proveedor real: Anthropic (Claude). El proveedor 'mock' sólo existe para pruebas
// automatizadas y nunca está disponible fuera de NODE_ENV=test.
import Anthropic from '@anthropic-ai/sdk';
import { q } from '../db/index.js';
import { getSetting } from '../lib/settings.js';
import { getSecret } from '../lib/crypto.js';
import { BudgetExceededError, NonRetryableError, NotConfiguredError } from '../lib/errors.js';
import { config } from '../config.js';
import { emit } from '../lib/events.js';

// ---------- Presupuesto ----------
const startOfDay = () => new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z';
const startOfMonth = () => new Date().toISOString().slice(0, 7) + '-01T00:00:00.000Z';

export function spend() {
  const day = q.get(`SELECT COALESCE(SUM(cost_usd),0) s FROM api_usage WHERE ts >= ?`, startOfDay()).s;
  const month = q.get(`SELECT COALESCE(SUM(cost_usd),0) s FROM api_usage WHERE ts >= ?`, startOfMonth()).s;
  const dailyBudget = Number(getSetting('budget.daily_usd'));
  const monthlyBudget = Number(getSetting('budget.monthly_usd'));
  return {
    day, month, dailyBudget, monthlyBudget,
    dailyRemaining: Math.max(0, dailyBudget - day),
    monthlyRemaining: Math.max(0, monthlyBudget - month),
  };
}

export function assertBudget(estimatedUsd = 0) {
  const s = spend();
  if (s.day + estimatedUsd > s.dailyBudget) {
    const t = new Date(); t.setUTCHours(24, 5, 0, 0);
    throw new BudgetExceededError(`Presupuesto diario alcanzado (${s.day.toFixed(2)} / ${s.dailyBudget} USD)`, t.toISOString());
  }
  if (s.month + estimatedUsd > s.monthlyBudget) {
    const t = new Date(); t.setUTCMonth(t.getUTCMonth() + 1, 1); t.setUTCHours(0, 5, 0, 0);
    throw new BudgetExceededError(`Presupuesto mensual alcanzado (${s.month.toFixed(2)} / ${s.monthlyBudget} USD)`, t.toISOString());
  }
  return s;
}

export function priceFor(model) {
  const table = getSetting('ai.pricing') || {};
  return table[model] || table[getSetting('ai.model')] || { input: 0, output: 0, cache_read: 0 };
}

/**
 * Costo de UNA petición. Algunos modelos (Haiku 5.5) tienen una tarifa más alta cuando el
 * prompt supera un umbral (`long: { threshold, input, output, cache_read }` en ai.pricing).
 */
export function costOf(model, usage) {
  let p = priceFor(model);
  const prompt = (usage.input_tokens || 0) + (usage.cache_read_tokens || 0) + (usage.cache_write_tokens || 0);
  if (p.long && prompt > (p.long.threshold || Infinity)) p = { ...p, ...p.long };
  const searches = usage.web_searches || 0;
  return ((usage.input_tokens || 0) * p.input + (usage.output_tokens || 0) * p.output
    + (usage.cache_read_tokens || 0) * (p.cache_read ?? p.input * 0.1)
    + (usage.cache_write_tokens || 0) * p.input * 1.25) / 1e6
    + searches * Number(getSetting('ai.web_search_usd_per_1000') || 0) / 1000;
}

function recordUsage({ provider, model, operation, usage = {}, cost, productionId, opportunityId, ok = true, error = null }) {
  q.run(`INSERT INTO api_usage (provider, model, operation, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, web_searches, cost_usd, production_id, opportunity_id, ok, error)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, provider, model, operation, usage.input_tokens || 0, usage.output_tokens || 0,
    usage.cache_read_tokens || 0, usage.cache_write_tokens || 0, usage.web_searches || 0, cost, productionId ?? null, opportunityId ?? null, ok ? 1 : 0, error);
  emit('usage', { operation, cost, model });
}

// ---------- Utilidades de parseo ----------
export function extractJson(text) {
  const fence = [...String(text).matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map(m => m[1]);
  const candidates = fence.length ? fence.reverse() : [];
  const first = text.indexOf('{'), last = text.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(text.slice(first, last + 1));
  for (const c of candidates) { try { return JSON.parse(c); } catch { /* siguiente */ } }
  throw new Error('La respuesta de IA no contiene JSON válido');
}

// ---------- Proveedores ----------
let mockImpl = null;
/** Sólo tests: define respuestas simuladas (fn(request) => {text|json, usage, sources}). */
export function setMockProvider(fn) {
  if (!config.isTest) throw new Error('El proveedor simulado sólo puede usarse en pruebas');
  mockImpl = fn;
}

export function providerStatus() {
  const provider = getSetting('ai.provider');
  if (provider === 'mock') return { provider, ready: config.isTest && !!mockImpl, model: 'mock', note: 'Proveedor simulado (sólo pruebas)' };
  let key = null; try { key = getSecret('anthropic.api_key'); } catch { /* sin MASTER_KEY */ }
  key = key || process.env.ANTHROPIC_API_KEY || null;
  return { provider: 'anthropic', ready: !!key, model: getSetting('ai.model'), note: key ? null : 'Falta la API key de Anthropic (Integraciones → Inteligencia artificial)' };
}

function anthropicClient() {
  let key = null; try { key = getSecret('anthropic.api_key'); } catch { /* */ }
  key = key || process.env.ANTHROPIC_API_KEY;
  if (!key) throw new NotConfiguredError('IA no configurada: falta la API key de Anthropic');
  return new Anthropic({ apiKey: key, maxRetries: 2, timeout: 15 * 60 * 1000 });
}

/**
 * Llamada genérica.
 * @param {object} req
 *   operation, system, prompt, schema (JSON schema => salida estructurada),
 *   webSearch (bool), maxTokens, effort, productionId, opportunityId, estimateUsd
 * @returns {{text, json, sources, model, usage, cost}}
 */
export async function aiCall(req) {
  const provider = getSetting('ai.provider');
  const model = req.model || getSetting('ai.model');
  const estimate = req.estimateUsd ?? estimateCost(model, req);
  assertBudget(estimate);
  const started = Date.now();
  try {
    const out = provider === 'mock' ? await callMock(req, model) : await callAnthropic(req, model);
    const cost = out.usage.cost_usd ?? costOf(out.model, out.usage);
    recordUsage({ provider, model: out.model, operation: req.operation, usage: out.usage, cost, productionId: req.productionId, opportunityId: req.opportunityId });
    return { ...out, cost, durationMs: Date.now() - started };
  } catch (e) {
    if (!(e instanceof BudgetExceededError)) {
      recordUsage({ provider, model, operation: req.operation, usage: {}, cost: 0, productionId: req.productionId, opportunityId: req.opportunityId, ok: false, error: String(e.message).slice(0, 500) });
    }
    throw e;
  }
}

/** Respaldo en el servidor ante rechazos: sólo lo aceptan algunos modelos (Haiku 5.5 no). */
export function fallbackParams(model) {
  if (/^claude-(sonnet-5-5|opus-5|fable-5|mythos-5)/.test(model)) return { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };
  return {};
}

export function estimateCost(model, req) {
  const p = priceFor(model);
  const inTok = Math.ceil(((req.system || '').length + (req.prompt || '').length) / 3.5) + (req.webSearch ? 4000 * Number(req.maxWebSearches ?? getSetting('ai.max_web_searches') ?? 5) : 0);
  const outTok = Math.min(req.maxTokens || 16000, 8000);
  return (inTok * p.input + outTok * p.output) / 1e6;
}

async function callMock(req, model) {
  if (!config.isTest || !mockImpl) throw new NotConfiguredError('Proveedor simulado no disponible');
  const r = await mockImpl(req);
  const text = r.text ?? JSON.stringify(r.json);
  return { text, json: req.schema || req.expectJson || r.json ? (r.json ?? extractJson(text)) : null, sources: r.sources || [], model: 'mock', usage: r.usage || { input_tokens: 1000, output_tokens: 500 } };
}

async function callAnthropic(req, model) {
  const client = anthropicClient();
  const output_config = { effort: req.effort || 'medium' };
  if (req.schema) output_config.format = { type: 'json_schema', schema: req.schema };
  const tools = req.webSearch ? [{ type: 'web_search_20260318', name: 'web_search', max_uses: Number(req.maxWebSearches ?? getSetting('ai.max_web_searches') ?? 5) || 1 }] : undefined;
  const messages = [{ role: 'user', content: req.prompt }];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, web_searches: 0, cost_usd: 0 };
  const sources = new Map();
  let final = null; let servedModel = model;

  for (let turn = 0; turn < 4; turn++) {
    const params = {
      model, max_tokens: req.maxTokens || 32000,
      system: req.system ? [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }] : undefined,
      messages, output_config, tools,
      ...fallbackParams(model),
    };
    let msg;
    try {
      msg = await client.beta.messages.stream(params).finalMessage();
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new NonRetryableError(`Anthropic rechazó la credencial: ${e.message}`);
      if (e instanceof Anthropic.BadRequestError) throw new NonRetryableError(`Solicitud inválida a Anthropic: ${e.message}`);
      throw e; // 429/5xx/conexión: reintentable por la cola
    }
    servedModel = msg.model || model;
    const u = msg.usage || {};
    usage.input_tokens += u.input_tokens || 0; usage.output_tokens += u.output_tokens || 0;
    usage.cache_read_tokens += u.cache_read_input_tokens || 0; usage.cache_write_tokens += u.cache_creation_input_tokens || 0;
    usage.web_searches += u.server_tool_use?.web_search_requests || 0;
    // La tarifa depende del tamaño de cada petición: se calcula por turno, no sobre el total.
    usage.cost_usd += costOf(servedModel, { input_tokens: u.input_tokens, output_tokens: u.output_tokens, cache_read_tokens: u.cache_read_input_tokens,
      cache_write_tokens: u.cache_creation_input_tokens, web_searches: u.server_tool_use?.web_search_requests });
    for (const b of msg.content) {
      if (b.type === 'web_search_tool_result' && Array.isArray(b.content)) {
        for (const r of b.content) if (r.url) sources.set(r.url, { url: r.url, title: r.title || r.url, kind: 'web_search' });
      }
      if (b.type === 'text' && Array.isArray(b.citations)) {
        for (const c of b.citations) if (c.url) sources.set(c.url, { url: c.url, title: c.title || c.url, kind: 'citation' });
      }
    }
    if (msg.stop_reason === 'refusal') throw new NonRetryableError(`La IA declinó la solicitud (${msg.stop_details?.category || 'sin categoría'})`);
    if (msg.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: msg.content }); continue; }
    if (msg.stop_reason === 'max_tokens') throw new Error('Respuesta de IA truncada (max_tokens)');
    final = msg; break;
  }
  if (!final) throw new Error('La IA no completó la respuesta');
  const text = final.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
  let json = null;
  if (req.schema || req.expectJson) json = extractJson(text);
  return { text, json, sources: [...sources.values()], model: servedModel, usage };
}

/** Prueba de conexión barata para el panel de integraciones. */
export async function testAnthropic() {
  const client = anthropicClient();
  const page = await client.models.list({ limit: 5 });
  return { ok: true, models: page.data.map(m => m.id) };
}
