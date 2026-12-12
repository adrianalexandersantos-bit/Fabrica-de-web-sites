import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { setupDb, bmiSpec } from './helpers.js';
import { wfExpr, exprIdentifiers } from '../src/pagetypes/_shared/expr.js';
import { getPageType, validateSpec, listPageTypes, specSchemaFor } from '../src/pagetypes/registry.js';
import { renderDocument } from '../src/pagetypes/_shared/layout.js';
import { smokeTest, browserAvailable } from '../src/quality/browser.js';
import { scanCode } from '../src/pagetypes/webapp.js';

before(setupDb);

test('evaluador de expresiones seguro', () => {
  assert.equal(wfExpr('2 + 3 * 4', {}), 14);
  assert.equal(wfExpr('2^3^2', {}), 512);
  assert.equal(wfExpr('round(w / (h/100)^2, 1)', { w: 70, h: 175 }), 22.9);
  assert.equal(wfExpr('x > 5 ? 1 : if(x == 5, 2, 3)', { x: 5 }), 2);
  assert.equal(wfExpr('-pi < 0 && !0', {}), 1);
  assert.throws(() => wfExpr('constructor', {}), /Variable desconocida/);
  assert.throws(() => wfExpr('alert(1)', {}), /Función desconocida/);
  assert.throws(() => wfExpr('1 +', {}));
  assert.deepEqual(exprIdentifiers('min(a, b) * c + pi').sort(), ['a', 'b', 'c']);
});

test('registro modular: todos los tipos exponen contrato completo y esquema', () => {
  const types = listPageTypes();
  assert.ok(types.length >= 9);
  for (const t of types) {
    const schema = specSchemaFor(t.type);
    assert.equal(schema.type, 'object'); assert.ok(schema.properties.tool);
  }
  assert.equal(types.find(t => t.type === 'webapp').enabled, false, 'webapp desactivado por defecto');
});

test('calculadora: valida, prueba con ejemplos y detecta errores', () => {
  const calc = getPageType('calculator');
  const spec = bmiSpec();
  assert.deepEqual(validateSpec('calculator', spec), []);
  assert.ok(calc.test(spec.tool).every(c => c.ok !== false));
  const wrong = structuredClone(spec); wrong.tool.examples[0].expected[0].value = 25;
  assert.ok(calc.test(wrong.tool).some(c => c.ok === false), 'un ejemplo incorrecto debe fallar');
  const badVar = structuredClone(spec); badVar.tool.outputs[0].formula = 'weight / tall^2';
  assert.match(validateSpec('calculator', badVar).join(), /variable no definida: tall/);
});

test('convertidor, quiz, generador, planificador, guía, comparador', async () => {
  const conv = getPageType('converter');
  const temp = { quantity: 'Temperature', units: [{ id: 'c', label: 'Celsius', factor: 1, offset: 0 }, { id: 'f', label: 'Fahrenheit', factor: 5 / 9, offset: -160 / 9 }, { id: 'k', label: 'Kelvin', factor: 1, offset: -273.15 }],
    examples: [{ from: 'c', to: 'f', value: 100, expected: 212 }, { from: 'f', to: 'c', value: 32, expected: 0 }, { from: 'c', to: 'k', value: 0, expected: 273.15 }] };
  assert.deepEqual(conv.validate(temp), []);
  assert.ok(conv.test(temp).every(c => c.ok));
  const quiz = getPageType('quiz');
  const qs = Array.from({ length: 8 }, (_, i) => ({ question: `Question ${i}?`, options: ['A', 'B', 'C'], correct: i % 3, explanation: 'Because this is the documented answer.' }));
  assert.deepEqual(quiz.validate({ questions: qs }), []);
  assert.match(quiz.validate({ questions: [...qs.slice(1), { ...qs[0], correct: 7 }] }).join(), /índice correcto/);
  const gen = getPageType('generator');
  const g = { fields: [{ id: 'name', label: 'Name', kind: 'text', options: [], placeholder: 'Ana' }], templates: [{ name: 'Basic', body: 'Dear {{name}}, thank you for your application. We will review it and reply within two weeks.' }], example: [{ id: 'name', value: 'Ana' }], output_filename: 'letter.txt' };
  assert.deepEqual(gen.validate(g), []); assert.ok(gen.test(g).every(c => c.ok));
  assert.match(gen.validate({ ...g, templates: [{ name: 'x', body: '{{missing}}' }] }).join(), /inexistente missing/);
  const plan = getPageType('planner');
  assert.match(plan.validate({ anchor_label: 'Day', tasks: [{ title: 'a', detail: 'b', offset_days: 0, group: 'g' }] }).join(), /al menos 8/);
  const cmp = getPageType('comparator');
  assert.match(cmp.validate({ attributes: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }], items: Array.from({ length: 4 }, (_, i) => ({ name: `I${i}`, note: '', values: [{ id: 'a', value: '1' }] })) }).join(), /falta b/);
  const dir = getPageType('directory');
  const r = await dir.test({ entries: [] }, { checkLinks: false });
  assert.equal(r[0].ok, 'warn');
});

test('webapp: análisis estático bloquea APIs de red y eval', () => {
  assert.deepEqual(scanCode('const x = 1; document.querySelector("#a").textContent = x;'), []);
  assert.ok(scanCode('fetch("/x")').length);
  assert.ok(scanCode('eval("1")').length);
  assert.ok(scanCode('const u = "https://evil.example"').length);
  assert.ok(getPageType('webapp').validate({ html: '<div onclick="x()"></div>', css: '', js: '', smoke_selector: 'div' }).length);
});

test('render: HTML con SEO, JSON-LD escapado y sin anuncios por defecto', () => {
  const spec = bmiSpec({ title: 'BMI </script><script>alert(1)</script>' });
  const t = getPageType('calculator').render(spec.tool, { language: 'en' });
  const html = renderDocument({ spec, toolHtml: t.html, toolScript: t.script, toolData: t.data, ctx: { domain: { site_name: 'S', base_url: 'https://s.com' }, url: 'https://s.com/bmi/', language: 'en', updatedAt: '2026-01-01', related: [] } });
  assert.ok(!html.includes('</script><script>alert(1)'), 'sin inyección de script');
  assert.match(html, /<link rel="canonical" href="https:\/\/s.com\/bmi\/">/);
  assert.match(html, /"@type":"FAQPage"/);
  assert.ok(!html.includes('adsbygoogle'), 'sin AdSense si no se solicita');
});

test('prueba en navegador headless (si Playwright está disponible)', async (t) => {
  if (!(await browserAvailable())) return t.skip('Playwright no instalado');
  const spec = bmiSpec();
  const r = getPageType('calculator').render(spec.tool, { language: 'en' });
  const html = renderDocument({ spec, toolHtml: r.html, toolScript: r.script, toolData: r.data, ctx: { domain: { site_name: 'S', base_url: 'https://s.com' }, url: 'https://s.com/bmi/', language: 'en', updatedAt: '2026-01-01', related: [] } });
  const res = await smokeTest(html);
  assert.ok(res.available);
  for (const c of res.cases) assert.equal(c.ok, true, `${c.name}: ${c.error || c.got}`);
  const broken = html.replace('run();})();', 'run();undefinedFn();})();');
  const res2 = await smokeTest(broken);
  assert.equal(res2.cases[0].ok, false, 'detecta errores JS');
});
