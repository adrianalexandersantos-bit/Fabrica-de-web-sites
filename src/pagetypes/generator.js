import { escapeHtml as h } from '../lib/text.js';
import { labelsFor } from './_shared/layout.js';
const str = { type: 'string' };

// Generadores de documentos/contenido basados en plantillas (sin coste de API en ejecución).
export default {
  type: 'generator', label: 'Generador de documentos/contenido', family: 'productividad', status: 'implemented',
  description: 'Genera textos o documentos (cartas, currículums, políticas, descripciones) a partir de campos.',
  costProfile: { externalApis: false, maintenance: 'low', runtimeCost: 0 },
  promptGuidance: `tool.fields: campos (id snake_case, label, kind text|textarea|select, options para select, placeholder).
tool.templates: 1-4 variantes (name, body) usando {{id}} para cada campo. Todo {{id}} debe existir en fields.
tool.example: valores de ejemplo para todos los campos (array de {id,value}).`,
  toolSchema: {
    type: 'object', additionalProperties: false, required: ['fields', 'templates', 'example', 'output_filename'],
    properties: {
      fields: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'label', 'kind', 'options', 'placeholder'], properties: { id: str, label: str, kind: { type: 'string', enum: ['text', 'textarea', 'select'] }, options: { type: 'array', items: str }, placeholder: str } } },
      templates: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'body'], properties: { name: str, body: str } } },
      example: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'value'], properties: { id: str, value: str } } },
      output_filename: str,
    },
  },
  fill(body, values) { return body.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/g, (_, k) => values[k] ?? ''); },
  validate(tool) {
    const e = [], ids = new Set((tool.fields || []).map(f => f.id));
    if (!ids.size) e.push('Generador sin campos');
    if (!(tool.templates || []).length) e.push('Generador sin plantillas');
    for (const t of tool.templates || []) for (const m of t.body.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/g)) if (!ids.has(m[1])) e.push(`Plantilla "${t.name}" usa campo inexistente ${m[1]}`);
    for (const f of tool.fields || []) if (f.kind === 'select' && !f.options?.length) e.push(`Campo select sin opciones: ${f.id}`);
    return e;
  },
  test(tool) {
    const vals = Object.fromEntries(tool.example.map(x => [x.id, x.value]));
    return tool.templates.map(t => {
      const out = this.fill(t.body, vals);
      return { name: `Plantilla "${t.name}" se completa sin marcadores`, ok: !/\{\{/.test(out) && out.trim().length > 40 };
    });
  },
  render(tool, { language }) {
    const t = labelsFor(language);
    const field = (f) => f.kind === 'textarea' ? `<textarea id="g-${h(f.id)}" rows="3" placeholder="${h(f.placeholder)}"></textarea>`
      : f.kind === 'select' ? `<select id="g-${h(f.id)}">${f.options.map(o => `<option>${h(o)}</option>`).join('')}</select>`
      : `<input id="g-${h(f.id)}" placeholder="${h(f.placeholder)}">`;
    const html = `${tool.templates.length > 1 ? `<label for="g-tpl">Template</label><select id="g-tpl">${tool.templates.map((x, i) => `<option value="${i}">${h(x.name)}</option>`).join('')}</select>` : ''}
${tool.fields.map(f => `<label for="g-${h(f.id)}">${h(f.label)}</label>${field(f)}`).join('')}
<button type="button" id="g-go">${h(t.generate)}</button>
<label for="g-out">${h(t.result)}</label><textarea id="g-out" rows="12" readonly></textarea>
<button type="button" class="secondary" id="g-copy">${h(t.copy)}</button> <button type="button" class="secondary" id="g-dl">${h(t.download)}</button>`;
    const script = `(function(){var d=JSON.parse(document.getElementById('wf-data').textContent),$=function(i){return document.getElementById(i)};
function gen(){var v={};d.fields.forEach(function(f){v[f.id]=$('g-'+f.id).value||f.placeholder||''});var tp=d.templates[$('g-tpl')?+$('g-tpl').value:0];
$('g-out').value=tp.body.replace(/\\{\\{\\s*([a-z0-9_]+)\\s*\\}\\}/g,function(_,k){return v[k]||''});}
$('g-go').addEventListener('click',gen);$('g-copy').addEventListener('click',function(){navigator.clipboard&&navigator.clipboard.writeText($('g-out').value)});
$('g-dl').addEventListener('click',function(){var a=document.createElement('a');a.href=URL.createObjectURL(new Blob([$('g-out').value],{type:'text/plain'}));a.download=d.output_filename||'document.txt';a.click();});})();`;
    return { html, script, data: tool };
  },
};
