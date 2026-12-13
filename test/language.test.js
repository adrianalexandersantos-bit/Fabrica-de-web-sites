import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { setupDb } from './helpers.js';
import { q } from '../src/db/index.js';
import { setSetting } from '../src/lib/settings.js';
import { createOpportunity, siteMarkets, domainForLanguage } from '../src/engine/opportunities.js';
import { discoveryPrompt } from '../src/ai/prompts.js';
import { autopilotTick } from '../src/engine/cycle.js';
import '../src/handlers.js';

let esId;
before(() => {
  setupDb();
  esId = Number(q.run(`INSERT INTO domains (hostname, base_url, site_name, default_language, default_country, publish_target) VALUES (?,?,?,?,?,?)`,
    'ayudario.com', 'https://ayudario.com', 'Ayudario', 'es', 'US', JSON.stringify({ type: 'localfs', path: '/tmp/x' })).lastInsertRowid);
  setSetting('factory.default_domain_id', esId);
});

test('los mercados salen de los dominios activos', () => {
  assert.deepEqual(siteMarkets().map(d => [d.hostname, d.language, d.country]), [['ayudario.com', 'es', 'US']]);
  assert.equal(domainForLanguage('es').id, esId);
  assert.equal(domainForLanguage('en'), null);
});

test('una oportunidad en un idioma sin dominio no se crea; en español se asigna al dominio', () => {
  const en = createOpportunity({ title: 'Tips vs Overtime Deduction Comparator', page_type: 'calculator', category: 'Impuestos', language: 'en', country: 'US' });
  assert.match(en.skipped, /idioma "en"/);
  const es = createOpportunity({ title: 'Calculadora de días entre fechas', page_type: 'calculator', category: 'Fechas', country: 'MX' });
  assert.equal(es.opportunity.language, 'es');
  assert.equal(es.opportunity.domain_id, esId);
  assert.equal(es.opportunity.country, 'MX');
});

test('el descubrimiento pide temas en el idioma de los dominios', () => {
  const p = discoveryPrompt({ existingCategories: [], pageTypes: ['calculator'], primaryCountry: 'US', international: true, sites: siteMarkets() });
  assert.match(p, /ayudario\.com: language "es"/);
  assert.match(p, /one of: es/);
});

test('el piloto descarta sin investigar las oportunidades antiguas en otro idioma', async () => {
  q.run(`INSERT INTO opportunities (title, page_type, country, language, dedupe_key, status) VALUES ('Old English idea','calculator','US','en','old-en','detected')`);
  await autopilotTick();
  const o = q.get(`SELECT status, status_reason FROM opportunities WHERE dedupe_key='old-en'`);
  assert.equal(o.status, 'discarded');
  assert.match(o.status_reason, /idioma/);
});
