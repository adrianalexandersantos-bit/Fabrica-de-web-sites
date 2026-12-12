import { wfExpr, exprIdentifiers } from './_shared/expr.js';
import { escapeHtml as h } from '../lib/text.js';
import { labelsFor } from './_shared/layout.js';

const str = { type: 'string' }, num = { type: 'number' };

export default {
  type: 'calculator',
  label: 'Calculadora',
  family: 'herramientas',
  description: 'Calculadoras y simuladores numéricos basados en fórmulas verificables.',
  status: 'implemented',
  costProfile: { externalApis: false, maintenance: 'low', runtimeCost: 0 },
  quality: { minExamples: 3 },
  promptGuidance: `tool.inputs: variables numéricas (id en snake_case, label, unit, default, min, max, step).
tool.outputs: resultados (id, label, unit, formula usando ids de inputs u outputs anteriores, decimals).
Operadores permitidos: + - * / % ^, comparaciones, && ||, ternario ?:, funciones min max abs sqrt pow exp log log10 ln floor ceil round(x,d) if(c,a,b) clamp(x,a,b), constantes pi y e.
tool.examples: al menos 3 casos con inputs y expected (valores esperados calculados a mano para cada output id). Deben ser correctos: se verifican automáticamente.`,
  toolSchema: {
    type: 'object', additionalProperties: false, required: ['inputs', 'outputs', 'examples'],
    properties: {
      inputs: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'label', 'unit', 'default', 'min', 'max', 'step'], properties: { id: str, label: str, unit: str, default: num, min: num, max: num, step: num } } },
      outputs: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'label', 'unit', 'formula', 'decimals'], properties: { id: str, label: str, unit: str, formula: str, decimals: { type: 'integer' } } } },
      examples: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['inputs', 'expected'], properties: {
        inputs: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'value'], properties: { id: str, value: num } } },
        expected: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'value'], properties: { id: str, value: num } } },
      } } },
    },
  },

  validate(tool) {
    const e = [];
    const ids = new Set();
    if (!tool.inputs?.length) e.push('Calculadora sin entradas');
    if (!tool.outputs?.length) e.push('Calculadora sin resultados');
    for (const i of tool.inputs || []) {
      if (!/^[a-z_][a-z0-9_]*$/.test(i.id)) e.push(`id de entrada inválido: ${i.id}`);
      if (ids.has(i.id)) e.push(`id duplicado: ${i.id}`); ids.add(i.id);
      if (!(i.min <= i.default && i.default <= i.max)) e.push(`default fuera de rango en ${i.id}`);
    }
    for (const o of tool.outputs || []) {
      if (!/^[a-z_][a-z0-9_]*$/.test(o.id)) e.push(`id de resultado inválido: ${o.id}`);
      for (const v of exprIdentifiers(o.formula)) if (!ids.has(v)) e.push(`La fórmula de ${o.id} usa una variable no definida: ${v}`);
      ids.add(o.id);
    }
    if ((tool.examples || []).length < this.quality.minExamples) e.push(`Se requieren al menos ${this.quality.minExamples} ejemplos verificables`);
    return e;
  },

  compute(tool, inputs) {
    const vars = {};
    for (const i of tool.inputs) vars[i.id] = Number(inputs[i.id] ?? i.default);
    for (const o of tool.outputs) vars[o.id] = wfExpr(o.formula, vars);
    return vars;
  },

  /** Pruebas funcionales: cada ejemplo debe reproducir el valor esperado. */
  test(tool) {
    const cases = [];
    for (const [n, ex] of (tool.examples || []).entries()) {
      const inputs = Object.fromEntries(ex.inputs.map(x => [x.id, x.value]));
      let vars, error = null;
      try { vars = this.compute(tool, inputs); } catch (e) { error = e.message; }
      for (const exp of ex.expected) {
        const out = tool.outputs.find(o => o.id === exp.id);
        const got = vars?.[exp.id];
        const tol = Math.max(Math.abs(exp.value) * 0.005, 0.5 * 10 ** -(out?.decimals ?? 2));
        const ok = !error && Number.isFinite(got) && Math.abs(got - exp.value) <= tol;
        cases.push({ name: `Ejemplo ${n + 1}: ${exp.id}`, ok, expected: exp.value, got: got ?? null, error });
      }
    }
    // Robustez: valores por defecto y extremos no producen NaN/Infinity.
    for (const probe of ['default', 'min', 'max']) {
      let ok = true, error = null;
      try {
        const vars = this.compute(tool, Object.fromEntries(tool.inputs.map(i => [i.id, i[probe]])));
        ok = tool.outputs.every(o => Number.isFinite(vars[o.id]));
        if (!ok) error = 'Resultado no finito';
      } catch (e) { ok = false; error = e.message; }
      cases.push({ name: `Robustez (${probe})`, ok: probe === 'default' ? ok : ok || 'warn', error });
    }
    return cases;
  },

  render(tool, { language }) {
    const t = labelsFor(language);
    const html = `<form id="wf-calc" novalidate><div class="row">${tool.inputs.map(i => `
<div><label for="in-${h(i.id)}">${h(i.label)}${i.unit ? ` (${h(i.unit)})` : ''}</label>
<input id="in-${h(i.id)}" name="${h(i.id)}" type="number" inputmode="decimal" value="${i.default}" min="${i.min}" max="${i.max}" step="${i.step || 'any'}"></div>`).join('')}
</div><button type="submit">${h(t.calculate)}</button> <button type="reset" class="secondary">${h(t.reset)}</button></form>
<div class="result" id="wf-result" aria-live="polite"></div>`;
    const script = `${wfExpr.toString()}
(function(){var d=JSON.parse(document.getElementById('wf-data').textContent),f=document.getElementById('wf-calc'),r=document.getElementById('wf-result');
function run(){var v={};d.inputs.forEach(function(i){var x=parseFloat(f.elements[i.id].value);v[i.id]=isNaN(x)?i.default:x;});
var out=[];try{d.outputs.forEach(function(o){v[o.id]=wfExpr(o.formula,v);var n=v[o.id];out.push('<div>'+esc(o.label)+': <strong>'+(isFinite(n)?n.toLocaleString(undefined,{maximumFractionDigits:o.decimals}):'—')+'</strong> '+esc(o.unit||'')+'</div>');});}catch(e){out=['<div>'+esc(e.message)+'</div>'];}
r.innerHTML=out.join('');}
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
f.addEventListener('submit',function(e){e.preventDefault();run();});f.addEventListener('reset',function(){setTimeout(run,0);});run();})();`;
    return { html, script, data: { inputs: tool.inputs, outputs: tool.outputs } };
  },
};
