import { escapeHtml as h } from '../lib/text.js';
import { labelsFor } from './_shared/layout.js';
const str = { type: 'string' }, num = { type: 'number' };

// Conversión lineal: valor_base = valor * factor + offset  (offset para temperaturas).
export default {
  type: 'converter', label: 'Convertidor', family: 'herramientas', status: 'implemented',
  description: 'Convertidores de unidades/medidas con factores verificables.',
  costProfile: { externalApis: false, maintenance: 'low', runtimeCost: 0 },
  promptGuidance: `tool.units: unidades (id, label, factor, offset) relativas a una unidad base implícita: base = valor*factor + offset.
tool.examples: al menos 3 conversiones (from, to, value, expected) correctas; se verifican automáticamente.`,
  toolSchema: {
    type: 'object', additionalProperties: false, required: ['quantity', 'units', 'examples'],
    properties: {
      quantity: str,
      units: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'label', 'factor', 'offset'], properties: { id: str, label: str, factor: num, offset: num } } },
      examples: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['from', 'to', 'value', 'expected'], properties: { from: str, to: str, value: num, expected: num } } },
    },
  },
  convert(tool, from, to, value) {
    const a = tool.units.find(u => u.id === from), b = tool.units.find(u => u.id === to);
    if (!a || !b) throw new Error('Unidad desconocida');
    return (value * a.factor + a.offset - b.offset) / b.factor;
  },
  validate(tool) {
    const e = [];
    if ((tool.units || []).length < 2) e.push('Se requieren al menos 2 unidades');
    const ids = new Set();
    for (const u of tool.units || []) { if (ids.has(u.id)) e.push(`Unidad duplicada ${u.id}`); ids.add(u.id); if (!u.factor) e.push(`Factor nulo en ${u.id}`); }
    if ((tool.examples || []).length < 3) e.push('Se requieren al menos 3 ejemplos');
    return e;
  },
  test(tool) {
    return tool.examples.map((x, i) => {
      let got = null, error = null;
      try { got = this.convert(tool, x.from, x.to, x.value); } catch (e) { error = e.message; }
      const ok = !error && Math.abs(got - x.expected) <= Math.max(Math.abs(x.expected) * 0.002, 1e-6);
      return { name: `Ejemplo ${i + 1}: ${x.value} ${x.from}→${x.to}`, ok, expected: x.expected, got, error };
    });
  },
  render(tool, { language }) {
    const t = labelsFor(language);
    const opts = tool.units.map(u => `<option value="${h(u.id)}">${h(u.label)}</option>`).join('');
    const html = `<div class="row"><div><label for="cv-v">${h(tool.quantity)}</label><input id="cv-v" type="number" inputmode="decimal" value="1"></div>
<div><label for="cv-f">From</label><select id="cv-f">${opts}</select></div><div><label for="cv-t">To</label><select id="cv-t">${opts}</select></div></div>
<button type="button" id="cv-go">${h(t.convert)}</button><div class="result" id="cv-r" aria-live="polite"></div>`;
    const script = `(function(){var d=JSON.parse(document.getElementById('wf-data').textContent),$=function(i){return document.getElementById(i)};
if(d.units[1])$('cv-t').value=d.units[1].id;
function u(id){return d.units.find(function(x){return x.id===id})}
function go(){var v=parseFloat($('cv-v').value)||0,a=u($('cv-f').value),b=u($('cv-t').value),r=(v*a.factor+a.offset-b.offset)/b.factor;
$('cv-r').innerHTML='<strong>'+r.toLocaleString(undefined,{maximumSignificantDigits:10})+'</strong> '+b.label.replace(/[<>&]/g,'');}
['cv-v','cv-f','cv-t'].forEach(function(i){$(i).addEventListener('input',go)});$('cv-go').addEventListener('click',go);go();})();`;
    return { html, script, data: tool };
  },
};
