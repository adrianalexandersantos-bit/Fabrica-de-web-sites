import { q } from '../db/index.js';
import { getPageType } from '../pagetypes/registry.js';
import { renderDocument } from '../pagetypes/_shared/layout.js';

export function pageUrl(domain, slug) { return `${domain.base_url.replace(/\/$/, '')}/${slug}/`; }

export function relatedPages({ domainId, categoryId, excludeSlug, limit = 6 }) {
  return q.all(`SELECT title, url FROM pages WHERE domain_id = ? AND status = 'published' AND slug != ?
    ORDER BY (category_id IS ?) DESC, published_at DESC LIMIT ?`, domainId, excludeSlug || '', categoryId ?? null, limit);
}

/**
 * Renderiza el HTML final. monetize=false => sin Analytics ni AdSense (vista previa/pruebas).
 * AdSense sólo se incluye si el dominio está aprobado y la página es elegible.
 */
export function renderPage({ spec, pageType, domain, slug, language, categoryId, monetize = false, adsenseEligible = true, updatedAt = new Date().toISOString() }) {
  const t = getPageType(pageType);
  const tool = t.render(spec.tool, { language });
  const category = categoryId ? q.get('SELECT slug, name FROM categories WHERE id = ?', categoryId) : null;
  const adsenseOn = monetize && adsenseEligible && domain.adsense_status === 'approved' && !!domain.adsense_client_id;
  const gaOn = monetize && !!domain.ga4_measurement_id;
  const html = renderDocument({
    spec, toolHtml: tool.html, toolScript: tool.script, toolData: tool.data,
    ctx: {
      domain, url: pageUrl(domain, slug), language, category, updatedAt, schemaType: t.schemaType,
      related: relatedPages({ domainId: domain.id, categoryId, excludeSlug: slug }),
      analyticsId: gaOn ? domain.ga4_measurement_id : null,
      adsenseClientId: adsenseOn ? domain.adsense_client_id : null,
      adsenseAccount: domain.adsense_client_id || null,
    },
  });
  return { html, adsenseOn, gaOn, smokeSelector: tool.smokeSelector || '#wf-tool' };
}
