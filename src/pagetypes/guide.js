import { escapeHtml as h } from '../lib/text.js';
const str = { type: 'string' };

export default {
  type: 'guide', label: 'Guía interactiva / página informativa', family: 'contenido', status: 'implemented',
  description: 'Guías paso a paso y páginas informativas especializadas con pasos marcables.',
  costProfile: { externalApis: false, maintenance: 'medium', runtimeCost: 0 },
  promptGuidance: `tool.steps: 5-15 pasos (title, body detallado y accionable). El contenido debe ser original, preciso y citar fuentes en sources.`,
  toolSchema: {
    type: 'object', additionalProperties: false, required: ['steps'],
    properties: { steps: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'body'], properties: { title: str, body: str } } } },
  },
  schemaType: 'Article',
  validate(tool) {
    const e = [];
    if ((tool.steps || []).length < 5) e.push('Se requieren al menos 5 pasos');
    if (tool.steps?.some(s => s.body.length < 60)) e.push('Hay pasos sin contenido suficiente');
    return e;
  },
  test(tool) { return [{ name: 'Pasos únicos', ok: new Set(tool.steps.map(s => s.title.toLowerCase())).size === tool.steps.length }]; },
  render(tool) {
    const html = `<ol id="gd" style="padding-left:20px">${tool.steps.map((s, i) => `<li><details ${i === 0 ? 'open' : ''}><summary>${h(s.title)}</summary><p>${h(s.body)}</p><label style="font-weight:400"><input type="checkbox" data-i="${i}" style="width:auto"> ✓</label></details></li>`).join('')}</ol><div class="result" id="gd-p"></div>`;
    const script = `(function(){var K='wf-gd-'+location.pathname,st=JSON.parse(localStorage.getItem(K)||'{}'),b=document.querySelectorAll('#gd input'),p=document.getElementById('gd-p');
function upd(){var n=0;b.forEach(function(c){if(c.checked)n++});p.innerHTML='<strong>'+n+' / '+b.length+'</strong>';}
b.forEach(function(c){c.checked=!!st[c.dataset.i];c.addEventListener('change',function(){st[c.dataset.i]=c.checked;localStorage.setItem(K,JSON.stringify(st));upd();})});upd();})();`;
    return { html, script, data: null };
  },
};
