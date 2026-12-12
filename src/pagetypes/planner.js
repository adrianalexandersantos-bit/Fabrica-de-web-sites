import { escapeHtml as h } from '../lib/text.js';
const str = { type: 'string' };

export default {
  type: 'planner', label: 'Planificador', family: 'productividad', status: 'implemented',
  description: 'Planificadores y checklists con fechas relativas y progreso guardado localmente.',
  costProfile: { externalApis: false, maintenance: 'low', runtimeCost: 0 },
  promptGuidance: `tool.anchor_label: etiqueta de la fecha de referencia (p. ej. "Moving day").
tool.tasks: 8-40 tareas (title, detail, offset_days relativo a la fecha ancla; negativo = antes, group).`,
  toolSchema: {
    type: 'object', additionalProperties: false, required: ['anchor_label', 'tasks'],
    properties: { anchor_label: str, tasks: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'detail', 'offset_days', 'group'], properties: { title: str, detail: str, offset_days: { type: 'integer' }, group: str } } } },
  },
  validate(tool) {
    const e = [];
    if ((tool.tasks || []).length < 8) e.push('Se requieren al menos 8 tareas');
    if (new Set(tool.tasks.map(t => t.title.toLowerCase())).size !== tool.tasks.length) e.push('Tareas duplicadas');
    return e;
  },
  test(tool) {
    const sorted = [...tool.tasks].sort((a, b) => a.offset_days - b.offset_days);
    return [{ name: 'Tareas ordenables por fecha', ok: sorted.length === tool.tasks.length }, { name: 'Offsets enteros', ok: tool.tasks.every(t => Number.isInteger(t.offset_days)) }];
  },
  render(tool) {
    const html = `<label for="pl-d">${h(tool.anchor_label)}</label><input type="date" id="pl-d"><div id="pl-list" style="margin-top:12px"></div><div class="result" id="pl-p"></div>`;
    const script = `(function(){var d=JSON.parse(document.getElementById('wf-data').textContent),K='wf-pl-'+location.pathname,st=JSON.parse(localStorage.getItem(K)||'{}'),$=function(i){return document.getElementById(i)};
var di=$('pl-d');di.value=st.date||new Date().toISOString().slice(0,10);
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function draw(){var base=new Date(di.value+'T00:00:00'),done=st.done||{},n=0;var rows=d.tasks.slice().sort(function(a,b){return a.offset_days-b.offset_days}).map(function(t,i){var dt=new Date(base);dt.setDate(dt.getDate()+t.offset_days);var k=t.title;if(done[k])n++;
return '<label style="font-weight:400;display:flex;gap:8px"><input type="checkbox" data-k="'+esc(k)+'" '+(done[k]?'checked':'')+' style="width:auto"><span><strong>'+esc(t.title)+'</strong> — '+dt.toLocaleDateString()+' <em>('+esc(t.group)+')</em><br><span class="help">'+esc(t.detail)+'</span></span></label>'});
$('pl-list').innerHTML=rows.join('');$('pl-p').innerHTML='<strong>'+n+' / '+d.tasks.length+'</strong>';
$('pl-list').querySelectorAll('input').forEach(function(c){c.addEventListener('change',function(){st.done=st.done||{};st.done[c.dataset.k]=c.checked;save();draw();})});}
function save(){st.date=di.value;localStorage.setItem(K,JSON.stringify(st))}di.addEventListener('change',function(){save();draw()});draw();})();`;
    return { html, script, data: tool };
  },
};
