// Gráficos SVG propios: barras con etiquetas numéricas y tooltip, líneas y mapa mundial.
import { h, fmtN, fmtDate } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
const niceMax = (v) => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; };

function tooltip(container) {
  let tip = container.querySelector('.tip');
  if (!tip) { tip = document.createElement('div'); tip.className = 'tip hidden'; container.appendChild(tip); }
  return {
    show(html, x, y) {
      tip.innerHTML = html; tip.classList.remove('hidden');
      const w = tip.offsetWidth, cw = container.clientWidth;
      tip.style.left = `${Math.min(Math.max(0, x - w / 2), cw - w)}px`; tip.style.top = `${Math.max(0, y - tip.offsetHeight - 10)}px`;
    },
    hide() { tip.classList.add('hidden'); },
  };
}

/** Barra con esquinas superiores redondeadas (4px), anclada a la base. */
function barPath(x, y, w, hgt, r = 4) {
  if (hgt <= 0) return '';
  r = Math.min(r, w / 2, hgt);
  return `M${x},${y + hgt}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt}Z`;
}

/**
 * Barras verticales.
 * opts: data [{key,label,value,missing,extra}], fmt, color, height, compare [{value}] (período anterior, contorno),
 *       tipHtml(d,i), labelEvery ('auto'|n)
 */
export function barChart(el, data, opts = {}) {
  const { fmt = fmtN, color = 'var(--orange)', height = 260, compare = null, tipHtml = null, xLabel = (d) => fmtDate(d.key) } = opts;
  el.classList.add('chart');
  if (!data.length) { el.innerHTML = '<div class="empty">Sin datos en el período</div>'; return; }
  const W = Math.max(320, el.clientWidth || 800), H = height, m = { t: 22, r: 8, b: 26, l: 44 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const allInt = data.every(d => Number.isInteger(d.value || 0));
  const max = niceMax(Math.max(allInt ? 4 : 0, ...data.map(d => d.value || 0), ...(compare || []).map(d => d?.value || 0)));
  const step = iw / data.length, gap = Math.min(2 + step * 0.18, 14), bw = Math.max(1, step - gap);
  const y = (v) => m.t + ih - (v / max) * ih;
  const every = data.length <= 16 ? 1 : Math.ceil(data.length / 12);
  const maxIdx = data.reduce((bi, d, i) => (d.value > (data[bi].value || 0) ? i : bi), 0);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${h(opts.aria || 'Gráfico de barras')}">`;
  for (let i = 0; i <= 4; i++) { const v = (max / 4) * i, yy = y(v); s += `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/><text class="axis" x="${m.l - 6}" y="${yy + 3}" text-anchor="end">${fmtN(v, max < 10 ? 1 : 0)}</text>`; }
  data.forEach((d, i) => {
    const x = m.l + i * step + gap / 2;
    if (compare?.[i]?.value != null) { const cv = compare[i].value, cy = y(cv); s += `<path d="${barPath(x, cy, bw, m.t + ih - cy)}" fill="none" stroke="var(--dim)" stroke-dasharray="3 2" stroke-width="1"/>`; }
    if (d.missing) s += `<rect x="${x}" y="${m.t + ih - 3}" width="${bw}" height="3" fill="var(--line2)" rx="1"/>`;
    else s += `<path class="barmark" data-i="${i}" d="${barPath(x, y(d.value || 0), bw, m.t + ih - y(d.value || 0))}" fill="${d.color || color}"/>`;
    const showLbl = !d.missing && d.value > 0 && (data.length <= 31 ? (bw >= 14 || i % every === 0 || i === maxIdx) : (i === maxIdx || i === data.length - 1));
    if (showLbl) s += `<text class="lbl" x="${x + bw / 2}" y="${y(d.value) - 5}" text-anchor="middle">${fmt(d.value)}</text>`;
    if (i % every === 0 || i === data.length - 1) s += `<text class="axis" x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${h(xLabel(d))}</text>`;
    s += `<rect class="hit" data-i="${i}" x="${m.l + i * step}" y="${m.t}" width="${step}" height="${ih}"/>`;
  });
  s += `<line x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih}" y2="${m.t + ih}" stroke="var(--line2)"/></svg>`;
  el.innerHTML = s;
  const tip = tooltip(el);
  el.querySelectorAll('.hit').forEach(r => {
    r.addEventListener('mousemove', (e) => {
      const i = +r.dataset.i, d = data[i], rect = el.getBoundingClientRect();
      el.querySelectorAll('.barmark').forEach(b => b.classList.toggle('hover', +b.dataset.i === i));
      tip.show(tipHtml ? tipHtml(d, i) : `<b>${h(xLabel(d))}</b><br>${d.missing ? '<span class="k">Dato aún no disponible</span>' : fmt(d.value)}${compare?.[i]?.value != null ? `<br><span class="k">Anterior:</span> ${fmt(compare[i].value)}` : ''}`, e.clientX - rect.left, e.clientY - rect.top);
    });
    r.addEventListener('mouseleave', () => { tip.hide(); el.querySelectorAll('.barmark.hover').forEach(b => b.classList.remove('hover')); });
  });
}

/** Líneas (misma unidad, un solo eje). series: [{name,color,values:[number|null]}], keys: fechas */
export function lineChart(el, keys, series, { height = 220, fmt = fmtN } = {}) {
  el.classList.add('chart');
  if (!keys.length) { el.innerHTML = '<div class="empty">Sin datos</div>'; return; }
  const W = Math.max(320, el.clientWidth || 800), H = height, m = { t: 14, r: 10, b: 24, l: 44 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const max = niceMax(Math.max(series.every(sr => sr.values.every(v => v == null || Number.isInteger(v))) ? 4 : 0.0001, ...series.flatMap(s => s.values.filter(v => v != null))));
  const x = (i) => m.l + (keys.length === 1 ? iw / 2 : (i / (keys.length - 1)) * iw), y = (v) => m.t + ih - (v / max) * ih;
  const every = Math.ceil(keys.length / 10);
  let s = `<svg viewBox="0 0 ${W} ${H}">`;
  for (let i = 0; i <= 4; i++) { const v = (max / 4) * i; s += `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${m.l - 6}" y="${y(v) + 3}" text-anchor="end">${fmtN(v)}</text>`; }
  keys.forEach((k, i) => { if (i % every === 0) s += `<text class="axis" x="${x(i)}" y="${H - 7}" text-anchor="middle">${h(fmtDate(k))}</text>`; });
  for (const sr of series) {
    let d = '', pen = false;
    sr.values.forEach((v, i) => { if (v == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i)},${y(v)}`; pen = true; });
    s += `<path d="${d}" fill="none" stroke="${sr.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  }
  s += `<line class="cross hidden" y1="${m.t}" y2="${m.t + ih}" stroke="var(--dim)" stroke-dasharray="2 2"/><rect class="hit" x="${m.l}" y="${m.t}" width="${iw}" height="${ih}"/></svg>`;
  el.innerHTML = (series.length > 1 ? `<div class="legend">${series.map(sr => `<span><i style="background:${sr.color}"></i>${h(sr.name)}</span>`).join('')}</div>` : '') + s;
  const tip = tooltip(el), svg = el.querySelector('svg'), cross = el.querySelector('.cross');
  el.querySelector('.hit').addEventListener('mousemove', (e) => {
    const r = svg.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(keys.length - 1, Math.round(((px - m.l) / iw) * (keys.length - 1))));
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.classList.remove('hidden');
    const er = el.getBoundingClientRect();
    tip.show(`<b>${h(fmtDate(keys[i]))}</b>${series.map(sr => `<br><i style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${sr.color}"></i> <span class="k">${h(sr.name)}:</span> ${sr.values[i] == null ? '—' : fmt(sr.values[i])}`).join('')}`, e.clientX - er.left, e.clientY - er.top);
  });
  el.querySelector('.hit').addEventListener('mouseleave', () => { tip.hide(); cross.classList.add('hidden'); });
}

// ---------- Mapa mundial (d3-geo + world-atlas servidos localmente) ----------
let geoReady = null;
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); }); }
async function loadGeo() {
  geoReady ??= (async () => {
    await loadScript('/vendor/d3-array.js'); await loadScript('/vendor/d3-geo.js'); await loadScript('/vendor/topojson.js');
    const world = await (await fetch('/vendor/countries-110m.json')).json();
    return window.topojson.feature(world, world.objects.countries).features;
  })();
  return geoReady;
}

/** rows: [{numeric, name, country, value}] ; onSelect(row) */
export async function worldMap(el, rows, { onSelect, selected = null, fmt = fmtN, metricName = 'Sesiones' } = {}) {
  el.classList.add('chart', 'map');
  let features;
  try { features = await loadGeo(); } catch { el.innerHTML = '<div class="empty">No se pudo cargar el mapa</div>'; return; }
  const W = Math.max(320, el.clientWidth || 800), H = Math.round(W * 0.48);
  const proj = window.d3.geoNaturalEarth1().fitSize([W, H], { type: 'FeatureCollection', features: features.filter(f => f.properties.name !== 'Antarctica') });
  const path = window.d3.geoPath(proj);
  const byNum = Object.fromEntries(rows.filter(r => r.numeric).map(r => [String(r.numeric).padStart(3, '0'), r]));
  const max = Math.max(1, ...rows.map(r => r.value || 0));
  // Rampa secuencial de un solo tono (naranja), más luminoso = más tráfico.
  const color = (v) => { if (!v) return '#262220'; const t = Math.sqrt(v / max); const mix = (a, b) => Math.round(a + (b - a) * t); return `rgb(${mix(70, 255)},${mix(38, 120)},${mix(22, 57)})`; };
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Mapa mundial de audiencia">`;
  for (const f of features) {
    if (f.properties.name === 'Antarctica') continue;
    const id = String(f.id).padStart(3, '0'), r = byNum[id];
    s += `<path class="land ${r && selected === r.country ? 'sel' : ''}" data-id="${id}" d="${path(f)}" fill="${color(r?.value)}"><title>${h(f.properties.name)}</title></path>`;
  }
  s += '</svg>';
  el.innerHTML = s + `<div class="legend"><span>Menos</span><span style="display:inline-block;width:120px;height:8px;border-radius:4px;background:linear-gradient(90deg,#462616,#ff7839)"></span><span>Más ${h(metricName.toLowerCase())}</span></div>`;
  const tip = tooltip(el);
  el.querySelectorAll('path.land').forEach(p => {
    const r = byNum[p.dataset.id];
    p.querySelector('title')?.remove();
    p.addEventListener('mousemove', (e) => { const er = el.getBoundingClientRect(); const name = features.find(f => String(f.id).padStart(3, '0') === p.dataset.id)?.properties.name; tip.show(`<b>${h(r?.name || name)}</b><br><span class="k">${h(metricName)}:</span> ${r ? fmt(r.value) : '0'}`, e.clientX - er.left, e.clientY - er.top); });
    p.addEventListener('mouseleave', () => tip.hide());
    p.addEventListener('click', () => { if (r && onSelect) onSelect(r); });
  });
}
