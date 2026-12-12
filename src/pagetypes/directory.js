import { escapeHtml as h } from '../lib/text.js';
const str = { type: 'string' };

export default {
  type: 'directory', label: 'Directorio / buscador especializado', family: 'recursos', status: 'implemented',
  description: 'Directorios curados con búsqueda y filtros por etiqueta. Los enlaces se verifican antes de publicar.',
  costProfile: { externalApis: false, maintenance: 'high', runtimeCost: 0 },
  promptGuidance: `tool.entries: 10-60 recursos reales (name, url oficial https, description original, tags 1-4). Sólo URLs que existan.`,
  toolSchema: {
    type: 'object', additionalProperties: false, required: ['entries'],
    properties: { entries: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'url', 'description', 'tags'], properties: { name: str, url: str, description: str, tags: { type: 'array', items: str } } } } },
  },
  validate(tool) {
    const e = [];
    if ((tool.entries || []).length < 10) e.push('Se requieren al menos 10 entradas');
    for (const x of tool.entries || []) { try { if (new URL(x.url).protocol !== 'https:') e.push(`URL no https: ${x.url}`); } catch { e.push(`URL inválida: ${x.url}`); } }
    if (new Set(tool.entries.map(x => x.url)).size !== tool.entries.length) e.push('URLs duplicadas');
    return e;
  },
  // Verificación real de enlaces (HEAD/GET con timeout). ctx.checkLinks=false en entornos sin red.
  async test(tool, ctx = {}) {
    if (ctx.checkLinks === false) return [{ name: 'Verificación de enlaces', ok: 'warn', error: 'Omitida (sin red en este entorno)' }];
    const results = await Promise.all(tool.entries.map(async (x) => {
      try {
        const r = await fetch(x.url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(10000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; LinkCheck/1.0)' } });
        return { name: `Enlace ${x.name}`, ok: r.status < 400 || r.status === 403 || r.status === 429 ? true : false, got: r.status };
      } catch (e) { return { name: `Enlace ${x.name}`, ok: false, error: e.message }; }
    }));
    return results;
  },
  render(tool) {
    const tags = [...new Set(tool.entries.flatMap(e => e.tags))].sort();
    const html = `<div class="row"><input id="dir-q" type="search" placeholder="Search…" aria-label="Search"><select id="dir-t" aria-label="Tag"><option value="">All</option>${tags.map(t => `<option>${h(t)}</option>`).join('')}</select></div><ul id="dir-l" style="padding-left:18px"></ul>`;
    const script = `(function(){var d=JSON.parse(document.getElementById('wf-data').textContent),q=document.getElementById('dir-q'),t=document.getElementById('dir-t'),l=document.getElementById('dir-l');
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
function draw(){var f=q.value.toLowerCase(),tg=t.value;l.innerHTML=d.entries.filter(function(e){return(!tg||e.tags.indexOf(tg)>=0)&&(e.name+' '+e.description).toLowerCase().indexOf(f)>=0}).map(function(e){return '<li><a href="'+esc(e.url)+'" rel="nofollow noopener" target="_blank">'+esc(e.name)+'</a> — '+esc(e.description)+' <span class="help">'+e.tags.map(esc).join(', ')+'</span></li>'}).join('');}
q.addEventListener('input',draw);t.addEventListener('change',draw);draw();})();`;
    return { html, script, data: tool };
  },
};
