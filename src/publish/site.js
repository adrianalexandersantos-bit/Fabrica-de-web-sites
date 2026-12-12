// Archivos de sitio: portada, categorías, páginas legales (requeridas por AdSense),
// sitemap.xml, robots.txt y ads.txt.
import { q } from '../db/index.js';
import { escapeHtml as h } from '../lib/text.js';
import { SITE_CSS, labelsFor, analyticsSnippet, adsenseSnippet, adsenseVerifyMeta } from '../pagetypes/_shared/layout.js';

const base = (d) => d.base_url.replace(/\/$/, '');

function shell(domain, { title, description, body, path, monetize = true, lang }) {
  const adsOn = monetize && domain.adsense_status === 'approved' && domain.adsense_client_id;
  return `<!DOCTYPE html><html lang="${h(lang || domain.default_language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${h(title)}</title><meta name="description" content="${h(description)}"><link rel="canonical" href="${h(base(domain) + path)}">
<meta name="generator" content="WebFactory AI"><style>${SITE_CSS}</style>
${monetize ? analyticsSnippet(domain.ga4_measurement_id) : ''}${adsenseVerifyMeta(domain.adsense_client_id)}${adsOn ? adsenseSnippet(domain.adsense_client_id) : ''}</head>
<body><header class="site"><a href="${h(base(domain))}/">${h(domain.site_name)}</a></header><main>${body}</main>
<footer class="site"><a href="${h(base(domain))}/about/">About</a> · <a href="${h(base(domain))}/privacy/">Privacy policy</a> · <a href="${h(base(domain))}/contact/">Contact</a></footer></body></html>`;
}

export function publishedPages(domainId) {
  return q.all(`SELECT p.*, c.slug AS category_slug, c.name AS category_name FROM pages p LEFT JOIN categories c ON c.id = p.category_id
    WHERE p.domain_id = ? AND p.status = 'published' ORDER BY p.published_at DESC`, domainId);
}

export function buildSitemap(domain, pages, categories) {
  const urls = [
    { loc: `${base(domain)}/`, lastmod: pages[0]?.updated_at },
    ...categories.map(c => ({ loc: `${base(domain)}/category/${c.slug}/`, lastmod: c.lastmod })),
    ...pages.map(p => ({ loc: p.url, lastmod: p.updated_at })),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u =>
    `  <url><loc>${h(u.loc)}</loc>${u.lastmod ? `<lastmod>${String(u.lastmod).slice(0, 10)}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`;
}

export function buildSiteFiles(domain) {
  const pages = publishedPages(domain.id);
  const t = labelsFor(domain.default_language);
  const cats = new Map();
  for (const p of pages) if (p.category_slug) {
    if (!cats.has(p.category_slug)) cats.set(p.category_slug, { slug: p.category_slug, name: p.category_name, pages: [], lastmod: p.updated_at });
    cats.get(p.category_slug).pages.push(p);
  }
  const files = {};
  const list = (ps) => `<ul>${ps.map(p => `<li><a href="${h(p.url)}">${h(p.title)}</a>${p.description ? ` — <span class="help">${h(p.description)}</span>` : ''}</li>`).join('')}</ul>`;
  files['index.html'] = shell(domain, {
    title: domain.site_name, description: `${domain.site_name}: free online tools and guides.`, path: '/',
    body: `<h1>${h(domain.site_name)}</h1>${[...cats.values()].map(c => `<section><h2><a href="${h(base(domain))}/category/${h(c.slug)}/">${h(c.name)}</a></h2>${list(c.pages.slice(0, 12))}</section>`).join('')}
${pages.filter(p => !p.category_slug).length ? `<section><h2>${h(t.related)}</h2>${list(pages.filter(p => !p.category_slug))}</section>` : ''}`,
  });
  for (const c of cats.values()) {
    files[`category/${c.slug}/index.html`] = shell(domain, { title: `${c.name} — ${domain.site_name}`, description: `${c.name}: ${c.pages.length} free tools and resources.`, path: `/category/${c.slug}/`, body: `<nav class="crumbs"><a href="${h(base(domain))}/">${h(t.home)}</a></nav><h1>${h(c.name)}</h1>${list(c.pages)}` });
  }
  const contact = domain.contact_email ? `<p>Email: <a href="mailto:${h(domain.contact_email)}">${h(domain.contact_email)}</a></p>` : '<p>Contact details will be published here.</p>';
  files['about/index.html'] = shell(domain, { title: `About — ${domain.site_name}`, description: `About ${domain.site_name}.`, path: '/about/', body: `<h1>About ${h(domain.site_name)}</h1><p>${h(domain.site_name)} publishes free, practical online tools and guides. Each tool is tested before publication and its methodology and sources are listed on the page. Content is produced with the help of automated systems and reviewed against quality checks.</p>` });
  files['contact/index.html'] = shell(domain, { title: `Contact — ${domain.site_name}`, description: `Contact ${domain.site_name}.`, path: '/contact/', body: `<h1>Contact</h1>${contact}` });
  files['privacy/index.html'] = shell(domain, { title: `Privacy policy — ${domain.site_name}`, description: `Privacy policy of ${domain.site_name}.`, path: '/privacy/', body: `<h1>Privacy policy</h1>
<p>Tools on this site run in your browser; values you type are not sent to our servers.</p>
<p>We use Google Analytics to understand aggregate usage. ${domain.adsense_status === 'approved' ? 'We use Google AdSense to show ads. Third-party vendors, including Google, use cookies to serve ads based on prior visits to this or other websites. Google\'s use of advertising cookies enables it and its partners to serve ads based on visits to this and/or other sites. You may opt out of personalized advertising by visiting <a href="https://www.google.com/settings/ads">Ads Settings</a>.' : ''}</p>
<p>See <a href="https://policies.google.com/technologies/partner-sites">how Google uses information from sites that use its services</a>.</p>` });
  files['sitemap.xml'] = buildSitemap(domain, pages, [...cats.values()]);
  files['robots.txt'] = `User-agent: *\nAllow: /\n\nSitemap: ${base(domain)}/sitemap.xml\n`;
  if (domain.adsense_status === 'approved' && domain.adsense_client_id) {
    files['ads.txt'] = `google.com, ${domain.adsense_client_id.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`;
  }
  return { files, pageCount: pages.length, categoryCount: cats.size };
}
