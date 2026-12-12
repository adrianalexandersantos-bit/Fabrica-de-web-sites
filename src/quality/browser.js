// Prueba de humo en navegador headless (Playwright) si está instalado en el servidor.
// Bloquea toda la red: la página debe funcionar de forma autónoma.
let pw = undefined;
async function loadPlaywright() {
  if (pw !== undefined) return pw;
  try { pw = (await import('playwright')).default ?? (await import('playwright')); }
  catch { try { const { createRequire } = await import('node:module'); pw = createRequire(import.meta.url)('playwright'); } catch { pw = null; } }
  return pw;
}

export async function browserAvailable() { return !!(await loadPlaywright()); }

export async function smokeTest(html, { selector = '#wf-tool', viewport = { width: 390, height: 844 } } = {}) {
  const lib = await loadPlaywright();
  if (!lib) return { available: false, cases: [] };
  const browser = await lib.chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const errors = [];
  try {
    const page = await browser.newPage({ viewport });
    await page.route('**/*', r => r.abort());
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/net::ERR_FAILED|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.setContent(html, { waitUntil: 'load', timeout: 20000 });
    const hasSel = await page.$(selector) != null;
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const result = await page.evaluate(() => { const r = document.getElementById('wf-result'); return r ? r.textContent.trim().length : null; });
    const cases = [
      { name: 'Navegador: sin errores JavaScript', ok: errors.length === 0, error: errors.slice(0, 3).join(' | ') || null },
      { name: `Navegador: existe ${selector}`, ok: hasSel },
      { name: 'Móvil (390px): sin desbordamiento horizontal', ok: overflow <= 2, got: overflow },
    ];
    if (result !== null) cases.push({ name: 'Navegador: el resultado se calcula al cargar', ok: result > 0 });
    return { available: true, cases };
  } finally { await browser.close(); }
}
