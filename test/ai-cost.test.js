import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { setupDb } from './helpers.js';
import { costOf, fallbackParams } from '../src/ai/provider.js';
import { getSetting } from '../src/lib/settings.js';

before(() => setupDb());

test('el modelo por defecto es Haiku 5.5', () => {
  assert.equal(getSetting('ai.model'), 'claude-haiku-5-5');
});

test('Haiku 5.5 cobra la tarifa larga cuando el prompt supera 100K tokens', () => {
  const short = costOf('claude-haiku-5-5', { input_tokens: 100000, output_tokens: 1000 });
  assert.ok(Math.abs(short - (100000 * 0.1 + 1000 * 0.5) / 1e6) < 1e-12);
  const long = costOf('claude-haiku-5-5', { input_tokens: 90000, cache_read_tokens: 20000, output_tokens: 1000 });
  assert.ok(Math.abs(long - (90000 * 0.5 + 20000 * 0.05 + 1000 * 2.5) / 1e6) < 1e-12);
  // Opus no tiene tarifa larga
  assert.ok(Math.abs(costOf('claude-opus-5-5', { input_tokens: 200000 }) - 0.8) < 1e-12);
});

test('las búsquedas web se suman al costo', () => {
  assert.ok(Math.abs(costOf('claude-haiku-5-5', { web_searches: 5 }) - 0.05) < 1e-12);
});

test('el respaldo en servidor no se envía a Haiku 5.5', () => {
  assert.deepEqual(fallbackParams('claude-haiku-5-5'), {});
  assert.equal(fallbackParams('claude-opus-5-5').fallbacks, 'default');
  assert.equal(fallbackParams('claude-sonnet-5-5').fallbacks, 'default');
  assert.equal(fallbackParams('claude-fable-5-2').fallbacks, 'default');
});
