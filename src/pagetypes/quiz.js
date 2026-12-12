import { escapeHtml as h } from '../lib/text.js';
import { labelsFor } from './_shared/layout.js';
const str = { type: 'string' };

export default {
  type: 'quiz', label: 'Quiz', family: 'educación', status: 'implemented',
  description: 'Quizzes educativos con explicación de cada respuesta.',
  costProfile: { externalApis: false, maintenance: 'low', runtimeCost: 0 },
  promptGuidance: `tool.questions: entre 8 y 20 preguntas (question, options 3-5 únicas, correct = índice 0-based, explanation con dato verificable).`,
  toolSchema: {
    type: 'object', additionalProperties: false, required: ['questions'],
    properties: { questions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['question', 'options', 'correct', 'explanation'], properties: { question: str, options: { type: 'array', items: str }, correct: { type: 'integer' }, explanation: str } } } },
  },
  validate(tool) {
    const e = [];
    if ((tool.questions || []).length < 8) e.push('Se requieren al menos 8 preguntas');
    const seen = new Set();
    tool.questions?.forEach((q, i) => {
      if (seen.has(q.question.trim().toLowerCase())) e.push(`Pregunta ${i + 1} duplicada`); seen.add(q.question.trim().toLowerCase());
      if (q.options.length < 3 || q.options.length > 5) e.push(`Pregunta ${i + 1}: 3–5 opciones`);
      if (new Set(q.options.map(o => o.trim().toLowerCase())).size !== q.options.length) e.push(`Pregunta ${i + 1}: opciones repetidas`);
      if (!(q.correct >= 0 && q.correct < q.options.length)) e.push(`Pregunta ${i + 1}: índice correcto inválido`);
      if (!q.explanation || q.explanation.length < 20) e.push(`Pregunta ${i + 1}: explicación insuficiente`);
    });
    return e;
  },
  test(tool) {
    return tool.questions.map((q, i) => ({ name: `Pregunta ${i + 1} tiene exactamente una respuesta válida`, ok: Number.isInteger(q.correct) && q.correct >= 0 && q.correct < q.options.length }));
  },
  render(tool, { language }) {
    const t = labelsFor(language);
    const html = `<form id="qz">${tool.questions.map((q, i) => `<fieldset style="border:0;padding:0;margin:0 0 16px"><legend><strong>${i + 1}. ${h(q.question)}</strong></legend>
${q.options.map((o, j) => `<label style="font-weight:400"><input type="radio" name="q${i}" value="${j}" style="width:auto"> ${h(o)}</label>`).join('')}
<div class="help" id="qx${i}" hidden></div></fieldset>`).join('')}<button type="submit">${h(t.check)}</button></form><div class="result" id="qz-r" aria-live="polite"></div>`;
    const script = `(function(){var d=JSON.parse(document.getElementById('wf-data').textContent),f=document.getElementById('qz');
f.addEventListener('submit',function(e){e.preventDefault();var s=0;d.forEach(function(q,i){var c=f.querySelector('input[name=q'+i+']:checked'),ok=c&&+c.value===q.c,x=document.getElementById('qx'+i);if(ok)s++;x.hidden=false;x.textContent=(ok?'✔ ':'✘ ')+q.e;});
document.getElementById('qz-r').innerHTML='<strong>'+s+' / '+d.length+'</strong>';});})();`;
    return { html, script, data: tool.questions.map(q => ({ c: q.correct, e: q.explanation })) };
  },
};
