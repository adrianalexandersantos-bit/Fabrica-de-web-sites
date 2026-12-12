// Aplicaciones web cliente generadas por IA (minijuegos, editores de imagen,
// convertidores de archivos locales, herramientas de programación...).
// Mayor riesgo => desactivado por defecto, análisis estático estricto y prueba
// obligatoria en navegador headless antes de publicar.
const str = { type: 'string' };

const FORBIDDEN = [
  [/\bfetch\s*\(/, 'fetch()'], [/XMLHttpRequest/, 'XMLHttpRequest'], [/WebSocket/, 'WebSocket'], [/EventSource/, 'EventSource'],
  [/\beval\s*\(/, 'eval()'], [/new\s+Function/, 'new Function'], [/\bimport\s*\(/, 'import()'], [/document\.cookie/, 'document.cookie'],
  [/navigator\.sendBeacon/, 'sendBeacon'], [/<script/i, '<script> anidado'], [/https?:\/\//, 'URL externa en el código'],
  [/\bwindow\.open\s*\(/, 'window.open'], [/serviceWorker/, 'serviceWorker'], [/\bopener\b/, 'opener'], [/postMessage/, 'postMessage'],
  [/document\.write/, 'document.write'], [/setTimeout\s*\(\s*['"`]/, 'setTimeout con cadena'], [/setInterval\s*\(\s*['"`]/, 'setInterval con cadena'],
];

export function scanCode(code) {
  return FORBIDDEN.filter(([re]) => re.test(code)).map(([, name]) => `API no permitida: ${name}`);
}

export default {
  type: 'webapp', label: 'Aplicación web cliente', family: 'aplicaciones', status: 'implemented', defaultEnabled: false,
  description: 'Minijuegos, editores, convertidores de archivos locales y otras apps 100% en el navegador (sin red).',
  costProfile: { externalApis: false, maintenance: 'medium', runtimeCost: 0 },
  requiresBrowserTest: true,
  promptGuidance: `tool.html: marcado HTML del widget (sin <script>, sin estilos externos, sin URLs externas).
tool.css: estilos limitados al contenedor #wf-tool.
tool.js: JavaScript vanilla autocontenido, que funcione sin red (prohibidos fetch, XHR, WebSocket, eval, new Function, import(), cookies, URLs externas). Debe procesar archivos sólo localmente (FileReader/Canvas) y no lanzar errores al cargar.
tool.smoke_selector: selector CSS de un elemento que debe existir tras cargar.`,
  toolSchema: { type: 'object', additionalProperties: false, required: ['html', 'css', 'js', 'smoke_selector'], properties: { html: str, css: str, js: str, smoke_selector: str } },
  validate(tool) {
    const e = [...scanCode(tool.js || '')];
    if (/<script/i.test(tool.html) || /\son[a-z]+\s*=/i.test(tool.html)) e.push('HTML con scripts o manejadores inline');
    if (/https?:\/\//.test(tool.html) || /@import|url\(\s*['"]?https?:/i.test(tool.css)) e.push('Recursos externos no permitidos');
    if ((tool.js || '').length > 60000) e.push('JS demasiado grande (>60KB)');
    return e;
  },
  test(tool) {
    let syntaxOk = true, error = null;
    try { new Function(tool.js); } catch (e) { syntaxOk = false; error = e.message; } // sólo compila, no ejecuta
    return [{ name: 'Sintaxis JavaScript válida', ok: syntaxOk, error }, { name: 'Análisis estático de seguridad', ok: scanCode(tool.js).length === 0 }];
  },
  render(tool) {
    const css = String(tool.css).replace(/<\/style/gi, '');
    return { html: `<style>${css}</style>${tool.html}`, script: `(function(){${String(tool.js).replace(/<\/script/gi, '<\\/script')}})();`, data: null, smokeSelector: tool.smoke_selector };
  },
};
