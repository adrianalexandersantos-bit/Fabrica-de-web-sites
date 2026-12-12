import { escapeHtml as h } from '../lib/text.js';
const str = { type: 'string' };

export default {
  type: 'comparator', label: 'Comparador', family: 'decisión', status: 'implemented',
  description: 'Tablas comparativas filtrables y ordenables con criterios explícitos.',
  costProfile: { externalApis: false, maintenance: 'high', runtimeCost: 0 },
  promptGuidance: `tool.attributes: 3-10 criterios (id, label). tool.items: 4-30 elementos (name, values: [{id,value}] para TODOS los atributos, note).
Datos verificables; indica la fuente de cada dato en sources. Evita precios que cambian a menudo salvo que se indique la fecha.`,
  toolSchema: {
    type: 'object', additionalProperties: false, required: ['attributes', 'items'],
    properties: {
      attributes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'label'], properties: { id: str, label: str } } },
      items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'values', 'note'], properties: { name: str, note: str, values: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'value'], properties: { id: str, value: str } } } } } },
    },
  },
  validate(tool) {
    const e = [], ids = (tool.attributes || []).map(a => a.id);
    if (ids.length < 3) e.push('Se requieren al menos 3 criterios');
    if ((tool.items || []).length < 4) e.push('Se requieren al menos 4 elementos');
    for (const it of tool.items || []) { const have = new Set(it.values.map(v => v.id)); for (const id of ids) if (!have.has(id)) e.push(`${it.name}: falta ${id}`); }
    return e;
  },
  test(tool) { return [{ name: 'Matriz completa', ok: this.validate(tool).length === 0 }]; },
  render(tool, { language }) {
    const html = `<input id="cmp-q" type="search" placeholder="Filter…" aria-label="Filter"><div style="overflow-x:auto"><table id="cmp"><thead><tr><th data-c="name" style="cursor:pointer">Name</th>${tool.attributes.map(a => `<th data-c="${h(a.id)}" style="cursor:pointer">${h(a.label)}</th>`).join('')}</tr></thead><tbody></tbody></table></div>`;
    const script = `(function(){var d=JSON.parse(document.getElementById('wf-data').textContent),tb=document.querySelector('#cmp tbody'),q=document.getElementById('cmp-q'),sc='name',dir=1;
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function val(it,c){if(c==='name')return it.name;var v=it.values.find(function(x){return x.id===c});return v?v.value:''}
function draw(){var f=q.value.toLowerCase();tb.innerHTML=d.items.filter(function(it){return JSON.stringify(it).toLowerCase().indexOf(f)>=0}).sort(function(a,b){var x=val(a,sc),y=val(b,sc),nx=parseFloat(x),ny=parseFloat(y);return (isNaN(nx)||isNaN(ny)?String(x).localeCompare(y):nx-ny)*dir})
.map(function(it){return '<tr><td><strong>'+esc(it.name)+'</strong><div class="help">'+esc(it.note)+'</div></td>'+d.attributes.map(function(a){return '<td>'+esc(val(it,a.id))+'</td>'}).join('')+'</tr>'}).join('');}
document.querySelectorAll('#cmp th').forEach(function(th){th.addEventListener('click',function(){dir=sc===th.dataset.c?-dir:1;sc=th.dataset.c;draw();})});q.addEventListener('input',draw);draw();})();`;
    return { html, script, data: tool };
  },
};
