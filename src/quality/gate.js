// Control de calidad previo a la publicación. Cada comprobación es real y
// deja evidencia en review_result. Ninguna página pasa sin superar todas las bloqueantes.
import { q } from '../db/index.js';
import { getSetting } from '../lib/settings.js';
import { stripHtml, wordCount, fingerprint, jaccard, topicSimilarity } from '../lib/text.js';
import { scanCode } from '../pagetypes/webapp.js';

// Temas y prácticas incompatibles con las políticas de Google AdSense / Search.
const POLICY_RULES = [
  [/\b(porn|xxx|nude|escort|sex\s?cam)\b/i, 'Contenido sexual explícito'],
  [/\b(casino|sportsbook|betting odds|apuestas en l[ií]nea)\b/i, 'Juegos de azar'],
  [/\b(buy (weed|cocaine|meth)|comprar (droga|coca[ií]na))\b/i, 'Drogas ilegales'],
  [/\b(ghost gun|3d printed gun|explosive recipe|fabricar (armas|explosivos))\b/i, 'Armas o explosivos'],
  [/\b(free movies online|watch .* free full|crack(ed)? (software|apk)|keygen|torrent download)\b/i, 'Piratería / contenido infractor'],
  [/\b(click (on )?(the |our )?ads|haz clic en los anuncios|support us by clicking)\b/i, 'Incitar clics en anuncios'],
  [/\b(cures? (cancer|diabetes|covid)|guaranteed (weight loss|returns))\b/i, 'Afirmaciones engañosas'],
  [/\b(fake (id|passport|diploma)|hack (facebook|instagram) account)\b/i, 'Actividad deshonesta o ilegal'],
];

export function policyScan(text) {
  return POLICY_RULES.filter(([re]) => re.test(text)).map(([, name]) => name);
}

const ALLOWED_SCRIPT_SRC = [/^https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-[A-Z0-9]+$/, /^https:\/\/pagead2\.googlesyndication\.com\/pagead\/js\/adsbygoogle\.js\?client=ca-pub-\d+$/];

export function securityScan(html, pageType, spec) {
  const issues = [];
  for (const m of html.matchAll(/<script[^>]*\ssrc=["']([^"']+)["']/gi)) if (!ALLOWED_SCRIPT_SRC.some(re => re.test(m[1]))) issues.push(`Script externo no permitido: ${m[1]}`);
  if (/href=["']\s*javascript:/i.test(html)) issues.push('Enlace javascript:');
  if (/<iframe/i.test(html)) issues.push('iframe no permitido');
  if (/<form[^>]+action=["']https?:/i.test(html)) issues.push('Formulario que envía datos a terceros');
  if (pageType === 'webapp') issues.push(...scanCode(spec.tool.js || ''));
  return issues;
}

async function checkUrl(url) {
  try {
    const r = await fetch(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(10000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; SourceCheck/1.0)' } });
    return { url, status: r.status, ok: r.status < 400 || r.status === 403 || r.status === 429 };
  } catch (e) { return { url, ok: false, error: e.message }; }
}

/**
 * @returns {{passed:boolean, checks:Array<{id,label,ok,blocking,detail}>, similarity, words}}
 */
export async function runQualityGate({ production, spec, html, testResult, costUsd = 0, aiReview = null, checkSources = true, excludePageId = null }) {
  const checks = [];
  // Modo flexible (por defecto): sólo bloquean seguridad, políticas y duplicados; lo demás queda
  // como aviso para que la persona decida al aprobar.
  const strict = getSetting('quality.strictness') === 'strict';
  const HARD = ['unique', 'policy', 'security'];
  const add = (id, label, ok, detail = null, blocking = true) => checks.push({ id, label, ok: !!ok, blocking: blocking && (strict || HARD.includes(id)), detail });
  const minAi = strict ? 0.6 : 0.5;
  const text = stripHtml(html);
  const words = wordCount(text);

  // 1. Funciona correctamente / resultados correctos
  const failedTests = (testResult?.cases || []).filter(c => c.ok === false);
  add('functional', 'Funciona correctamente (pruebas funcionales)', testResult && failedTests.length === 0, failedTests.length ? failedTests.map(c => c.name).slice(0, 5).join('; ') : `${testResult?.cases?.length || 0} pruebas superadas`);
  add('correct_results', 'Resultados correctos (casos verificados)', (testResult?.cases || []).some(c => c.ok === true) && failedTests.length === 0);

  // 2. Aporta valor
  const minWords = Number(getSetting('quality.min_words'));
  add('value', `Aporta valor (≥ ${minWords} palabras, herramienta funcional, FAQ)`, words >= minWords && spec.faq?.length >= 3 && !!spec.tool, `${words} palabras`);

  // 3. No duplica otra página
  const fp = fingerprint(text);
  const others = q.all(`SELECT id, title, page_type, fingerprint FROM pages WHERE status='published' AND id IS NOT ?`, excludePageId);
  let maxSim = 0, simWith = null, titleDup = null;
  for (const p of others) {
    const s = jaccard(fp, JSON.parse(p.fingerprint || '[]'));
    if (s > maxSim) { maxSim = s; simWith = p.title; }
    if (p.page_type === production.page_type && topicSimilarity(p.title, spec.title) >= 0.8) titleDup = p.title;
  }
  const maxAllowed = Number(getSetting('quality.max_similarity'));
  add('unique', 'No duplica páginas existentes', maxSim <= maxAllowed && !titleDup,
    titleDup ? `Tema duplicado de "${titleDup}"` : `Similitud máxima ${(maxSim * 100).toFixed(1)}%${simWith ? ` con "${simWith}"` : ''} (límite ${(maxAllowed * 100).toFixed(0)}%)`);

  // 4. Contenido original (revisión IA si está activa)
  if (aiReview) {
    add('original', 'Contenido original y útil (revisión IA)', aiReview.originality >= minAi && aiReview.value >= minAi, `originalidad ${aiReview.originality}, valor ${aiReview.value}${aiReview.issues?.length ? ' — ' + aiReview.issues.join('; ') : ''}`);
  } else {
    add('original', 'Contenido original (revisión IA desactivada)', true, 'Sólo control de similitud interna', false);
  }

  // 5. Políticas de Google
  const policy = policyScan(`${spec.title} ${text}`);
  const aiPolicy = aiReview && aiReview.policy_ok === false ? [`IA: ${aiReview.policy_notes || 'posible incumplimiento'}`] : [];
  add('policy', 'Respeta las políticas de Google', policy.length === 0 && aiPolicy.length === 0, [...policy, ...aiPolicy].join('; ') || 'Sin incidencias');

  // 6. Experiencia móvil
  const mobileCases = (testResult?.cases || []).filter(c => /Móvil|Navegador/.test(c.name));
  const hasViewport = /<meta name="viewport" content="width=device-width/.test(html);
  add('mobile', 'Experiencia móvil adecuada', hasViewport && mobileCases.every(c => c.ok !== false), mobileCases.length ? `${mobileCases.length} comprobaciones en navegador` : 'Viewport y CSS adaptable (sin navegador headless)');

  // 7. Costos sostenibles
  const maxCost = Number(getSetting('quality.max_cost_per_page_usd'));
  add('cost', 'Costos sostenibles', costUsd <= maxCost, `Costo de producción ${costUsd.toFixed(4)} USD; sin APIs de pago en ejecución`);

  // 8. Fuentes verificables
  const requireSources = getSetting('quality.require_sources');
  const srcs = (spec.sources || []).filter(s => /^https?:\/\//.test(s.url));
  let srcDetail = `${srcs.length} fuentes`; let srcOk = !requireSources || srcs.length > 0;
  if (srcOk && checkSources && getSetting('quality.check_source_urls') && srcs.length) {
    const res = await Promise.all(srcs.slice(0, 8).map(s => checkUrl(s.url)));
    const bad = res.filter(r => !r.ok);
    srcOk = bad.length === 0;
    srcDetail = bad.length ? `Fuentes inaccesibles: ${bad.map(b => b.url).join(', ')}` : `${res.length} fuentes accesibles`;
  }
  add('sources', 'Fuentes verificables', srcOk, srcDetail);

  // 9. Seguridad
  const sec = securityScan(html, production.page_type, spec);
  add('security', 'Sin riesgos de seguridad', sec.length === 0, sec.join('; ') || 'Sin scripts externos no autorizados');

  const passed = checks.every(c => c.ok || !c.blocking);
  return { passed, checks, similarity: maxSim, words, fingerprint: fp };
}
