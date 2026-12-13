// Shell del panel: autenticación, menú lateral con submenús y enrutado por History API.
import { get, post } from './lib/api.js';
import { h, toast, closeDrawer } from './lib/ui.js';
import { connectLive, onLiveStatus, disconnectLive } from './lib/live.js';

export const MENU = [
  { path: '/', label: 'Dashboard', ico: '◧', view: 'dashboard' },
  { path: '/visitas', label: 'Visitas', ico: '◔', view: 'visits', sub: [['', 'Resumen'], ['paises', 'Países'], ['paginas', 'Páginas y categorías'], ['audiencia', 'Audiencia y comportamiento']] },
  { path: '/fabrica', label: 'Fábrica', ico: '⚙', view: 'factory', sub: [['', 'Producción en directo'], ['registro', 'Registro de actividad'], ['cola', 'Cola de tareas']] },
  { path: '/paginas', label: 'Páginas web', ico: '▤', view: 'pages', sub: [['', 'Publicadas'], ['despublicadas', 'Despublicadas'], ['tipos', 'Tipos de página']] },
  { path: '/oportunidades', label: 'Oportunidades', ico: '✦', view: 'opportunities', sub: [['', 'Todas'], ['categorias', 'Categorías'], ['descubrimiento', 'Descubrimiento']] },
  { path: '/ingresos', label: 'Ingresos', ico: '$', view: 'revenue', sub: [['', 'Resumen AdSense'], ['paises', 'Por país'], ['monetizacion', 'Monetización de dominios'], ['pagos', 'Pagos']] },
  { path: '/finanzas', label: 'Finanzas', ico: '≡', view: 'finance', sub: [['', 'Resultados'], ['costos', 'Costos']] },
  { path: '/ia', label: 'Inteligencia artificial', ico: '◎', view: 'ai', sub: [['', 'Estado y consumo'], ['modelo', 'Modelo y tarifas']] },
  { path: '/automatizaciones', label: 'Automatizaciones', ico: '↻', view: 'automations' },
  { path: '/integraciones', label: 'Integraciones', ico: '⇄', view: 'integrations' },
  { path: '/asistente', label: 'Asistente de configuración', ico: '✓', view: 'wizard', hidden: true },
  { path: '/configuracion', label: 'Configuración', ico: '⚒', view: 'settings', sub: [['', 'Producción'], ['calidad', 'Calidad'], ['presupuesto', 'Presupuesto'], ['dominios', 'Dominios'], ['cuenta', 'Cuenta']] },
];

const root = document.getElementById('root');
let current = null; // { cleanup }
let user = null;

function matchRoute(pathname) {
  const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  const item = MENU.find(m => m.path === '/' + (parts[0] || '')) || MENU[0];
  return { item, sub: parts[1] || '', rest: parts.slice(2) };
}

export function navigate(path, replace = false) {
  if (replace) history.replaceState({}, '', path); else history.pushState({}, '', path);
  render();
}

// ---------- App instalable (PWA) ----------
let installPrompt = null;
function showInstall() {
  const el = document.getElementById('install');
  if (el) el.hidden = !installPrompt || matchMedia('(display-mode: standalone)').matches;
}
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; showInstall(); });
window.addEventListener('appinstalled', () => { installPrompt = null; showInstall(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

function shell() {
  root.innerHTML = `<div class="app" id="app">
    <nav class="sidebar" aria-label="Menú principal">
      <div class="brand"><span class="logo">W</span> WebFactory AI</div>
      <div id="nav"></div>
      <div class="foot"><div><span class="live-dot" id="live-dot"></span><span id="live-text">Conectando…</span></div>
        <div id="install" style="margin-top:6px" hidden><a href="#" id="install-btn">⤓ Instalar app en el escritorio</a></div><div style="margin-top:6px"><a href="/asistente" data-link>Asistente de configuración</a></div><div style="margin-top:6px">${h(user.username)} · <a href="#" id="logout">Salir</a></div></div>
    </nav>
    <div class="main"><header class="topbar"><button class="menu-btn" id="menu-btn" aria-label="Menú">☰</button><h1 id="title"></h1><div class="spacer"></div><div id="top-actions" class="row"></div></header>
      <section class="content" id="view"></section></div></div>`;
  document.getElementById('logout').onclick = async (e) => { e.preventDefault(); await post('/api/auth/logout'); disconnectLive(); user = null; boot(); };
  showInstall();
  document.getElementById('install-btn').onclick = async (e) => {
    e.preventDefault();
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice.catch(() => {});
    installPrompt = null; showInstall();
  };
  document.getElementById('menu-btn').onclick = () => document.getElementById('app').classList.toggle('nav-open');
  onLiveStatus((on) => {
    document.getElementById('live-dot')?.classList.toggle('on', on);
    const t = document.getElementById('live-text'); if (t) t.textContent = on ? 'En directo' : 'Reconectando…';
  });
  connectLive();
}

function renderNav(active, sub) {
  const nav = document.getElementById('nav');
  nav.innerHTML = MENU.filter(m => !m.hidden || m === active).map(m => {
    const isActive = m === active;
    if (!m.sub) return `<a class="nav-item ${isActive ? 'active' : ''}" href="${m.path}" data-link><span class="ico">${m.ico}</span>${h(m.label)}</a>`;
    return `<div class="nav-group ${isActive ? 'open' : ''}"><button class="nav-item ${isActive ? 'active' : ''}" data-toggle><span class="ico">${m.ico}</span>${h(m.label)}<span class="chev">▶</span></button>
      <div class="subnav">${m.sub.map(([s, l]) => `<a href="${m.path}${s ? '/' + s : ''}" data-link class="${isActive && sub === s ? 'active' : ''}">${h(l)}</a>`).join('')}</div></div>`;
  }).join('');
  nav.querySelectorAll('[data-toggle]').forEach(b => b.onclick = () => {
    const g = b.parentElement; const was = g.classList.contains('open');
    if (!was) { const first = g.querySelector('.subnav a'); navigate(first.getAttribute('href')); } else g.classList.remove('open');
  });
}

async function render() {
  closeDrawer();
  current?.cleanup?.();
  current = null;
  const { item, sub, rest } = matchRoute(location.pathname);
  document.getElementById('app')?.classList.remove('nav-open');
  renderNav(item, sub);
  const subLabel = item.sub?.find(([s]) => s === sub)?.[1];
  document.getElementById('title').textContent = subLabel && sub ? `${item.label} · ${subLabel}` : item.label;
  document.title = `${item.label} — WebFactory AI`;
  document.getElementById('top-actions').innerHTML = '';
  const view = document.getElementById('view');
  view.innerHTML = '<div class="empty">Cargando…</div>';
  try {
    const mod = await import(`./views/${item.view}.js`);
    current = (await mod.default(view, { sub, rest, actions: document.getElementById('top-actions'), navigate })) || null;
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="card"><b class="err">Error al cargar la vista</b><p class="muted">${h(e.message)}</p></div>`;
  }
}

function loginView(needsSetup) {
  const linkToken = new URLSearchParams(location.search).get('setup');
  root.innerHTML = `<div class="login"><form class="card" id="login-form">
    <div class="brand" style="padding:0 0 14px"><span class="logo">W</span> WebFactory AI</div>
    <h1>${needsSetup ? 'Crear administrador' : 'Acceso privado'}</h1>
    <p class="muted small">${needsSetup ? (linkToken ? 'Bienvenido. Elija su usuario y una contraseña (mínimo 12 caracteres) para crear la cuenta de administrador.' : 'Primera ejecución: abra el enlace de configuración que mostró el instalador, o indique el SETUP_TOKEN del archivo .env.') : 'Panel interno. Sin anuncios ni indexación.'}</p>
    <div class="form" style="grid-template-columns:1fr">
      ${needsSetup ? (linkToken ? `<input type="hidden" name="setup_token" value="${h(linkToken)}">` : '<label>SETUP_TOKEN<input class="inp" name="setup_token" required autocomplete="off"></label>') : ''}
      <label>Usuario<input class="inp" name="username" required autocomplete="username"></label>
      <label>Contraseña<input class="inp" name="password" type="password" required autocomplete="${needsSetup ? 'new-password' : 'current-password'}" minlength="${needsSetup ? 12 : 1}"></label>
      <button class="btn primary" type="submit">${needsSetup ? 'Crear y entrar' : 'Entrar'}</button>
      <div class="err small" id="login-err"></div></div></form></div>`;
  document.getElementById('login-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    try {
      if (needsSetup) await post('/api/auth/setup', f);
      const r = await post('/api/auth/login', { username: f.username, password: f.password });
      user = r.user;
      if (needsSetup) history.replaceState({}, '', '/asistente');
      start();
    } catch (err) { document.getElementById('login-err').textContent = err.message; }
  };
}

async function start() {
  shell();
  if (location.pathname === '/' && !sessionStorage.getItem('wf-wizard-seen')) {
    try { const s = await get('/api/setup/status'); if (!s.complete) { sessionStorage.setItem('wf-wizard-seen', '1'); history.replaceState({}, '', '/asistente'); } } catch { /* sigue al panel */ }
  }
  render();
}

async function boot() {
  try {
    const me = await get('/api/auth/me');
    if (me.user) { user = me.user; start(); } else loginView(me.needs_setup);
  } catch (e) { root.innerHTML = `<div class="login"><div class="card err">${h(e.message)}</div></div>`; }
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link], a[href^="/"]:not([target]):not([href^="/api/"])');
  if (!a || e.metaKey || e.ctrlKey || e.button !== 0) return;
  e.preventDefault();
  navigate(a.getAttribute('href'));
});
window.addEventListener('popstate', render);
window.addEventListener('wf:unauthorized', () => { if (user) { user = null; disconnectLive(); toast('Sesión expirada', 'err'); boot(); } });
boot();
