// Plantilla HTML compartida por todos los tipos de página públicos.
// Incluye SEO técnico, JSON-LD, enlaces internos, Analytics y AdSense (sólo si procede).
import { escapeHtml as h } from '../../lib/text.js';

export const SITE_CSS = `
:root{--bg:#fff;--fg:#1c1917;--muted:#57534e;--line:#e7e5e4;--accent:#ea580c;--soft:#fff7ed;--radius:10px}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg);background:var(--bg)}
a{color:var(--accent)}header.site,footer.site{border-bottom:1px solid var(--line);padding:12px 16px}
footer.site{border-top:1px solid var(--line);border-bottom:0;margin-top:48px;font-size:14px;color:var(--muted)}
header.site a{font-weight:700;color:var(--fg);text-decoration:none}
main{max-width:860px;margin:0 auto;padding:16px}
nav.crumbs{font-size:13px;color:var(--muted);margin:8px 0}
h1{font-size:clamp(1.6rem,4vw,2.2rem);line-height:1.2;margin:.4em 0}
h2{font-size:1.3rem;margin-top:1.8em}
.lead{font-size:1.08rem;color:var(--muted)}
.tool{border:1px solid var(--line);border-radius:var(--radius);padding:16px;margin:20px 0;background:#fafaf9}
.tool label{display:block;font-weight:600;margin:10px 0 4px}
.tool input,.tool select,.tool textarea{width:100%;padding:10px;border:1px solid #d6d3d1;border-radius:8px;font:inherit;background:#fff}
.tool .row{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}
.tool button{margin-top:14px;padding:11px 18px;border:0;border-radius:8px;background:var(--accent);color:#fff;font-weight:600;font-size:1rem;cursor:pointer}
.tool button.secondary{background:#e7e5e4;color:var(--fg)}
.result{margin-top:16px;padding:14px;border-radius:8px;background:var(--soft);border:1px solid #fed7aa;min-height:24px}
.result strong{font-size:1.25rem}
.help{font-size:13px;color:var(--muted)}
table{border-collapse:collapse;width:100%;font-size:15px}th,td{border-bottom:1px solid var(--line);padding:8px;text-align:left;vertical-align:top}
details{border:1px solid var(--line);border-radius:8px;padding:10px 14px;margin:8px 0}summary{font-weight:600;cursor:pointer}
.related ul{padding-left:18px}.sources{font-size:14px}.disclaimer{font-size:13px;color:var(--muted);border-left:3px solid var(--line);padding-left:10px}
.meta{font-size:13px;color:var(--muted)}
@media (max-width:540px){main{padding:12px}.tool{padding:12px}}
`;

const jsonForScript = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export function analyticsSnippet(measurementId) {
  if (!measurementId || !/^G-[A-Z0-9]+$/.test(measurementId)) return '';
  return `<script async src="https://www.googletagmanager.com/gtag/js?id=${measurementId}"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${measurementId}');</script>`;
}

/** Meta de verificación de propiedad de AdSense: no muestra anuncios; permite que Google revise el sitio. */
export function adsenseVerifyMeta(clientId) {
  if (!clientId || !/^ca-pub-\d{10,20}$/.test(clientId)) return '';
  return `<meta name="google-adsense-account" content="${clientId}">`;
}

export function adsenseSnippet(clientId) {
  if (!clientId || !/^ca-pub-\d{10,20}$/.test(clientId)) return '';
  return `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${clientId}" crossorigin="anonymous"></script>`;
}

/**
 * @param {object} p
 *  spec: contenido común (title, meta_description, h1, intro, how_to, sections, faq, sources, disclaimer)
 *  toolHtml, toolScript, toolData: parte funcional del tipo de página
 *  ctx: { domain:{site_name, base_url, hostname}, path, url, language, related:[{title,url}], category,
 *         analyticsId, adsenseClientId, updatedAt, schemaType }
 */
export function renderDocument({ spec, toolHtml = '', toolScript = '', toolData = null, ctx }) {
  const lang = ctx.language || 'en';
  const t = LABELS[lang.slice(0, 2)] || LABELS.en;
  const ld = [{
    '@context': 'https://schema.org', '@type': ctx.schemaType || 'WebApplication', name: spec.title,
    description: spec.meta_description, url: ctx.url, applicationCategory: 'UtilitiesApplication',
    operatingSystem: 'Any', offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' }, inLanguage: lang,
  }];
  if (spec.faq?.length) {
    ld.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: spec.faq.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) });
  }
  const sections = (spec.sections || []).map(s => `<section><h2>${h(s.heading)}</h2>${(s.paragraphs || []).map(p => `<p>${h(p)}</p>`).join('')}</section>`).join('\n');
  const howTo = spec.how_to?.length ? `<section><h2>${h(t.howTo)}</h2><ol>${spec.how_to.map(x => `<li>${h(x)}</li>`).join('')}</ol></section>` : '';
  const faq = spec.faq?.length ? `<section><h2>${h(t.faq)}</h2>${spec.faq.map(f => `<details><summary>${h(f.q)}</summary><p>${h(f.a)}</p></details>`).join('')}</section>` : '';
  const sources = spec.sources?.length ? `<section class="sources"><h2>${h(t.sources)}</h2><ul>${spec.sources.map(s => `<li><a href="${h(safeUrl(s.url))}" rel="nofollow noopener" target="_blank">${h(s.title || s.url)}</a></li>`).join('')}</ul></section>` : '';
  const related = ctx.related?.length ? `<section class="related"><h2>${h(t.related)}</h2><ul>${ctx.related.map(r => `<li><a href="${h(r.url)}">${h(r.title)}</a></li>`).join('')}</ul></section>` : '';
  const base = ctx.domain.base_url.replace(/\/$/, '');
  return `<!DOCTYPE html>
<html lang="${h(lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${h(spec.title)}</title>
<meta name="description" content="${h(spec.meta_description)}">
<link rel="canonical" href="${h(ctx.url)}">
<meta property="og:title" content="${h(spec.title)}"><meta property="og:description" content="${h(spec.meta_description)}">
<meta property="og:url" content="${h(ctx.url)}"><meta property="og:type" content="website">
<meta name="generator" content="WebFactory AI">
<style>${SITE_CSS}</style>
<script type="application/ld+json">${jsonForScript(ld)}</script>
${analyticsSnippet(ctx.analyticsId)}
${adsenseVerifyMeta(ctx.adsenseAccount)}
${adsenseSnippet(ctx.adsenseClientId)}
</head>
<body>
<header class="site"><a href="${h(base)}/">${h(ctx.domain.site_name)}</a></header>
<main>
<nav class="crumbs"><a href="${h(base)}/">${h(t.home)}</a>${ctx.category ? ` › <a href="${h(base)}/category/${h(ctx.category.slug)}/">${h(ctx.category.name)}</a>` : ''}</nav>
<article>
<h1>${h(spec.h1 || spec.title)}</h1>
<p class="lead">${h(spec.intro)}</p>
${toolHtml ? `<div class="tool" id="wf-tool">${toolHtml}</div>` : ''}
${howTo}
${sections}
${faq}
${spec.disclaimer ? `<p class="disclaimer">${h(spec.disclaimer)}</p>` : ''}
${sources}
<p class="meta">${h(t.updated)}: <time datetime="${h(ctx.updatedAt)}">${h(String(ctx.updatedAt).slice(0, 10))}</time></p>
</article>
${related}
</main>
<footer class="site"><a href="${h(base)}/about/">${h(t.about)}</a> · <a href="${h(base)}/privacy/">${h(t.privacy)}</a> · <a href="${h(base)}/contact/">${h(t.contact)}</a></footer>
${toolData != null ? `<script type="application/json" id="wf-data">${jsonForScript(toolData)}</script>` : ''}
${toolScript ? `<script>${toolScript}</script>` : ''}
</body>
</html>
`;
}

export function safeUrl(u) {
  try { const x = new URL(u); return ['http:', 'https:'].includes(x.protocol) ? x.toString() : '#'; } catch { return '#'; }
}

export const LABELS = {
  en: { home: 'Home', howTo: 'How to use it', faq: 'Frequently asked questions', sources: 'Sources', related: 'Related tools', updated: 'Last updated', about: 'About', privacy: 'Privacy policy', contact: 'Contact', calculate: 'Calculate', reset: 'Reset', result: 'Result', copy: 'Copy', download: 'Download', generate: 'Generate', check: 'Check answers', search: 'Search', convert: 'Convert' },
  es: { home: 'Inicio', howTo: 'Cómo usarla', faq: 'Preguntas frecuentes', sources: 'Fuentes', related: 'Herramientas relacionadas', updated: 'Última actualización', about: 'Acerca de', privacy: 'Política de privacidad', contact: 'Contacto', calculate: 'Calcular', reset: 'Reiniciar', result: 'Resultado', copy: 'Copiar', download: 'Descargar', generate: 'Generar', check: 'Comprobar respuestas', search: 'Buscar', convert: 'Convertir' },
  pt: { home: 'Início', howTo: 'Como usar', faq: 'Perguntas frequentes', sources: 'Fontes', related: 'Ferramentas relacionadas', updated: 'Última atualização', about: 'Sobre', privacy: 'Política de privacidade', contact: 'Contato', calculate: 'Calcular', reset: 'Limpar', result: 'Resultado', copy: 'Copiar', download: 'Baixar', generate: 'Gerar', check: 'Verificar respostas', search: 'Buscar', convert: 'Converter' },
};
export const labelsFor = (lang) => LABELS[String(lang || 'en').slice(0, 2)] || LABELS.en;

// ---------- Esquema común del contenido (para salidas estructuradas) ----------
const str = { type: 'string' };
export function commonSchema(toolSchema) {
  return {
    type: 'object', additionalProperties: false,
    required: ['title', 'meta_description', 'h1', 'intro', 'how_to', 'sections', 'faq', 'sources', 'disclaimer', 'tool'],
    properties: {
      title: str, meta_description: str, h1: str, intro: str,
      how_to: { type: 'array', items: str },
      sections: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['heading', 'paragraphs'], properties: { heading: str, paragraphs: { type: 'array', items: str } } } },
      faq: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['q', 'a'], properties: { q: str, a: str } } },
      sources: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'url'], properties: { title: str, url: str } } },
      disclaimer: str,
      tool: toolSchema,
    },
  };
}

/** Validación estructural común (independiente del esquema de la IA). */
export function validateCommon(spec) {
  const e = [];
  for (const k of ['title', 'meta_description', 'intro']) if (!spec?.[k] || typeof spec[k] !== 'string') e.push(`Falta ${k}`);
  if (spec?.title && spec.title.length > 70) e.push('title supera 70 caracteres');
  if (spec?.meta_description && (spec.meta_description.length < 50 || spec.meta_description.length > 170)) e.push('meta_description debe tener 50–170 caracteres');
  if (!Array.isArray(spec?.sections) || spec.sections.length < 2) e.push('Se requieren al menos 2 secciones de contenido');
  if (!Array.isArray(spec?.faq) || spec.faq.length < 3) e.push('Se requieren al menos 3 preguntas frecuentes');
  for (const s of spec?.sources || []) { try { new URL(s.url); } catch { e.push(`Fuente con URL inválida: ${s.url}`); } }
  if (!spec?.tool || typeof spec.tool !== 'object') e.push('Falta tool');
  return e;
}
