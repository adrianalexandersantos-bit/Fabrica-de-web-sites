import { q, nowIso } from '../db/index.js';

// Valores por defecto de negocio. Todos editables desde Configuración.
export const DEFAULT_SETTINGS = {
  'factory.auto_mode': false,                 // ciclo automático continuo
  'factory.approval_mode': 'manual',          // manual | auto (publicar sin aprobación humana)
  'factory.max_pages_per_day': 1,             // capacidad configurable; no es una meta
  'factory.max_concurrent_productions': 2,
  'factory.min_opportunity_score': 0.5,       // por debajo no se produce
  'factory.max_build_attempts': 3,
  'factory.exploration_share': 0.2,           // fracción del presupuesto para categorías nuevas
  'factory.default_domain_id': null,
  'budget.daily_usd': 5,
  'budget.monthly_usd': 100,
  'setup.completed': false,                 // asistente inicial terminado
  'ai.provider': 'anthropic',
  'ai.model': 'claude-haiku-5-5',
  'ai.effort_build': 'medium',
  'ai.effort_research': 'medium',
  'ai.max_web_searches': 5,
  'ai.economy_mode': true,                    // investigar sin búsqueda web nueva y limitar búsquedas al descubrir
  // Tarifas USD por millón de tokens (editables; usadas para estimar costos).
  'ai.pricing': {
    'claude-opus-5-5': { input: 4, output: 20, cache_read: 0.2 },
    'claude-sonnet-5-5': { input: 2, output: 10, cache_read: 0.1 },
    'claude-haiku-5-5': { input: 0.1, output: 0.5, cache_read: 0.01, long: { threshold: 100000, input: 0.5, output: 2.5, cache_read: 0.05 } },
    'claude-fable-5-2': { input: 8, output: 40, cache_read: 0.2 },
  },
  'ai.web_search_usd_per_1000': 10,
  'workers.concurrency': 3,
  'workers.kind_limits': { 'production.build': 2, 'opportunity.research': 2, 'production.publish': 1 },
  'quality.min_words': 350,
  'quality.max_similarity': 0.45,             // Jaccard máximo frente a páginas existentes
  'quality.require_sources': true,
  'quality.check_source_urls': true,
  'quality.max_cost_per_page_usd': 2,
  'quality.ai_review': true,
  'quality.strictness': 'flexible',           // flexible: sólo bloquean seguridad, políticas y duplicados; el resto avisa | strict
  'quality.browser_smoke_test': 'auto',       // auto | required | off
  'publish.verify_public_url': true,
  'publish.related_links_rebuild_limit': 25,
  'optimization.min_age_days': 28,
  'optimization.low_value_impressions': 20,   // impresiones en 28 días por debajo => bajo valor
  'optimization.auto_unpublish': false,
  'scoring.weights': {
    traffic: 0.16, growth: 0.08, revenue: 0.16, rpm: 0.1, cost: 0.08, competition: 0.1,
    seasonality: 0.04, utility: 0.12, maintenance: 0.06, risk: 0.06, data_quality: 0.04,
  },
  'scoring.rpm_reference_usd': 8,             // RPM que equivale a la nota máxima al estimar
  'markets.primary_country': 'US',
  'markets.allow_international': true,
};

const cache = new Map();

export function getSetting(key) {
  if (cache.has(key)) return cache.get(key);
  const row = q.get('SELECT value FROM settings WHERE key = ?', key);
  const v = row ? JSON.parse(row.value) : structuredClone(DEFAULT_SETTINGS[key] ?? null);
  cache.set(key, v);
  return v;
}

export function setSetting(key, value) {
  if (!(key in DEFAULT_SETTINGS)) throw new Error(`Ajuste desconocido: ${key}`);
  q.run(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    key, JSON.stringify(value), nowIso());
  cache.set(key, value);
}

export function allSettings() {
  const out = {};
  for (const k of Object.keys(DEFAULT_SETTINGS)) out[k] = getSetting(k);
  return out;
}

export function clearSettingsCache() { cache.clear(); }
