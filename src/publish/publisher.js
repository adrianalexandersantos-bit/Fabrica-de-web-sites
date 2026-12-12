// Publicación automática: versión → despliegue → verificación pública → enlaces
// internos → sitemap → registro → seguimiento.
import { q, tx, nowIso, parseJson } from '../db/index.js';
import { getSetting } from '../lib/settings.js';
import { logActivity, emit } from '../lib/events.js';
import { contentHash, stripHtml, fingerprint } from '../lib/text.js';
import { renderPage, pageUrl } from './render.js';
import { buildSiteFiles } from './site.js';
import { targetFor } from './targets/index.js';
import { submitSitemap } from '../integrations/gsc.js';

export const getDomain = (id) => q.get('SELECT * FROM domains WHERE id = ?', id);

/** Verifica que la URL pública responde 200 y sirve el contenido esperado. */
export async function verifyPublic(url, expectedTitle, { attempts = 3, delayMs = 3000 } = {}) {
  let last = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15000), headers: { 'cache-control': 'no-cache', 'user-agent': 'WebFactoryAI-Verify/1.0' } });
      const body = await r.text();
      if (r.status === 200 && body.includes(expectedTitle.slice(0, 40))) return { ok: true, status: r.status };
      last = { ok: false, status: r.status, error: r.status === 200 ? 'El contenido servido no coincide con la versión publicada' : `HTTP ${r.status}` };
    } catch (e) { last = { ok: false, error: e.message }; }
    if (i < attempts - 1) await new Promise(res => setTimeout(res, delayMs));
  }
  return last;
}

/** Re-renderiza páginas de la misma categoría para actualizar enlaces internos. */
async function rebuildRelated(domain, categoryId, exceptPageId, target) {
  const limit = Number(getSetting('publish.related_links_rebuild_limit'));
  const pages = q.all(`SELECT p.*, v.spec FROM pages p JOIN page_versions v ON v.page_id = p.id AND v.version = p.current_version
    WHERE p.domain_id = ? AND p.status = 'published' AND p.id != ? AND p.category_id IS ? ORDER BY p.published_at DESC LIMIT ?`,
    domain.id, exceptPageId, categoryId ?? null, limit);
  const files = {};
  for (const p of pages) {
    const { html } = renderPage({ spec: JSON.parse(p.spec), pageType: p.page_type, domain, slug: p.slug, language: p.language, categoryId: p.category_id, monetize: true, adsenseEligible: !!p.adsense_enabled || domain.adsense_status === 'approved', updatedAt: p.updated_at });
    files[`${p.slug}/index.html`] = html;
  }
  if (Object.keys(files).length) await target.writeFiles(files);
  return Object.keys(files).length;
}

export async function rebuildSite(domain, target = targetFor(domain)) {
  const site = buildSiteFiles(domain);
  await target.writeFiles(site.files);
  return site;
}

/**
 * Publica una producción aprobada. Devuelve la página publicada.
 * log(message, data) registra pasos en el detalle de la tarjeta Kanban.
 */
export async function publishProduction(productionId, log = () => {}) {
  const prod = q.get('SELECT * FROM productions WHERE id = ?', productionId);
  if (!prod) throw new Error('Producción inexistente');
  const domain = getDomain(prod.domain_id);
  if (!domain || domain.status !== 'active') throw new Error('Dominio inactivo o inexistente');
  const spec = parseJson(prod.spec);
  const target = targetFor(domain);
  const started = Date.now();
  const existing = prod.page_id ? q.get('SELECT * FROM pages WHERE id = ?', prod.page_id) : q.get('SELECT * FROM pages WHERE domain_id = ? AND slug = ?', domain.id, prod.slug);
  if (existing && prod.kind === 'new' && existing.status === 'published') throw new Error(`Ya existe una página publicada en /${prod.slug}/`);

  const url = pageUrl(domain, prod.slug);
  const now = nowIso();
  const { html, adsenseOn, gaOn } = renderPage({ spec, pageType: prod.page_type, domain, slug: prod.slug, language: prod.language, categoryId: prod.category_id, monetize: true, updatedAt: now });
  const hash = contentHash(html);
  const fp = JSON.stringify(fingerprint(stripHtml(html)));

  // 1-3. Guardar archivos/config, registrar versión, generar URL
  const page = tx(() => {
    let pageId = existing?.id;
    if (!pageId) {
      pageId = Number(q.run(`INSERT INTO pages (domain_id, production_id, slug, path, url, title, description, page_type, category_id, country, language, status, current_version, adsense_enabled, ga_enabled, content_hash, fingerprint, is_demo)
        VALUES (?,?,?,?,?,?,?,?,?,?,?, 'unpublished', 0, ?, ?, ?, ?, ?)`, domain.id, prod.id, prod.slug, `/${prod.slug}/`, url, spec.title, spec.meta_description,
        prod.page_type, prod.category_id, prod.country, prod.language, adsenseOn ? 1 : 0, gaOn ? 1 : 0, hash, fp, prod.is_demo).lastInsertRowid);
    }
    const version = (q.get('SELECT COALESCE(MAX(version),0) v FROM page_versions WHERE page_id = ?', pageId).v) + 1;
    q.run(`INSERT INTO page_versions (page_id, version, spec, html, content_hash, note) VALUES (?,?,?,?,?,?)`, pageId, version, prod.spec, html, hash, prod.kind === 'optimization' ? 'Optimización' : 'Publicación inicial');
    q.run('UPDATE productions SET page_id = ? WHERE id = ?', pageId, prod.id);
    return { id: pageId, version };
  });
  log(`Versión ${page.version} registrada`, { url });

  // 4. Publicar en el servidor
  await target.writeFiles({ [`${prod.slug}/index.html`]: html });
  log(`Archivos desplegados (${target.type})`);

  // 5. Verificar que funciona públicamente
  let verification = { ok: true, skipped: true };
  if (getSetting('publish.verify_public_url')) {
    verification = await verifyPublic(url, spec.title);
    if (!verification.ok) throw new Error(`Verificación pública fallida en ${url}: ${verification.error || verification.status}`);
    log('URL pública verificada (HTTP 200 y contenido correcto)', verification);
  }

  // 6-11. Marcar como publicada, enlaces internos, sitemap, seguimiento
  q.run(`UPDATE pages SET status='published', current_version=?, title=?, description=?, adsense_enabled=?, ga_enabled=?, content_hash=?, fingerprint=?,
    published_at=COALESCE(published_at, ?), unpublished_at=NULL, unpublish_reason=NULL, updated_at=? WHERE id=?`,
    page.version, spec.title, spec.meta_description, adsenseOn ? 1 : 0, gaOn ? 1 : 0, hash, fp, now, now, page.id);
  const relatedCount = await rebuildRelated(domain, prod.category_id, page.id, target);
  log(`Enlaces internos actualizados en ${relatedCount} páginas`);
  const site = await rebuildSite(domain, target);
  log(`sitemap.xml actualizado (${site.pageCount} páginas)`);
  logActivity({ action: 'Sitemap actualizado', label: domain.hostname, domain: domain.hostname, status: 'ok', data: { pages: site.pageCount } });

  if (domain.gsc_site_url) {
    try { await submitSitemap(domain); log('Sitemap enviado a Search Console (no garantiza indexación inmediata)'); }
    catch (e) { log(`Envío de sitemap a Search Console no realizado: ${e.message}`, null, 'warn'); }
  }
  emit('page', { id: page.id, status: 'published' });
  return { pageId: page.id, version: page.version, url, adsenseOn, gaOn, verification, durationMs: Date.now() - started };
}

/** Retira una página (despublicar) conservando su historial de versiones. */
export async function unpublishPage(pageId, reason = 'manual') {
  const page = q.get('SELECT * FROM pages WHERE id = ?', pageId);
  if (!page || page.status !== 'published') throw new Error('La página no está publicada');
  const domain = getDomain(page.domain_id);
  const target = targetFor(domain);
  await target.removeDir(page.slug);
  q.run(`UPDATE pages SET status='unpublished', unpublished_at=?, unpublish_reason=?, updated_at=? WHERE id=?`, nowIso(), reason, nowIso(), pageId);
  await rebuildRelated(domain, page.category_id, pageId, target);
  await rebuildSite(domain, target);
  logActivity({ action: 'Página despublicada', page: page.title, domain: domain.hostname, country: page.country, status: 'warn', pageId, data: { reason } });
  return { ok: true };
}
