import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { setupDb } from './helpers.js';
import { scoreOpportunity } from '../src/engine/scoring.js';

before(() => setupDb());

const opp = (research) => ({ page_type: 'calculator', country: 'MX', language: 'es', category_id: null, data_quality: 'medium', est_cost_usd: 0.3,
  research: JSON.stringify({ verdict: 'go', utility: 0.75, competition: 0.45, seasonality: 0.1, maintenance: 0.2, risk: 0.1, est_rpm_usd: 3, ...research }) });

test('en un sitio sin datos, un buen tema supera el mínimo de 0,55', () => {
  const { score, components } = scoreOpportunity(opp({}));
  assert.ok(score >= 0.55, `nota ${score}`);
  assert.equal(components.traffic.basis.startsWith('neutral'), true);
});

test('un tema saturado y poco útil sigue por debajo del mínimo', () => {
  const { score } = scoreOpportunity(opp({ utility: 0.3, competition: 0.9, risk: 0.5, est_rpm_usd: 1 }));
  assert.ok(score < 0.55, `nota ${score}`);
});

test('los temas "go" descartados sólo por la nota antigua se recuperan sin IA', async () => {
  const { q } = await import('../src/db/index.js');
  const { autopilotTick } = await import('../src/engine/cycle.js');
  const o = opp({});
  const id = Number(q.run(`INSERT INTO opportunities (title, page_type, country, language, dedupe_key, status, status_reason, research, data_quality, est_cost_usd)
    VALUES ('Calculadora de aguinaldo','calculator','MX','es','agui','discarded','Puntuación 0.51 < mínimo 0.55',?, 'medium', 0.3)`, o.research).lastInsertRowid);
  q.run(`INSERT INTO opportunities (title, page_type, country, language, dedupe_key, status, status_reason, research) VALUES ('Tema malo','calculator','MX','es','malo','discarded','Investigación: no_go — saturado', ?)`, JSON.stringify({ verdict: 'no_go' }));
  autopilotTick();
  assert.equal(q.get('SELECT status FROM opportunities WHERE id=?', id).status, 'researched');
  assert.equal(q.get(`SELECT status FROM opportunities WHERE dedupe_key='malo'`).status, 'discarded');
});
