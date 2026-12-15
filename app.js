'use strict';
/* e-hive Euclid test viewer: a UMAP manifold of the patch's galaxies with our
   morphology fits, and a sparkly-lens target list for grading. Plain JS, no
   build step; everything is fetched from data/, written by scripts/export_viz.py.
   The colour-by picker, scales and legend are in colourby.js, loaded first. */

// ?set=overlap shows the overlap-patch type map (data-overlap/); anything else is the 10k sample (data/).
const DATA = new URLSearchParams(location.search).get('set') === 'overlap' ? 'data-overlap/' : 'data/';
const KEYS = {grades: 'ehive_grades_v1', grader: 'ehive_grader_v1'};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const GRADES = ['A', 'B', 'C', 'junk'];

// Plot colours and colour-by scales come from the custom properties at the top of style.css, so the
// palette changes in one place; the values after them are used only if the stylesheet lacks them.
const cssVar = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const cssList = (name, fallback) => { const v = cssVar(name, ''); return v ? v.split(',').map((x) => x.trim()) : fallback; };
const T = {plotLight: cssVar('--plot-light', '#fbf9f4'), plotDark: cssVar('--plot-dark', '#24211f'),
  inkLight: cssVar('--plot-ink-light', '#6e665d'), inkDark: cssVar('--plot-ink-dark', '#b5ada2'),
  axisLight: cssVar('--plot-axis-light', '#d8d0c0'), axisDark: cssVar('--plot-axis-dark', '#4a443e'),
  noneLight: cssVar('--none-light', '#d8d0c0'), noneDark: cssVar('--none-dark', '#3f3a36'),
  fadeLight: cssVar('--plot-fade-light', '#d8d0c0'), fadeDark: cssVar('--plot-fade-dark', '#3f3a36'),
  ring: cssVar('--accent-ring', '#c4573d'), ringDark: cssVar('--accent-ring-dark', '#e58b72'),
  gridLight: cssVar('--plot-grid-light', '#efeae0'), gridDark: cssVar('--plot-grid-dark', '#302c29'),
  surface: cssVar('--surface', '#fbf9f4'), font: cssVar('--font', 'system-ui, sans-serif'),
  hist: cssVar('--plot-hist', '#d8d0c0'), shadow: cssVar('--shadow-rgb', '46, 41, 37'),
  accent: cssVar('--accent', '#c4573d'), accentName: cssVar('--accent-name', 'terracotta').replace(/["']/g, '')};
// Colour-by scales, low to high. Each plot has its own palette (style.css: --map-* for the UMAP map, --plot-* for
// the plot of two columns): a sequential and a diverging ramp and an accent for its own chips and head; the
// categories are one set for both, so a category keeps its colour across the plots. Where the stylesheet has
// no per-plot ramps (the light palette), both plots take --scale-seq and --scale-div. The fallbacks are the
// light palette's.
const SEQ = cssList('--scale-seq', ['#f6eedc', '#dfa35a', '#b44a3c', '#4a1f3a']);
const DIV = cssList('--scale-div', ['#1d4f4a', '#8fc0a4', '#f4efe6', '#e3a27e', '#7e2a22']);
const PALETTES = Object.fromEntries(['map', 'plot'].map((n) => [n, {name: n, seq: cssList(`--${n}-seq`, SEQ),
  div: cssList(`--${n}-div`, DIV), accent: cssVar(`--${n}-accent`, T.accent)}]));
const QUAL = cssList('--scale-qual', ['#c4573d', '#5fa583', '#c2922b']);  // categories in fixed order; the rest fold into OTHER
const OTHER = cssVar('--scale-other', '#b9a88c');
// The plots' ground for the points and for the images (thumbnails read best on a dark one): both dark in the
// explorer's dark palette; light and dark in the light one
const darkPlot = () => D.mode === 'images';
const ground = () => (darkPlot() ? T.plotDark : T.plotLight);
const NONE = () => (darkPlot() ? T.noneDark : T.noneLight);  // objects with no value
const RESID = ['#338ced', '#3b70ad', '#3c5471', '#383838', '#724947', '#ad5755', '#eb6263'];

// ---------- icons: one thin outline on a 24 px grid (1.5 px stroke, round caps and joins), at most one
// flat fill, drawn in currentColor; each sits beside its text label and is hidden from screen readers
const ICONS = {
  map: '<path d="M4 4v16h16"/><circle cx="9" cy="14.5" r="1.6" class="f"/><circle cx="13" cy="10" r="1.6" class="f"/>'
    + '<circle cx="17.5" cy="12.5" r="1.6" class="f"/><circle cx="16" cy="6.5" r="1.6" class="f"/>'
    + '<circle cx="10.5" cy="8" r="1.6" class="f"/>',
  lens: '<circle cx="12" cy="12" r="2.2" class="f"/><path d="M5.6 9.2a7 7 0 0 1 12.8 0"/><path d="M8.5 18.1a7 7 0 0 0 7 0"/>'
    + '<path d="M19.5 4.5v2M18.5 5.5h2"/>',
  points: '<circle cx="7" cy="15" r="2.2" class="f"/><circle cx="12.5" cy="9" r="2.2" class="f"/>'
    + '<circle cx="17" cy="15.5" r="2.2" class="f"/>',
  tiles: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/>'
    + '<rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5" class="f"/>',
  scope: '<path d="M4.5 12.5l11.5-5 1.6 3.6-11.5 5z"/><path d="M16 7.5l2.6-1.1 1.6 3.6-2.6 1.1"/>'
    + '<path d="M11.2 14.1 8 20.5M12.6 13.5l3.4 7"/>',
  rows: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
  sky: '<circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="3.6" ry="8"/><path d="M4 12h16"/>',
  cards: '<rect x="4" y="4" width="7" height="16" rx="1.5"/><rect x="13" y="4" width="7" height="16" rx="1.5"/>',
  // a plot expanded to the whole width, and back to both side by side; the Help chip
  expand: '<path d="M14 4h6v6M20 4l-6.5 6.5M10 20H4v-6M4 20l6.5-6.5"/>',
  panes: '<rect x="3.5" y="5" width="7.5" height="14" rx="1.5"/><rect x="13" y="5" width="7.5" height="14" rx="1.5"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r="0.9" class="f"/>',
  // drag tools
  pan: '<path d="M12 4v16M4 12h16M12 4l-2.5 2.5M12 4l2.5 2.5M12 20l-2.5-2.5M12 20l2.5-2.5M4 12l2.5-2.5M4 12l2.5 2.5'
    + 'M20 12l-2.5-2.5M20 12l-2.5 2.5"/>',
  box: '<rect x="4.5" y="6" width="15" height="12" rx="1" stroke-dasharray="3 2.6"/>',
  lasso: '<path d="M12 5c4.4 0 7.5 2 7.5 4.6S16.4 14.2 12 14.2 4.5 12.2 4.5 9.6 7.6 5 12 5z" stroke-dasharray="3 2.6"/>'
    + '<path d="M8.6 13.4c-1.3 1.5-.9 3.1.8 3.6s2 2 .9 3"/>',
  swap: '<path d="M4 8h15M19 8l-3-3M19 8l-3 3M20 16H5M5 16l3-3M5 16l3 3"/>',  // x and y trade places
  fliph: '<path d="M5 12h14M5 12l3-3M5 12l3 3M19 12l-3-3M19 12l-3 3"/>',     // reverse the x axis
  flipv: '<path d="M12 5v14M12 5l-3 3M12 5l3 3M12 19l-3-3M12 19l3-3"/>',     // reverse the y axis
};
function icon(name) {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" `
    + `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
  for (const f of t.content.querySelectorAll('.f')) Object.assign(f.style, {fill: 'currentColor', stroke: 'none'});
  return t.content.firstChild;
}

// ---------- helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
function h(tag, attrs = {}, ...kids) {  // tiny DOM builder: h('p', {class: 'x'}, 'text', child)
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid);
  return el;
}
const fmt = (v, d = 2) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(d).replace('-', '−'));
function fmtSig(v, sig = 4) {  // significant digits: 10.53, 0.001234, 1.5e7
  if (v == null || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  const s = a !== 0 && (a >= 1e6 || a < 1e-3) ? v.toExponential(sig - 1).replace(/\.?0+e/, 'e').replace('e+', 'e')
    : String(Number(v.toPrecision(sig)));
  return s.replace(/-/g, '−');
}
const getJSON = (path) => fetch(DATA + path).then((r) => {
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), {status: r.status});
  return r.json();
});
const loadImage = (src) => new Promise((ok, fail) => {
  const im = new Image();
  Object.assign(im, {onload: () => ok(im), onerror: () => fail(new Error(src)), src});
});
function readStore(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
function writeStore(key, value) {
  try { localStorage.setItem(key, value); } catch (e) { flash('Could not save: browser storage is unavailable.'); }
}
const hex2rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
function rampColor(stops, t) {
  const x = t * (stops.length - 1), k = Math.min(Math.floor(x), stops.length - 2), f = x - k;
  const a = hex2rgb(stops[k]), b = hex2rgb(stops[k + 1]);
  return `rgb(${a.map((v, j) => Math.round(v + (b[j] - v) * f)).join(',')})`;
}
// colour-scale legend: end words either side of the bar, tick values under it
const scaleLegend = (stops, ticks, ends) => h('span', {class: 'lg-scale'},
  ends && h('span', {class: 'lg-end'}, ends[0]),
  h('span', {class: 'lg-mid'},
    h('span', {class: 'lg-bar', style: `background:linear-gradient(to right, ${stops.join(', ')})`}),
    h('span', {class: 'lg-ticks'}, ticks.map((t) => h('span', {}, t)))),
  ends && h('span', {class: 'lg-end'}, ends[1]));

// ---------- Observe and Show on sky links (observeUrl, skyUrl: links.js, loaded first) ----------
// The id stays the exported string throughout: Euclid object ids exceed 2^53, beyond what a JS number holds.
const observeLink = (t) => (t.ra == null || t.dec == null ? null
  : h('a', {class: 'observe', href: observeUrl(t), target: '_blank', rel: 'noopener',
    title: `Plan follow-up observations of ${t.name} (opens the planner in a new tab)`}, icon('scope'), 'Observe ↗'));
// the sky map (sky.html) centred on the object, its popup open
const skyLink = (t) => (t.ra == null || t.dec == null ? null
  : h('a', {class: 'sky-link', href: skyUrl({ra: t.ra, dec: t.dec, id: t.id}),
    title: `Show ${t.name} on the Euclid sky map`}, icon('sky'), 'Show on sky'));

function showTab(name) {
  for (const t of ['umap', 'sparkly']) {
    const on = t === name, tab = $(`#tab-${t}`);
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    $(`#view-${t}`).hidden = !on;
  }
  writeHash(name);
  if (name === 'umap') for (const P of PLOTS) P.resize();
}

// URL state: #umap?view=images&x=<key>&xlog=1&xflip=1&y=<key>&ylog=0&c=<key>&sel=<id>&frames=0&density=off,
// defaults left out, so that a view can be shared. x and y are the second plot's axes (the map is always the
// UMAP); c the colour-by column; sel the selected object. The two plots always open side by side: a plot
// expanded to the whole width is not kept, and the layout= of older links is ignored. #sparkly carries nothing. Values the page has not applied yet (a catalogue
// column still loading) are written back as the URL gave them, so a reload meanwhile loses nothing.
function readHash() {
  const [tab, q] = location.hash.slice(1).split('?');
  return {tab, q: new URLSearchParams(q || '')};
}
function writeHash(tab = $('#tab-sparkly').getAttribute('aria-selected') === 'true' ? 'sparkly' : 'umap') {
  const q = new URLSearchParams(), st = START.q;
  if (tab === 'umap') {
    if (D.mode === 'images') q.set('view', 'images');
    for (const a of ['x', 'y']) {
      if (PENDING.axes) {  // the second plot is not set up yet: keep what the URL asked for
        for (const k of [a, `${a}log`, `${a}flip`]) if (st.get(k) != null) q.set(k, st.get(k));
        continue;
      }
      if (!V || !V.ready || isLanding(a)) continue;
      const {key, log, flip} = V.ax[a];
      q.set(a, key);
      q.set(`${a}log`, log ? '1' : '0');
      if (flip !== axisDefaults(a, key).flip) q.set(`${a}flip`, flip ? '1' : '0');
    }
    const c = PENDING.c ? st.get('c') : CB.key !== DEFAULT_COLOUR ? CB.key : null;
    if (c) q.set('c', c);
    const sel = D.sel >= 0 ? D.pts[D.sel].id : PENDING.sel ? st.get('sel') : null;
    if (sel != null) q.set('sel', sel);
    if (!D.frames) q.set('frames', '0');
    if (D.density !== 'auto') q.set('density', D.density);
  }
  const s = q.toString();
  history.replaceState(null, '', `#${tab}${s ? `?${s}` : ''}`);
}

// ---------- UMAP tab: two linked plots ----------
// D: what both plots show. pts: the objects; UX, UY: their UMAP coordinates; bins, binColors, order: the
// colour-by column's colours and draw order (colourby.js); hover, hoverFrom: the object under the pointer and
// the plot it is hovered on; last: the last object hovered (kept in the side bar); sel: the pinned object; group:
// a box or lasso selection ({mask, n, list, gen}); layout: both side by side, or one plot expanded to the whole
// width (map, plot); tool: what a drag does (pan, box, lasso).
const D = {pts: [], UX: null, UY: null, sheets: [], decoded: [], meta: null, bins: new Int16Array(0), binColors: [],
  order: new Int32Array(0), mode: 'points', frames: true, density: 'auto', hover: -1, hoverFrom: null, sel: -1, group: null, nMorph: 0,
  raf: 0, tool: 'pan', layout: 'both', groupGen: 0, last: -1};
// U: the map (always the UMAP); V: the second plot (any two columns). Both from plot.js.
let U = null, V = null;
const PLOTS = [];
const DEFAULT_COLOUR = 'p:mag_vis';
const PENDING = {axes: true, c: false, sel: false};  // URL values not applied yet (writeHash keeps them)
let LANDING = null;  // the second plot's landing axes in this export ({x: key, y: key}), or null
const STACK = window.matchMedia('(max-width: 699px)');  // too narrow for two side by side: one above the other

// Presets of the second plot: [y, x] column pairs, the first pair whose columns this export has is used
const PLOT_PRESETS = [
  {id: 'mass-z', label: 'Stellar mass against redshift', short: 'M★ – z',
    pairs: [['phz_pp_median_stellarmass', 'phz_median']]},
  {id: 'size-n', label: 'Size against Sérsic index', short: 'Size – n',
    pairs: [['sersic_sersic_vis_radius', 'sersic_sersic_vis_index'], ['ours_sersic_r_eff_arcsec', 'ours_sersic_n']]},
  {id: 'size-mass', label: 'Size against stellar mass', short: 'Size – M★',
    pairs: [['sersic_sersic_vis_radius', 'phz_pp_median_stellarmass'], ['ours_sersic_r_eff_arcsec', 'phz_pp_median_stellarmass']]},
  {id: 'cmd', label: 'Colour against magnitude', short: 'Colour – mag',
    pairs: [['color_vis_h', 'mag_vis_2fwhm_aper'], ['p:color_vis_h', 'p:mag_vis']]},
  {id: 'gini-m20', label: 'Gini against M20 (M20 decreasing to the right)', short: 'Gini – M20', xflip: true,
    pairs: [['ours_gini', 'ours_m20'], ['gini', 'moment_20'], ['p:gini', 'p:m20']]},
  {id: 'c-a', label: 'Concentration against asymmetry', short: 'C – A',
    pairs: [['ours_concentration', 'ours_asymmetry'], ['concentration', 'asymmetry']]},
];
const hasCol = (k) => isUmapKey(k) || CB.cols.has(k);
const presetPair = (p) => p.pairs.find(([y, x]) => hasCol(y) && hasCol(x)) || null;

// Every plot that needs it is drawn in one animation frame. Called directly (the browser checks time it),
// with nothing marked, it draws every shown plot in full.
function schedule() { if (!D.raf) D.raf = requestAnimationFrame(draw); }
function draw() {
  D.raf = 0;
  const shown = PLOTS.filter((p) => p.shown && p.W), any = shown.some((p) => p.dirty || p.ovDirty);
  for (const p of shown) {
    if (p.dirty || !any) p.draw();
    if (p.ovDirty || !any) p.drawOverlay();
  }
}
function redraw() { for (const p of PLOTS) p.redraw(); paneSoon(); }
// the map's (the first plot's) hover pick and zoom, as the browser checks call them
const pick = (mx, my) => U.pick(mx, my);
const zoomAt = (mx, my, f) => U.zoomAt(mx, my, f);

// Why a tab has no data: opened as a local file (file://), the browser blocks the page's data loads
const noData = (missing) => (location.protocol === 'file:'
  ? 'This page was opened as a local file, and the browser blocks it from loading its data. Serve the folder '
    + 'instead: run python -m http.server in it and open http://localhost:8000/.'
  : missing);
async function initUmap() {
  U = makePlot({name: 'map', wrap: $('#wrap-map'), umap: true});
  V = makePlot({name: 'plot', wrap: $('#wrap-plot')});
  PLOTS.push(U, V);
  U.help = $('#panel-help');
  initPicker();
  bindControls();
  for (const P of PLOTS) {
    bindPlot(P);
    new ResizeObserver(() => P.resize()).observe(P.wrap);
  }
  initSplit();
  initPane();
  // the two head bars share one height, so the plots below them start level (the second's pickers may wrap)
  const heads = [...document.querySelectorAll('#plots .plot-head')];
  let headRaf = 0;
  const headRO = new ResizeObserver(() => {
    cancelAnimationFrame(headRaf);
    headRaf = requestAnimationFrame(() => {
      for (const e of heads) e.style.minHeight = '';
      const shown = heads.filter((e) => e.offsetParent), m = Math.max(0, ...shown.map((e) => e.offsetHeight));
      if (shown.length > 1 && !STACK.matches) for (const e of shown) e.style.minHeight = `${m}px`;
    });
  });
  for (const e of document.querySelectorAll('#plots, #plots .pcol, #plots .plot-head')) headRO.observe(e);
  STACK.addEventListener('change', applyLayout);
  try {
    [D.pts, D.meta] = await Promise.all([getJSON('umap_points.json'), getJSON('sprites_meta.json')]);
  } catch (e) {
    const msg = noData('No UMAP data has been exported yet (data/umap_points.json).');
    V.available = false;
    applyLayout();
    return Object.assign($('#umap-empty'), {hidden: false, textContent: msg});
  }
  D.UX = Float64Array.from(D.pts, (p) => p.x);
  D.UY = Float64Array.from(D.pts, (p) => p.y);
  D.nMorph = D.pts.filter((p) => p.morph).length;
  initSed();  // once meta.json is in too
  $('#n-morph').textContent = `${D.nMorph.toLocaleString()} of ${D.pts.length.toLocaleString()}`;
  const st = START.q;  // the view from the URL, if any
  D.mode = st.get('view') === 'images' ? 'images' : 'points';
  D.frames = st.get('frames') !== '0';
  D.density = DENSITIES.includes(st.get('density')) ? st.get('density') : 'auto';
  syncViewControls();
  U.setPlane();
  V.available = null;  // until the catalogue says which columns there are
  $('#plot2-empty').hidden = false;
  $('#plot2-empty').textContent = 'Loading the catalogue…';
  applyLayout();
  D.sheets = D.meta.sheets.map((name) => Object.assign(new Image(), {onload: sheetDone, onerror: sheetDone,
    src: DATA + name}));
  D.decoded = D.sheets.map(() => false);  // each sheet decoded ahead of its first use (sheetDone)
  addPresets();
  D.bins = new Int16Array(D.pts.length).fill(-1);  // until a column is coloured
  D.order = Int32Array.from(D.pts, (_, i) => i);
  const c0 = st.get('c');
  PENDING.c = !!c0 && !CB.cols.has(c0);  // a catalogue column: applied once the catalogue is in
  colourBy(c0 && CB.cols.has(c0) ? c0 : CB.cols.has(CB.key) ? CB.key : CB.cols.keys().next().value);
  for (const P of PLOTS) P.resize();
  if (DEEP_ID != null) selectById(DEEP_ID);
  else if (st.get('sel')) PENDING.sel = !selectById(st.get('sel'), false);
  await initCatalog();
  await initSecondPlot(st);
  if (PENDING.sel) PENDING.sel = !selectById(st.get('sel'), false);  // a link to the second plot alone
  // the side bar's four histograms: their columns after the first paint (two come with the landing plot)
  HV.loading = new Promise((ok) => idle(() => loadHists().then(ok)));
  if (PENDING.c) {
    PENDING.c = false;
    if (CB.cols.has(c0)) await colourBy(c0); else writeHash();
  }
}

// A sprite sheet arrived: draw it; once all have, fetch the catalogue columns. Each sheet is decoded at once
// (img.decode()) and drawn once, 1 px, so that its first use does not fall on the first frame of the thumbnail
// mosaic: drawing the 2048 px sheets undecoded made that frame take about 160 ms. The sheets are drawn from the
// <img> elements themselves, never from createImageBitmap copies: in Chrome a GPU-backed ImageBitmap of a sheet
// could become invalid after the page had been reloaded and another explorer page opened and closed, and the
// next sprite drawn from it crashed the page's renderer (a null-pointer fault on its main thread; the page
// stopped answering for good). See README, "Sprites from the images, not ImageBitmaps".
function sheetDone() {
  const k = D.sheets.indexOf(this);
  if (k >= 0 && this.naturalWidth && this.decode) {
    this.decode().then(() => {
      D.decoded[k] = true;
      U.ctx.drawImage(this, 0, 0, 1, 1);  // and uploaded once; the redraw below paints over it before the frame is shown
      redraw();
    }, () => {});
  }
  redraw();
  if (D.sheets.every((im) => im.complete)) idle(prefetch);
}
const idle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, {timeout: 2000}) : setTimeout(fn, 200));

function blit(ctx, idx, x, y, size) {  // draw sprite idx from its sheet; false if not loaded yet
  const m = D.meta, k = Math.floor(idx / m.per_sheet), img = D.sheets[k], c = idx % m.per_sheet;
  if (!img || !img.complete || !img.naturalWidth) return false;
  ctx.drawImage(img, (c % m.per_row) * m.tile, Math.floor(c / m.per_row) * m.tile, m.tile, m.tile, x, y, size, size);
  return true;
}

// ---------- the second plot: its landing axes, the axis pickers and the presets ----------
// Lands on stellar mass (y) against photo-z (x); without either, on size against Sérsic index; without
// those, the second plot is hidden. Axes in the URL win over the landing ones.
function landingAxes() {
  for (const id of ['mass-z', 'size-n']) {
    const pair = presetPair(PLOT_PRESETS.find((p) => p.id === id));
    if (pair) return {y: pair[0], x: pair[1], preset: id};
  }
  return null;
}
const isLanding = (a) => !!LANDING && V.ax[a].key === LANDING[a] && V.ax[a].log === axisDefaults(a, LANDING[a]).log
  && V.ax[a].flip === axisDefaults(a, LANDING[a]).flip;

async function initSecondPlot(st) {
  LANDING = landingAxes();
  const want = ['x', 'y'].filter((a) => st.get(a)).map((a) => ({a, key: st.get(a), log: st.get(`${a}log`) ?? undefined,
    flip: st.get(`${a}flip`) ?? undefined}));
  const usable = want.filter((w) => axisCol(w.key));
  if (!LANDING && usable.length < 2) {  // nothing to show: the map alone, without the layout switch
    V.available = false;
    PENDING.axes = false;
    applyLayout();
    writeHash();
    return;
  }
  V.available = true;
  const base = LANDING ? [{a: 'x', key: LANDING.x}, {a: 'y', key: LANDING.y}] : [];
  await setAxes([...base, ...want]);
  PENDING.axes = false;
  $('#plot2-empty').hidden = true;
  renderPresets();
  applyLayout();
  if (D.sel >= 0) { V.centreOn(D.sel); if (DEEP_ID == null) V.fitView(); }
  writeHash();
}

// Set one or both of the second plot's axes ({a: 'x' or 'y', key, log, flip: '1', '0', a boolean or
// undefined for the column's own}), loading their catalogue groups first. A column that is not there, or
// fails to load, leaves its axis as it was.
async function setAxes(list) {
  const ok = [];
  for (const {a, key, log, flip} of list) {
    const c = axisCol(key);
    if (!c) { V.axisNote = 'A column of this link is not in this export; its axis keeps its column.'; continue; }
    if (!axisValues(key)) {
      $(`#ax-${a} .ax-label`).textContent = 'Loading…';
      try { await loadFile(c.file); } catch (e) {
        console.warn(`${c.file} could not be loaded (${e.message}).`);
        V.axisNote = `Could not load “${c.label}”. Pick it again to retry.`;
        continue;
      }
    }
    ok.push({a, key, log, flip});
  }
  const yes = (v) => v === true || v === '1';
  for (const {a, key, log, flip} of ok) {
    const d = axisDefaults(a, key);
    V.ax[a] = {key, log: canLogAxis(key) && (log == null ? d.log : yes(log)), flip: flip == null ? d.flip : yes(flip)};
  }
  if (ok.length) V.axisNote = '';
  V.setPlane();
  syncAxisControls();
  writeHash();
  renderGroupBar();
}
const setAxis = (a, key) => setAxes([{a, key}]);

function applyPreset(id) {
  const p = PLOT_PRESETS.find((q) => q.id === id), pair = p && presetPair(p);
  if (!pair) return Promise.resolve();
  return setAxes([{a: 'y', key: pair[0]}, {a: 'x', key: pair[1], flip: p.xflip ? '1' : undefined}]);
}

// The preset buttons, each with a small preview of its plot drawn from this export's own values
function renderPresets() {
  const box = $('#presets');
  box.replaceChildren(...PLOT_PRESETS.filter(presetPair).map((p) => {
    const cv = h('canvas', {width: 42, height: 22, 'aria-hidden': 'true'});
    const b = h('button', {type: 'button', class: 'preset', 'data-preset': p.id, 'aria-pressed': 'false',
      title: `${p.label}`, onclick: () => applyPreset(p.id)}, cv, h('span', {}, p.short));
    const [y, x] = presetPair(p), files = [y, x].map((k) => axisCol(k).file).filter(Boolean);
    Promise.all(files.map(loadFile)).then(() => presetPreview(cv, p, y, x), () => {});
    return b;
  }));
  syncAxisControls();
}
function presetPreview(cv, p, yk, xk) {
  const dpr = window.devicePixelRatio || 1, w = 42, hh = 22, c = cv.getContext('2d');
  [cv.width, cv.height] = [w * dpr, hh * dpr];
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  const tr = (a, k, flip) => {
    const v = axisValues(k), log = axisDefaults(a, k).log, s = flip ? -1 : 1;
    return Float64Array.from(v, (x) => s * (log ? (x > 0 ? Math.log10(x) : NaN) : x));
  };
  const X = tr('x', xk, !!p.xflip), Y = tr('y', yk, axisDefaults('y', yk).flip);
  const ext = (A) => { const s = A.filter((x) => x === x).sort(); return [quantile(s, 0.01), quantile(s, 0.99)]; };
  const [x0, x1] = ext(X), [y0, y1] = ext(Y), step = Math.max(1, Math.floor(X.length / 1500));
  c.fillStyle = T.inkLight;
  c.globalAlpha = 0.55;
  for (let i = 0; i < X.length; i += step) {
    if (!(X[i] === X[i] && Y[i] === Y[i])) continue;
    const px = 3 + (w - 6) * (X[i] - x0) / (x1 - x0 || 1), py = hh - 3 - (hh - 6) * (Y[i] - y0) / (y1 - y0 || 1);
    if (px >= 1 && px <= w - 1 && py >= 1 && py <= hh - 1) c.fillRect(px - 0.6, py - 0.6, 1.2, 1.2);
  }
}

function syncAxisControls() {  // the axis buttons, their log and flip toggles, the presets and the note on objects left out
  const Q = V && V.plane;
  if (!Q) return;
  for (const a of ['x', 'y']) {
    const A = Q.axes[a], c = A.c, box = $(`#ax-${a}`), logBtn = $(`#ax-${a}-log`), flipBtn = $(`#ax-${a}-flip`);
    $('.ax-label', box).textContent = c.label;
    $('.ax-unit', box).textContent = A.phys && c.unit ? c.unit : '';
    $('.ax-btn', box).title = `${a} axis: ${c.label}${c.unit ? ` (${c.unit})` : ''}. Click to choose another column.`;
    logBtn.hidden = !canLogAxis(A.key);
    logBtn.setAttribute('aria-pressed', String(A.log));
    flipBtn.setAttribute('aria-pressed', String(A.flip));
  }
  for (const b of document.querySelectorAll('#presets .preset')) {
    const p = PLOT_PRESETS.find((q) => q.id === b.dataset.preset), pair = presetPair(p);
    // pressed when the plot is the preset's: its two columns and their directions (Gini – M20 reverses M20)
    b.setAttribute('aria-pressed', String(!!pair && V.ax.y.key === pair[0] && V.ax.x.key === pair[1]
      && V.ax.x.flip === (p.xflip ? true : axisDefaults('x', pair[1]).flip) && V.ax.y.flip === axisDefaults('y', pair[0]).flip));
  }
  const out = Q.n - Q.nIn, nonpos = Q.axes.x.nNonpos + Q.axes.y.nNonpos;
  const note = $('#plane-note');
  note.textContent = V.axisNote || (out ? `${out.toLocaleString()} left out: no value${nonpos ? ' or ≤ 0 on log' : ''}` : '');
  note.hidden = !note.textContent;
  plotStatus(V);
}

// each plot's status: how many objects it shows, the zoom and what is drawn (written only when it changes)
function plotStatus(P) {
  if (!P.view || !P.plane) return;
  const Q = P.plane, n = Q.n.toLocaleString(), shown = Q.nIn < Q.n ? `${Q.nIn.toLocaleString()} of ${n}` : n;
  const what = P.gridOn() ? ` · ${CELL} px tiles` : P.mosaic() ? ' · thumbnails' : '';
  const zoom = ` · zoom ×${(P.view.s / P.fitS).toFixed(1)}${what}`;
  const el = P === U ? $('#umap-status') : $('#plot2-status');
  const text = P === U ? `${shown} objects · ${D.nMorph.toLocaleString()} with fits${zoom}` : `${shown} objects${zoom}`;
  if (el.textContent !== text) el.textContent = text;
}

// ---------- the view: Points or Images, the layout, the drag tool ----------
function setMode(mode) {
  D.mode = mode === 'images' ? 'images' : 'points';
  for (const P of PLOTS) P.cells = null;
  syncViewControls();
  writeHash();
  redraw();
}
function syncViewControls() {
  for (const b of document.querySelectorAll('#view-mode button')) b.setAttribute('aria-pressed', String(b.dataset.mode === D.mode));
  $('#frames-opt').hidden = D.mode !== 'images';
  for (const w of document.querySelectorAll('.plot-wrap')) w.classList.toggle('dark', D.mode === 'images');
  $('#img-frames').checked = D.frames;
  for (const b of document.querySelectorAll('#density button')) b.setAttribute('aria-pressed', String(b.dataset.density === D.density));
  const sel = D.tool === 'pan' ? 'shift-drag to select' : `drag to select (${D.tool})`;
  $('#wrap-map .hint').textContent = D.mode === 'images'
    ? `${D.tool === 'pan' ? 'Drag to pan' : 'Drag to select'} · scroll to zoom · zoom in for more objects · click to pin`
    : `${D.tool === 'pan' ? 'Drag to pan · ' : ''}scroll to zoom · ${sel} · click to pin`;
  for (const b of document.querySelectorAll('#drag-tool button')) b.setAttribute('aria-pressed', String(b.dataset.tool === D.tool));
  for (const P of PLOTS) P.canvas.style.cursor = D.tool === 'pan' ? '' : 'crosshair';
}
function setTool(tool) {
  D.tool = ['box', 'lasso'].includes(tool) ? tool : 'pan';
  syncViewControls();
}

// The layout: the two plots always side by side (stacked, both shown, on a window under 700 px). The
// divider gives one more room; the corner button of a plot expands it to the whole width, and "Show both
// plots" brings the other back. An export without columns for the second plot shows the map alone.
function layoutNow() {
  if (V && V.available === false) return 'map';
  return STACK.matches ? 'both' : D.layout;
}
function setLayout(layout) {
  D.layout = ['map', 'plot'].includes(layout) ? layout : 'both';
  applyLayout();
}
function applyLayout() {
  if (!U) return;
  const L = layoutNow(), one = V.available === false;
  $('#plots').dataset.layout = L;
  $('#plots').classList.toggle('single', one);
  U.show(L !== 'plot');
  V.show(L !== 'map');
  for (const b of document.querySelectorAll('.max-btn')) b.hidden = one || L !== 'both';
  for (const b of document.querySelectorAll('.both-btn')) b.hidden = one || L === 'both';
  for (const e of U.help.querySelectorAll('.help-two')) e.hidden = one;  // the help speaks of one plot or two
  for (const e of U.help.querySelectorAll('.help-one')) e.hidden = !one;
  for (const P of PLOTS) if (P.shown) P.resize();
  if (D.hoverFrom && !D.hoverFrom.shown) setHover(-1, null);
}
// the Help chip's box: the guidance and "About this map"; closes with its x, Esc or a click elsewhere
function setHelp(on, focus = false) {
  const pop = $('#help-pop'), btn = $('#help-btn');
  if (pop.hidden === !on) return;
  pop.hidden = !on;
  btn.setAttribute('aria-expanded', String(on));
  if (!on && focus) btn.focus();
}
// the divider between the two plots: drag it, or use the arrow keys; a double click shares the width evenly
function initSplit() {
  const el = $('#split'), plots = $('#plots');
  let f = 1, drag = false;
  const set = (v) => {
    f = Math.min(1.5, Math.max(0.5, v));
    plots.style.setProperty('--split', f.toFixed(3));
    el.setAttribute('aria-valuenow', String(Math.round(f * 50)));
  };
  el.addEventListener('pointerdown', (e) => { drag = true; el.setPointerCapture(e.pointerId); el.classList.add('on'); });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const r = plots.getBoundingClientRect();
    set(2 * (e.clientX - r.left) / r.width);
  });
  el.addEventListener('pointerup', () => { drag = false; el.classList.remove('on'); });
  el.addEventListener('dblclick', () => set(1));
  el.addEventListener('keydown', (e) => {
    const d = {ArrowLeft: -0.05, ArrowRight: 0.05}[e.key];
    if (d) { e.preventDefault(); set(f + d); }
  });
  set(1);
}

function bindControls() {
  const shownPlots = () => PLOTS.filter((P) => P.shown && P.plane);
  $('#zoom-in').addEventListener('click', () => shownPlots().forEach((P) => P.zoomAt(P.W / 2, P.H / 2, 1.6)));
  $('#zoom-out').addEventListener('click', () => shownPlots().forEach((P) => P.zoomAt(P.W / 2, P.H / 2, 1 / 1.6)));
  $('#zoom-reset').addEventListener('click', () => shownPlots().forEach((P) => P.fitView()));
  for (const b of document.querySelectorAll('#view-mode button')) b.addEventListener('click', () => setMode(b.dataset.mode));
  for (const b of document.querySelectorAll('.max-btn')) b.addEventListener('click', () => setLayout(b.dataset.max));
  for (const b of document.querySelectorAll('.both-btn')) b.addEventListener('click', () => setLayout('both'));
  $('#help-btn').addEventListener('click', () => setHelp($('#help-pop').hidden));
  $('#help-close').addEventListener('click', () => setHelp(false, true));
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#help-wrap')) setHelp(false); });
  for (const b of document.querySelectorAll('#drag-tool button')) b.addEventListener('click', () => setTool(b.dataset.tool));
  $('#img-frames').addEventListener('change', (e) => { D.frames = e.target.checked; writeHash(); redraw(); });
  for (const b of document.querySelectorAll('#density button')) {  // Density: Off, Auto, Contours (plot.js, DENS)
    b.addEventListener('click', () => { D.density = b.dataset.density; syncViewControls(); writeHash(); redraw(); });
  }
  for (const a of ['x', 'y']) {
    $(`#ax-${a}-log`).addEventListener('click', () => {
      V.ax[a] = {...V.ax[a], log: !V.ax[a].log};
      V.setPlane();
      syncAxisControls();
      writeHash();
    });
    $(`#ax-${a}-flip`).addEventListener('click', () => {
      V.ax[a] = {...V.ax[a], flip: !V.ax[a].flip};
      V.setPlane();
      syncAxisControls();
      writeHash();
    });
  }
  $('#ax-swap').addEventListener('click', () => {
    const {x, y} = V.ax;
    setAxes([{a: 'x', key: y.key, log: y.log}, {a: 'y', key: x.key, log: x.log}]);
  });
  $('#group-thumbs').addEventListener('click', () => {  // the selection's thumbnails, in the side bar
    const d = $('#hv-thumbs');
    d.open = true;
    d.scrollIntoView({block: 'nearest'});
  });
  $('#group-clear').addEventListener('click', () => setGroup(null));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.target.closest('input, dialog, .picker, .more') || $('#view-umap').hidden) return;
    if (!$('#help-pop').hidden) setHelp(false, true);
    else if (D.sel >= 0) select(-1); else if (D.group) setGroup(null);
  });
}

// ---------- pointer: pan, zoom, hover, click, and box or lasso selections ----------
function bindPlot(P) {
  const cv = P.canvas;
  let drag = null;
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    P.zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015));
  }, {passive: false});
  cv.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const brush = D.tool !== 'pan' ? D.tool : e.shiftKey ? 'lasso' : null;
    drag = {x: e.clientX, y: e.clientY, moved: false, brush, pts: [[e.offsetX, e.offsetY]]};
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', (e) => {
    if (!drag || !P.view) return hoverAt(P, e.offsetX, e.offsetY);
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) <= 4) return;  // still a click
    if (!drag.moved) setHover(-1, null);
    drag.moved = true;
    if (drag.brush) {
      const pt = [e.offsetX, e.offsetY];
      if (drag.brush === 'box') drag.pts[1] = pt; else drag.pts.push(pt);
      P.brush = {kind: drag.brush, pts: drag.pts};
      P.redrawOverlay();
      return;
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    P.pan(dx, dy);
  });
  cv.addEventListener('pointerup', (e) => {
    if (drag && !drag.moved) select(P.pick(e.offsetX, e.offsetY));
    else if (drag && P.brush) {
      const b = P.brush;
      P.brush = null;
      P.redrawOverlay();
      if (b.pts.length >= 2) setGroup(P.brushMembers(b), P, b.kind);
    }
    drag = null;
  });
  cv.addEventListener('pointerleave', () => { if (!drag) setHover(-1, null); });
}

function hoverAt(P, mx, my) {
  const i = P.pick(mx, my);
  setHover(i, i >= 0 ? P : null);
}
// the hovered object: a ring where it is hovered and, on the other plot, the same object drawn larger on top
// (plot.js popOut); its thumbnail and values in the side bar (renderPane), at most once a frame
function setHover(i, from) {
  if (D.hover === i && D.hoverFrom === from) return;
  [D.hover, D.hoverFrom] = [i, from];
  if (i >= 0) D.last = i;  // kept in the side bar when the pointer leaves, so that its links can be reached
  for (const P of PLOTS) P.redrawOverlay();
  paneSoon();
}

// ---------- the side bar (#hover-pane): one fixed place beside the plots ----------
// It shows the object under the pointer on either plot; with none, the pinned object (a click pins it); with
// neither, the selected group if there is one, else the last object hovered, kept so that its links can be
// reached. Its parts are made once (index.html) and only their text, one canvas and four markers change, so
// filling it never moves anything, and a hover reads no layout: sizes are kept by ResizeObservers, outside the
// hover path. Four histograms (stellar mass, redshift, size, Sérsic n) are binned and drawn once, when their
// column arrives (again for a group or a new width); a hover only moves their markers and writes their numbers.
// "More" (the pinned object's images, fit and parameters) and the group's thumbnails open in place, in the bar.
const HV = {raf: 0, key: '', px: 0, hw: 0, hh: 0, gen: 0, more: -1, loadMs: null, readyAt: null, loading: null, empty: ''};
const HISTS = [
  {id: 'mass', label: 'Stellar mass', keys: ['phz_pp_median_stellarmass']},
  {id: 'z', label: 'Redshift (photo-z)', keys: ['phz_median']},
  // the "Size" presets' column: Euclid Q1's VIS Sérsic radius in arcsec, on a log axis (ours if it is missing)
  {id: 'size', label: 'Size (Q1 Sérsic R)', keys: ['sersic_sersic_vis_radius', 'ours_sersic_r_eff_arcsec'], log: true},
  {id: 'n', label: 'Sérsic n (Q1)', keys: ['p:mer_n', 'sersic_sersic_vis_index', 'p:sersic_n', 'ours_sersic_n']},
].map((H) => ({...H, key: null, c: null, ready: false, lo: 0, hi: 1, all: null, el: null}));
const NBIN = 36;
const paneSoon = () => { if (!HV.raf) HV.raf = requestAnimationFrame(() => { HV.raf = 0; renderPane(); }); };
const setText = (el, s) => { if (el.textContent !== s) el.textContent = s; };
function initPane() {
  const cv = $('#hv-canvas'), box = $('.hv-img'), pane = $('#hover-pane');
  HV.empty = $('.hv-empty', pane).textContent;
  $('#hv-sky').prepend(icon('sky'));
  $('#hv-observe').prepend(icon('scope'));
  for (const H of HISTS) {
    const el = pane.querySelector(`.hh[data-h="${H.id}"]`);
    H.el = {root: el, canvas: $('canvas', el), mark: $('.hh-mark', el), val: $('.hh-val', el), label: $('.hh-label', el)};
    H.el.label.textContent = H.label;
  }
  new ResizeObserver(([e]) => {  // the canvas's backing store: its CSS size times the pixel ratio
    const s = e.contentBoxSize && e.contentBoxSize[0], w = s ? s.inlineSize : box.clientWidth;
    const px = Math.max(1, Math.round(w * (window.devicePixelRatio || 1)));
    if (px === HV.px) return;
    HV.px = px;
    cv.width = cv.height = px;
    HV.key = '';
    paneSoon();
  }).observe(box);
  new ResizeObserver(([e]) => {  // the histograms' size: their bars are drawn again, the markers placed by it
    const r = e.contentRect;
    if (Math.round(r.width) === HV.hw && Math.round(r.height) === HV.hh) return;
    [HV.hw, HV.hh] = [Math.round(r.width), Math.round(r.height)];
    paintHists();
  }).observe($('.hh-plot', pane));
  $('#hv-unpin').addEventListener('click', () => select(-1));
  $('#hv-more').addEventListener('toggle', (e) => {
    if (e.target.open && D.sel >= 0) fillMore(D.sel);
    HV.key = '';
    paneSoon();
  });
  $('#hv-thumbs').addEventListener('toggle', (e) => { if (e.target.open) fillThumbs(); });
}

// The four histograms' columns: those already in umap_points.json at once, the others' files after the first
// paint (initUmap: idle), smallest first; each histogram is drawn as soon as its column is in.
function loadHists() {
  const t0 = performance.now(), files = new Set();
  for (const H of HISTS) {
    H.key = H.keys.find((k) => CB.cols.has(k)) || null;
    H.c = H.key ? CB.cols.get(H.key) : null;
    if (!H.c) {
      H.ready = false;
      continue;
    }
    if (column(H.key)) buildHist(H);
    else if (H.c.file) files.add(H.c.file);
  }
  paintHists();
  const size = (f) => ((CB.meta && CB.meta.groups.find((g) => g.file === f)) || {}).bytes || 0;
  return Promise.all([...files].sort((a, b) => size(a) - size(b)).map((f) => loadFile(f).then(() => {
    for (const H of HISTS) if (H.c && H.c.file === f) buildHist(H);
    paintHists();
  }, (e) => console.warn(`${f} could not be loaded for the side bar (${e.message}).`))))
    .then(() => { [HV.loadMs, HV.readyAt] = [Math.round(performance.now() - t0), Math.round(performance.now())]; });
}
const histX = (H, i) => {  // object i's value on histogram H's axis (log10 for a log axis), NaN without one
  const x = column(H.key)[i];
  return H.log ? (x > 0 ? Math.log10(x) : NaN) : x;
};
const histBin = (H, x) => Math.min(NBIN - 1, Math.max(0, Math.floor((x - H.lo) / (H.hi - H.lo) * NBIN)));
function buildHist(H) {  // once per column: the 1st to 99th percentile range and the counts of all objects
  const s = sortedValues(H.key, !!H.log);
  if (s.length < 2) return;
  H.lo = quantile(s, 0.01);
  H.hi = quantile(s, 0.99);
  if (!(H.hi > H.lo)) H.hi = H.lo + 1;
  H.all = new Float64Array(NBIN);
  for (const x of s) H.all[histBin(H, x)]++;
  H.ready = true;
}
// the bars, drawn once (and again for a group, or a new size): all objects in grey; a group's own counts over
// them in the accent of the plot it was drawn on, scaled to their own peak so that their shape reads
function paintHists() {
  const dpr = window.devicePixelRatio || 1, w = HV.hw, hh = HV.hh, G = D.group;
  for (const H of HISTS) {
    if (!H.el) continue;
    const cv = H.el.canvas, W = Math.max(1, Math.round(w * dpr)), Hh = Math.max(1, Math.round(hh * dpr));
    if (cv.width !== W || cv.height !== Hh) [cv.width, cv.height] = [W, Hh];
    const cx = cv.getContext('2d');
    cx.setTransform(1, 0, 0, 1, 0, 0);
    cx.clearRect(0, 0, W, Hh);
    H.el.root.dataset.ready = H.ready ? '1' : '';
    H.el.root.title = H.c ? `${H.c.label}${H.c.unit ? ` (${H.c.unit})` : ''}${H.log ? ', log scale' : ''}: all objects, `
      + `1st to 99th percentile${G ? '; the selection in colour, scaled to its own peak' : ''}` : '';
    if (!H.ready || !w) continue;
    cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const bw = w / NBIN, span = hh - 3, mA = Math.max(...H.all);
    cx.fillStyle = T.hist;
    cx.globalAlpha = G ? 0.55 : 1;
    H.all.forEach((n, k) => n && cx.fillRect(k * bw + 0.5, hh - 1 - span * n / mA, Math.max(1, bw - 1), span * n / mA));
    cx.globalAlpha = 1;
    if (G) {
      const sel = new Float64Array(NBIN), v = column(H.key);
      for (const i of G.list) {
        const x = H.log ? (v[i] > 0 ? Math.log10(v[i]) : NaN) : v[i];
        if (x === x) sel[histBin(H, x)]++;
      }
      const mS = Math.max(1, ...sel);
      cx.fillStyle = (PALETTES[G.from] || {}).accent || T.accent;
      cx.globalAlpha = 0.9;
      sel.forEach((n, k) => n && cx.fillRect(k * bw + 1, hh - 1 - span * n / mS, Math.max(1, bw - 2), span * n / mS));
      cx.globalAlpha = 1;
    }
  }
  HV.gen++;
  HV.key = '';
  paneSoon();
}
// a histogram's marker and number: an object's value, or a group's median
function markHist(H, x, text) {
  const m = H.el.mark, on = H.ready && x === x;
  if (on) m.style.transform = `translateX(${Math.min(HV.hw - 1, Math.max(1, (x - H.lo) / (H.hi - H.lo) * HV.hw)).toFixed(1)}px)`;
  if (m.style.visibility !== (on ? 'visible' : 'hidden')) m.style.visibility = on ? 'visible' : 'hidden';
  setText(H.el.val, text);
  H.el.val.classList.toggle('none', !on && text !== '');
}

// ---------- the SED, under the histograms ----------
// The object's total flux in every band of the export's photometry (umap_points.json `sed`, `sed_err`, in the
// band order of meta.json `sed.bands`, µJy) against wavelength, both on log axes. Drawn per hover, as the
// histograms' markers are, on one small canvas (at most eight marks, a few labels): its size is kept by a
// ResizeObserver and nothing reads the layout. Ground bands are open squares, Euclid bands filled dots, in the
// side bar's off-white mark; each mark has a bar for its filter's width and an error bar where there is an
// error. A band at S/N < 1, or with a flux <= 0, is a downward tick at its 1σ level (left out without an
// error); a missing band is left out. The faint line is the median galaxy's SED (meta.json `sed.median_shape`,
// relative to VIS) scaled to the object's detected bands, so redder or bluer than typical shows at a glance.
// The flux axis spans at least SED_DEX decades about the object's points: the slope reads the same for every
// object, whatever its brightness.
const SED = {ready: false, bands: null, shape: null, lo: Math.log10(0.4), hi: Math.log10(2.05), w: 0, h: 0, last: null};
const SED_DEX = 1.5, SED_L = 20, SED_R = 4;  // decades shown at least; the canvas's margins (CSS px), as style.css
function initSed() {
  const box = $('#hv-sed'), s = META.sed;
  if (SED.ready || !box || !s || !Array.isArray(s.bands) || !D.pts.length) return;
  if (!D.pts.some((p) => p.sed)) return;  // an export without the photometry: no panel
  SED.bands = s.bands.map((b) => ({...b, x: (Math.log10(b.lambda_um) - SED.lo) / (SED.hi - SED.lo),
    x0: (Math.log10(Math.max(0.01, b.lambda_um - b.width_um / 2)) - SED.lo) / (SED.hi - SED.lo),
    x1: (Math.log10(b.lambda_um + b.width_um / 2) - SED.lo) / (SED.hi - SED.lo)}));
  SED.shape = Array.isArray(s.median_shape) && s.median_shape.length === s.bands.length ? s.median_shape : null;
  $('.hs-bands', box).replaceChildren(...SED.bands.map((b) => h('span', {class: b.ground ? 'gr' : 'eu',
    style: `left:${(100 * b.x).toFixed(2)}%`}, b.key)));
  const note = s.note || '';
  box.title = `Total flux in each band against wavelength (log axes). ${note} Open squares: ground (DECam); filled `
    + 'dots: Euclid. A downward tick: S/N < 1 or flux ≤ 0, drawn at 1σ. Faint line: the median galaxy\'s SED, '
    + 'scaled to this object.';
  setText($('#help-sed-note'), note);
  $('#help-sed').hidden = false;
  box.hidden = false;
  new ResizeObserver(([e]) => {
    const r = e.contentRect;
    if (Math.round(r.width) === SED.w && Math.round(r.height) === SED.h) return;
    [SED.w, SED.h] = [Math.round(r.width), Math.round(r.height)];
    HV.key = '';
    paneSoon();
  }).observe($('.hs-plot', box));
  SED.ready = true;
  HV.key = '';
  paneSoon();
}
// draw object i's SED (i < 0: clear it); returns what was drawn, for the checks
function drawSed(i) {
  if (!SED.ready) return null;
  const cv = $('#hv-sed canvas'), dpr = window.devicePixelRatio || 1, w = SED.w + SED_L + SED_R, hh = SED.h;
  const W = Math.max(1, Math.round(w * dpr)), Hh = Math.max(1, Math.round(hh * dpr));
  if (cv.width !== W || cv.height !== Hh) [cv.width, cv.height] = [W, Hh];
  const cx = cv.getContext('2d');
  cx.setTransform(1, 0, 0, 1, 0, 0);
  cx.clearRect(0, 0, W, Hh);
  const p = i >= 0 ? D.pts[i] : null, val = $('#hv-sed .hs-val');
  const out = {i, n: 0, limits: 0, keys: [], line: false};
  SED.last = out;
  if (!p || !p.sed || !SED.w) {
    setText(val, p ? 'no photometry' : '');
    return out;
  }
  const f = p.sed, e = p.sed_err || [], B = SED.bands, marks = [];
  for (let k = 0; k < B.length; k++) {
    const fk = f[k], ek = e[k];
    if (fk == null) continue;
    const lim = fk <= 0 || (ek > 0 && fk / ek < 1);
    if (lim && !(ek > 0)) continue;  // no flux and no error to bound it
    marks.push({k, f: fk, e: ek > 0 ? ek : 0, lim, y: Math.log10(lim ? ek : fk)});
  }
  // the median galaxy's SED, scaled to the detected bands (the mean of their log ratios)
  let scale = NaN;
  const det = marks.filter((m) => !m.lim && SED.shape && SED.shape[m.k] > 0);
  if (SED.shape && det.length >= 2) scale = det.reduce((s, m) => s + m.y - Math.log10(SED.shape[m.k]), 0) / det.length;
  // the flux window: every mark (and its error bar's top) and the line, at least SED_DEX decades
  const ys = marks.map((m) => m.y).concat(marks.filter((m) => !m.lim && m.e).map((m) => Math.log10(m.f + m.e)));
  if (scale === scale) SED.shape.forEach((s) => s > 0 && ys.push(Math.log10(s) + scale));
  if (!ys.length) {
    setText(val, 'no usable flux');
    return out;
  }
  let lo = Math.min(...ys), hi = Math.max(...ys);
  const span = Math.max(SED_DEX, hi - lo + 0.3), mid = (lo + hi) / 2;
  [lo, hi] = [mid - span / 2, mid + span / 2];
  cx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pw = SED.w, top = 3, ph = hh - 4;
  const X = (fr) => SED_L + fr * pw, Y = (ly) => top + (hi - ly) / (hi - lo) * ph;
  // flux labels at whole decades, in the margin
  cx.font = `10px ${T.font}`;
  cx.fillStyle = T.inkDark;
  cx.textAlign = 'right';
  cx.textBaseline = 'middle';
  for (let d = Math.ceil(lo + 0.08); d <= hi - 0.08; d++) {
    const t = d >= 3 ? `${10 ** (d - 3)}k` : d >= 0 ? `${10 ** d}` : `${(10 ** d).toFixed(-d)}`.replace(/^0/, '');
    cx.fillText(t, SED_L - 4, Y(d));
  }
  if (scale === scale) {
    cx.strokeStyle = T.inkDark;
    cx.globalAlpha = 0.35;
    cx.lineWidth = 1;
    cx.beginPath();
    let first = true;
    B.forEach((b, k) => {
      if (!(SED.shape[k] > 0)) return;
      const x = X(b.x), y = Y(Math.log10(SED.shape[k]) + scale);
      if (first) cx.moveTo(x, y); else cx.lineTo(x, y);
      first = false;
    });
    cx.stroke();
    cx.globalAlpha = 1;
    out.line = true;
  }
  cx.strokeStyle = cx.fillStyle = T.ringDark;
  for (const m of marks) {
    const b = B[m.k], x = X(b.x), y = Y(m.y);
    cx.lineWidth = 1;
    cx.globalAlpha = 0.5;  // the filter's width
    cx.beginPath();
    cx.moveTo(X(b.x0), y);
    cx.lineTo(X(b.x1), y);
    cx.stroke();
    cx.globalAlpha = 0.8;
    if (m.lim) {  // a downward tick from the 1σ level
      cx.beginPath();
      cx.moveTo(x, y);
      cx.lineTo(x, y + 8);
      cx.moveTo(x - 2.5, y + 5.5);
      cx.lineTo(x, y + 8.5);
      cx.lineTo(x + 2.5, y + 5.5);
      cx.stroke();
      out.limits++;
    } else {
      if (m.e) {  // the error bar, to the bottom of the window where it reaches zero flux
        const y0 = m.f - m.e > 0 ? Y(Math.log10(m.f - m.e)) : top + ph, y1 = Y(Math.log10(m.f + m.e));
        cx.beginPath();
        cx.moveTo(x, Math.min(top + ph, y0));
        cx.lineTo(x, y1);
        cx.stroke();
      }
      cx.globalAlpha = 1;
      if (b.ground) {
        cx.lineWidth = 1.2;
        cx.strokeRect(x - 2.4, y - 2.4, 4.8, 4.8);
      } else {
        cx.beginPath();
        cx.arc(x, y, 2.6, 0, 2 * Math.PI);
        cx.fill();
      }
    }
    cx.globalAlpha = 1;
    out.n++;
    out.keys.push(b.key);
  }
  setText(val, `${out.n} of ${B.length} bands${out.limits ? ` · ${out.limits} upper limit${out.limits > 1 ? 's' : ''}` : ''}`);
  return out;
}

// What the bar shows: [object or -1, why]
function paneSubject() {
  const lock = D.sel >= 0 && $('#hv-more').open;  // reading the pinned object's More: a hover does not replace it
  if (D.hover >= 0 && !lock) return [D.hover, D.hover === D.sel ? 'pinned' : D.hoverFrom ? D.hoverFrom.name : 'card'];
  if (D.sel >= 0) return [D.sel, 'pinned'];
  if (D.group) return [-1, 'group'];
  if (D.last >= 0) return [D.last, 'last'];
  return [-1, 'empty'];
}
const SRC = {map: 'On the UMAP', plot: 'On the plot', card: 'In the selection', pinned: 'Pinned', last: 'Last hovered',
  group: 'Selection'};
function renderPane() {
  const pane = $('#hover-pane');
  if (!pane || !D.pts.length) return;
  const [i, from] = paneSubject(), state = i < 0 ? from : from === 'pinned' || from === 'last' ? from : 'hover';
  const c = CB.cols.get(CB.drawn), P = from === 'map' ? U : from === 'plot' ? V : null;
  const tiles = !!P && P.gridOn(), axes = V && V.ready && V.available ? ['y', 'x'].map((a) => `${V.ax[a].key}:${V.ax[a].log}`).join() : '';
  const key = `${i}|${from}|${CB.drawn}|${D.bins.length}|${axes}|${tiles ? P.cells && P.cells.gen : ''}|${HV.px}|`
    + `${D.decoded.filter(Boolean).length}|${HV.gen}|${D.group ? D.group.gen : 0}|${$('#hv-more').open}`;
  if (key === HV.key) return;
  HV.key = key;
  pane.dataset.state = state;
  pane.dataset.src = P ? from : '';
  $('#hv-more').hidden = state !== 'pinned';
  const cv = $('#hv-canvas'), cx = cv.getContext('2d');
  cx.fillStyle = T.plotDark;
  cx.fillRect(0, 0, cv.width, cv.height);
  setText($('.hv-src', pane), SRC[from] || '');
  const row = (k, s) => setText($(`[data-row="${k}"]`, pane), s);
  let xyRows = 0;
  for (const a of ['y', 'x']) {
    const A = axes && V.plane && V.plane.axes[a];
    setText($(`[data-label="${a}"]`, pane), A ? A.c.label : a);
    $(`[data-row="${a}"]`, pane).title = A ? `${a}: ${A.c.label}` : '';
    // an axis that one of the histograms above already shows needs no row of its own: the room goes to the SED
    const dup = !!A && HISTS.some((H) => H.ready && H.key === A.key), box = $(`[data-row="${a}"]`, pane).closest('.hv-rows > div');
    if (box && box.hidden !== dup) box.hidden = dup;
    xyRows += dup ? 0 : 1;
  }
  if (pane.dataset.xy !== String(xyRows)) { pane.dataset.xy = String(xyRows); pane.style.setProperty('--xy-rows', xyRows); }
  if (i < 0) {
    paneLinks(null);
    drawSed(-1);
    for (const k of pane.querySelectorAll('.hv-keys .key')) k.style.background = 'transparent';
    if (state === 'group') return paneGroup(pane, c, axes, row);
    setText($('.hv-empty', pane), HV.empty);
    for (const s of ['.hv-id', '.hv-unit', '.hv-col', '.hv-note']) setText($(s, pane), '');
    setText($('.hv-num', pane), '—');
    for (const k of ['vis', 'vish', 'zoo', 'y', 'x']) row(k, '');
    for (const H of HISTS) markHist(H, NaN, '');
    return;
  }
  const p = D.pts[i];
  cx.imageSmoothingQuality = 'high';
  blit(cx, p.sprite_idx, 0, 0, cv.width);
  setText($('.hv-id', pane), p.id);
  paneLinks(p);
  for (const k of pane.querySelectorAll('.hv-keys .key')) {
    const Q = k.dataset.pal === 'map' ? U : V;
    k.style.background = Q && D.bins.length ? Q.colorOf(i) : 'transparent';
  }
  const [value, unit] = c ? valueText(c, column(CB.drawn)[i]) : ['—', ''];
  setText($('.hv-num', pane), value);
  setText($('.hv-unit', pane), unit || '');
  setText($('.hv-col', pane), c ? c.label : '');
  for (const H of HISTS) {
    if (!H.ready) {
      markHist(H, NaN, H.c ? '…' : 'not in this export');
      continue;
    }
    const x = histX(H, i);
    let t = x === x ? valueText(H.c, column(H.key)[i]).filter(Boolean).join(' ') : 'no value';
    if (H.id === 'n' && H.key === 'p:mer_n' && p.morph && Number.isFinite(p.sersic_n)) t += ` · ours ${fmt(p.sersic_n)}`;
    markHist(H, x, t);
  }
  drawSed(i);
  row('vis', `${fmt(p.mag_vis)} AB mag`);
  row('vish', `${fmt(p.color_vis_h)} mag`);
  row('zoo', `featured ${fmt(p.zoobot_featured)}`);
  for (const a of ['y', 'x']) {
    const A = axes && V.plane && V.plane.axes[a];
    row(a, !A ? '—' : !V.has(i) && !A.phys ? '—' : valueText(A.c, axisValues(A.key)[i]).filter(Boolean).join(' ') || 'no value');
  }
  const kind = p.morph ? 'Morphology sample' : p.resolved === false ? 'Point-like control' : 'Galaxy, no fits';
  let note = `${kind} · click to pin it${p.morph ? ' and see its fits' : ''}`;
  if (state === 'pinned') note = `${kind} · Esc or a click on empty space unpins`;
  else if (state === 'last') note = `${kind} · the last one hovered; click a point to pin one`;
  else if (from === 'card') note = `${kind} · click its thumbnail to pin it`;
  if (tiles) {  // how many objects the tile stands for
    const n = P.cells.cnt[P.cellOf(i)] || 1;
    note = n > 1 ? `This tile stands for ${n.toLocaleString()} objects; it shows the one nearest its centre` : 'The only object in this tile';
  } else if (axes && P === U && !V.has(i)) note = 'Not on the plot: no value on one of its axes';
  setText($('.hv-note', pane), note);
}
// the group, when nothing is hovered or pinned: its count, and its medians in the histograms and the rows
function paneGroup(pane, c, axes, row) {
  const G = D.group, f = groupFacts(), nf = (k) => k.toLocaleString(), N = D.pts.length;
  const pct = `${(100 * G.n / N).toFixed(G.n / N < 0.1 ? 1 : 0)}%`;
  setText($('.hv-empty', pane), `${nf(G.n)} selected: hover one, or open the thumbnails below`);
  setText($('.hv-id', pane), `${nf(G.n)} objects · ${pct}`);
  const med = groupMedian;
  const m = c && !c.cats ? med(CB.drawn) : NaN, [value, unit] = c && m === m ? valueText(c, m) : ['—', ''];
  setText($('.hv-num', pane), value);
  setText($('.hv-unit', pane), unit || '');
  setText($('.hv-col', pane), c && !c.cats ? `median ${c.label}` : '');
  for (const H of HISTS) {
    if (!H.ready) {
      markHist(H, NaN, H.c ? '…' : '');
      continue;
    }
    const m = groupMedian(H.key), x = H.log ? (m > 0 ? Math.log10(m) : NaN) : m;  // (the median commutes with log10)
    markHist(H, x, m === m ? `median ${valueText(H.c, m).filter(Boolean).join(' ')}` : 'no values');
  }
  const mt = (key, unit, pre = '') => { const v = med(key); return v === v ? `${pre}${fmt(v)}${unit}` : '—'; };
  row('vis', mt('p:mag_vis', ' AB mag'));
  row('vish', mt('p:color_vis_h', ' mag'));
  row('zoo', mt('p:zoobot_featured', '', 'featured '));
  for (const a of ['y', 'x']) {
    const A = axes && V.plane && V.plane.axes[a], v = A ? med(A.key) : NaN;
    row(a, v === v ? valueText(A.c, v).filter(Boolean).join(' ') : '—');
  }
  const where = G.from === 'map' ? 'on the UMAP' : 'on the plot';
  setText($('.hv-note', pane), `Medians of the selection, drawn with the ${G.kind || 'brush'} ${where}`
    + `${V.available && f.nOn < G.n ? `; ${nf(G.n - f.nOn)} are not on the plot` : ''}`);
}
// the links: the sky map centred on the object, and the planner on it; with no object, their start pages
function paneLinks(p) {
  const sky = $('#hv-sky'), obs = $('#hv-observe'), ok = !!p && p.ra != null && p.dec != null;
  const name = p ? `${p.resolved === false ? 'Point-like control' : 'Galaxy'} ${p.id}` : '';
  const sh = ok ? skyUrl({ra: p.ra, dec: p.dec, id: p.id}) : 'sky.html';
  const oh = ok ? observeUrl({ra: p.ra, dec: p.dec, name, id: p.id, z: p.z, zkind: p.zkind, mags: p.mags, src: 'hive-umap'})
    : 'observe.html';
  if (sky.getAttribute('href') !== sh) sky.setAttribute('href', sh);
  if (obs.getAttribute('href') !== oh) obs.setAttribute('href', oh);
  sky.title = ok ? `Show ${name} on the Euclid sky map` : 'The Euclid sky map';
  obs.title = ok ? `Plan follow-up observations of ${name} (opens the planner in a new tab)`
    : 'The follow-up planner (opens in a new tab)';
}

// "More", for the pinned object: its position, then its images, fit status and every parameter
// (objects/<id>.json), loaded when it is first opened, in place in the bar
async function fillMore(i) {
  if (HV.more === i) return;
  HV.more = i;
  const p = D.pts[i], body = $('#hv-more .hv-more-body'), kind = p.resolved === false ? 'Point-like control' : 'Galaxy';
  body.replaceChildren(h('p', {class: 'muted small'}, `${kind} · RA ${fmt(p.ra, 5)}°, Dec ${fmt(p.dec, 5)}°`));
  // what this export kept of the controls' images, when it kept less than the bar shows (meta.json notes)
  const controlNote = p.resolved === false && META.notes && META.notes.control
    ? h('p', {class: 'muted small degraded'}, META.notes.control) : null;
  if (!p.morph && !p.panel) {
    body.append(h('p', {class: 'muted'}, p.resolved === false
      ? 'A point-like control object, included to test that the UMAP separates unresolved sources from galaxies.'
        + ' It has no morphology fits.'
      : 'Not in the morphology sample, so there are no fits for this object.'));
    if (controlNote) body.append(controlNote);
    return;
  }
  const note = h('p', {class: 'muted'}, p.morph ? 'Loading fits…' : 'Loading images…');
  body.append(note);
  try {
    const obj = await getJSON(`objects/${encodeURIComponent(p.id)}.json`);
    const img = obj.image.src ? await loadImage(DATA + obj.image.src) : null;
    if (HV.more === i) note.replaceWith(...objectViews(obj, img));
  } catch (e) {
    if (HV.more === i) note.textContent = `Could not load the ${p.morph ? 'fits' : 'images'} for this object.`;
  }
}
// the group's thumbnails (up to 60, evenly spaced through it; more on request), in place in the bar; one pins its object
function fillThumbs(limit = 60) {
  const G = D.group, body = $('#hv-thumbs .hv-more-body');
  if (!G) return body.replaceChildren();
  const step = Math.max(1, G.n / limit), shown = [], nf = (k) => k.toLocaleString();
  for (let k = 0; k < G.n && shown.length < limit; k += step) shown.push(G.list[Math.floor(k)]);
  const grid = h('div', {class: 'g-grid'}, shown.map((i) => {
    const c = h('canvas', {width: 64, height: 64, 'aria-hidden': 'true'});
    blit(c.getContext('2d'), D.pts[i].sprite_idx, 0, 0, 64);
    return h('button', {type: 'button', class: 'g-thumb', title: `${D.pts[i].id}: pin it`,
      onclick: () => select(i), onmouseenter: () => setHover(i, null), onmouseleave: () => setHover(-1, null)}, c);
  }));
  body.replaceChildren(...[h('p', {class: 'muted small'}, shown.length < G.n
    ? `${nf(shown.length)} of ${nf(G.n)}, evenly spaced` : `All ${nf(G.n)}`), grid,
  shown.length < G.n && limit < G.n ? h('button', {type: 'button', class: 'ghost small',
    onclick: () => fillThumbs(limit * 3)}, `Show up to ${nf(Math.min(G.n, limit * 3))}`) : null].filter(Boolean));
}
function syncThumbs() {
  const d = $('#hv-thumbs'), G = D.group;
  d.hidden = !G;
  if (!G) d.open = false;
  $('.sum-n', d).textContent = G ? `(${G.n.toLocaleString()})` : '';
  if (d.open) fillThumbs(); else $('.hv-more-body', d).replaceChildren();
}

// ---------- selections: one pinned object, or a group drawn with the box or lasso ----------
// A deep link, index.html#id=<id> (the sky map's "Open in explorer"): centre both plots on the object and
// pin it. A lens id opens the candidate panel instead (initSparkly).
function selectById(id, centre = true) {
  const i = D.pts.findIndex((p) => p.id === id);
  if (i < 0 || !PLOTS.some((P) => P.view)) return false;  // no plot laid out yet: retried once they are
  if (centre) for (const P of PLOTS) if (P.view && P.has(i)) P.centreOn(i);
  select(i);
  return true;
}
// pin object i in the side bar (it stays marked on both plots), or unpin with -1
function select(i) {
  D.sel = i;
  PENDING.sel = false;
  for (const P of PLOTS) P.redrawOverlay();
  const more = $('#hv-more');
  if (i < 0) more.open = false; else if (more.open) fillMore(i);
  paneSoon();
  writeHash();
}

function setGroup(mask, from = null, kind = '') {
  if (!mask) D.group = null;
  else {
    const list = [];
    for (let i = 0; i < mask.length; i++) if (mask[i]) list.push(i);
    D.group = {mask, n: list.length, list, from: from ? from.name : '', kind, gen: ++D.groupGen};
  }
  redraw();
  renderGroupBar();
  syncThumbs();
  paintHists();
}

const median = (vals) => {
  const s = Float64Array.from(vals).filter((x) => x === x).sort();
  return s.length ? quantile(s, 0.5) : NaN;
};
const groupValues = (key) => { const v = axisValues(key); return v ? D.group.list.map((i) => v[i]) : []; };
// a column's median over the group, worked out once per group and column
const GMED = {gen: -1, m: new Map()};
function groupMedian(key) {
  const G = D.group;
  if (GMED.gen !== G.gen) [GMED.gen, GMED.m] = [G.gen, new Map()];
  if (!GMED.m.has(key)) GMED.m.set(key, median(groupValues(key)));
  return GMED.m.get(key);
}
function groupFacts() {  // count on the second plot, and the medians of its two quantities
  const G = D.group, out = {nOn: G.n, med: []};
  if (V && V.ready && V.available) {
    out.nOn = G.list.filter((i) => V.has(i)).length;
    for (const a of ['y', 'x']) {
      const A = V.plane.axes[a];
      out.med.push({a, c: A.c, key: A.key, log: A.log, m: groupMedian(A.key)});
    }
  }
  return out;
}
// the small summary in the legend row: the count, the medians of the plotted quantities, thumbnails and clear
function renderGroupBar() {
  const bar = $('#group-bar'), G = D.group;
  bar.hidden = !G;
  if (!G) return;
  const f = groupFacts(), nf = (k) => k.toLocaleString();
  const parts = [h('strong', {}, `${nf(G.n)} selected`)];
  if (V.available && f.nOn < G.n) parts.push(h('span', {class: 'muted'}, `${nf(f.nOn)} on the plot`));
  for (const m of f.med) {
    if (m.c && !isUmapKey(m.key)) parts.push(h('span', {class: 'muted', title: `Median ${m.c.label} of the selection`},
      `${m.c.label} `, h('b', {}, valueText(m.c, m.m)[0])));
  }
  $('#group-text').replaceChildren(...parts);
}

// after a new colour-by column: the URL (the side bar follows through renderPane)
function colourChanged() {
  writeHash();
  paneSoon();
}

const chip = (text, ok, title) => h('span', {class: `chip ${ok ? 'ok' : 'warn'}`, title},
  h('i', {'aria-hidden': 'true'}, ok ? '✓' : '!'), text);

// A panel image's parts that an export may lack (image.missing; scripts/export_viz.py PANEL_PARTS): said plainly
const PART_NAMES = {bands: 'the four-band strip (VIS, Y, J, H)', data: 'a VIS image of the fit’s field', model: 'the Sérsic model',
  resid: 'the residual'};
function missingNote(image, fitted) {
  // without fits (a control among the full products) only the band strip is expected: its VIS band is the image
  const miss = (image.missing || []).filter((k) => fitted || k === 'bands');
  if (!miss.length) return null;
  const names = miss.map((k) => PART_NAMES[k] || k);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  const why = image.kind === 'thumb' && META.notes && META.notes.thumb_panel ? ` ${META.notes.thumb_panel}` : '';
  return h('p', {class: 'muted small degraded'}, `Not available for this object: ${list}.${why}`);
}

function objectViews(obj, img) {
  const {pixscale_arcsec: px, resid_sigma: s, tiles} = obj.image, f = obj.fit, out = [];
  const tile = (t) => {
    const c = h('canvas', {width: t.w, height: t.h, role: 'img', 'aria-label': t.label});
    c.getContext('2d').drawImage(img, t.x, t.y, t.w, t.h, 0, 0, t.w, t.h);
    return h('figure', {}, c, h('figcaption', {}, t.label));
  };
  const section = (group, title, note, cls) => {
    const ts = img ? tiles.filter((t) => t.group === group) : [];
    if (!ts.length) return;
    out.push(h('h3', {}, title, h('span', {class: 'muted'}, `${(ts[0].w * px).toFixed(1)}″ · ${note}`)),
      h('div', {class: `tiles ${cls}`}, ts.map(tile)));
  };
  const hasModel = tiles.some((t) => t.key === 'model');
  section('bands', 'Bands', 'own stretch per band', 'four');
  if (hasModel) section('fit', 'VIS Sérsic fit', 'data and model share a stretch', 'three');
  else section('fit', 'VIS image', obj.image.kind === 'thumb' ? 'the fit’s field, 8-bit thumbnail' : 'the fit’s field', 'one');
  const missing = missingNote(obj.image, !!f);
  if (missing) out.push(missing);
  if (tiles.some((t) => t.key === 'resid')) {
    out.push(h('div', {class: 'resid-legend', title: 'Residual = data − model, in units of the background noise σ'},
      scaleLegend(RESID, [`−${s}σ`, '0', `+${s}σ`], ['model brighter', 'data brighter'])));
  }
  if (!f) {  // images without measurements (a point-like control among the full products)
    out.push(h('p', {class: 'muted'}, 'A point-like control object, included to test that the UMAP separates '
      + 'unresolved sources from galaxies. It has no morphology fits.'));
    return out;
  }
  // the non-parametric statistics and their flag: statmorph's in the first runs, ehive.nonparam's since
  const flagName = f.flag_by === 'nonparam' ? 'non-parametric flag' : 'statmorph flag';
  const unmeasured = f.stamp_status && f.stamp_status !== 'ok';  // no usable VIS stamp: nothing was fitted
  const why = {truncated: 'Stamp cut by a mosaic edge: not measured', no_wcs: 'Stamp without a WCS: not measured'};
  const more = [];  // the fit's status and the full table, behind a details toggle
  more.push(h('div', {class: 'chips'}, unmeasured
    ? chip(why[f.stamp_status] || 'No VIS stamp: not measured', false)
    : [f.converged != null && chip(f.converged ? `Sérsic fit converged · χ²ν ${fmt(f.chi2nu)}` : 'Sérsic fit did not converge',
      f.converged),
    f.flag != null && chip(`${flagName[0].toUpperCase()}${flagName.slice(1)} ${f.flag}`, f.flag === 0, f.error),
    f.segmap && chip(f.segmap === 'mer' ? 'MER segmentation map'
      : `${f.segmap} segmentation, not MER’s${f.deblended === false ? ', not deblended' : ''}`, f.segmap === 'mer'),
    f.stamp_capped && chip('Stamp capped at 600 px: C uses MER’s total flux', false)],
  f.psf_fallback ? chip('PSF borrowed from a neighbouring cell', false) : null), paramTable(obj.params, flagName));
  out.push(h('details', {class: 'p-more'}, h('summary', {}, 'Fit status and all parameters, ours against Euclid Q1'),
    ...more));
  return out;
}

function paramTable(params, flagName) {  // ours vs Euclid Q1; values from flagged fits are dimmed and marked
  const digits = (p) => (['gini', 'a', 's'].includes(p.key) ? 3 : 2);
  const bad = (p) => p.ours_ok === false && p.ours != null;
  const rows = params.map((p) => h('tr', {}, h('th', {scope: 'row'}, p.label, p.unit === 'arcsec' ? ' (″)' : ''),
    h('td', {class: bad(p) ? 'num flagged' : 'num', title: bad(p) ? 'From a flagged fit' : null},
      fmt(p.ours, digits(p)), bad(p) ? ' †' : ''),
    h('td', {class: 'num'}, fmt(p.euclid, digits(p)))));
  const head = ['Parameter', 'Ours', 'Euclid Q1'].map((t, k) => h('th', {scope: 'col', class: k ? 'num' : null}, t));
  return h('div', {},
    h('table', {class: 'params'}, h('caption', {class: 'muted small'}, 'Ours vs Euclid Q1 (MER catalogue)'),
      h('thead', {}, h('tr', {}, head)), h('tbody', {}, rows)),
    params.some(bad) && h('p', {class: 'muted small'},
      `† From a flagged fit (Sérsic not converged, or ${flagName} ≠ 0).`));
}

// ---------- sparkly lenses ----------
// cf: the clump finder's numbers (clump_finder.json); clumps: whether the export has its values;
// overlay: the candidate panel shows the clump circles
const S = {rows: [], sort: {key: 'rank', dir: 1}, view: 'table', img: 'rgb', grades: {}, shown: 0,
  cf: null, clumps: false, overlay: true};
// to the planner: the lens z is the deflector's (zkind=lens), and the magnitudes are the arc's, as shown here
const sparklyObserve = (r) => observeLink({ra: r.ra, dec: r.dec, name: r.uid, id: r.uid, z: r.lens_z, zkind: 'lens',
  mags: {VIS: r.arc_mag_vis, H: r.arc_mag_h}, src: 'hive-sparkly'});
const sparklySky = (r) => skyLink({ra: r.ra, dec: r.dec, id: r.uid, name: r.uid});
const sparklyLinks = (r) => h('span', {class: 'obj-links'}, sparklyObserve(r), sparklySky(r));
// The export's notes on a candidate's stamps (stamp_notes in scripts/export_viz.py), as warning chips
const STAMP_NOTE_TIPS = {
  'VIS stamp clipped at a tile edge': 'The VIS stamp is cut by the edge of its MER tile, so it holds only part of the '
    + 'requested 20″ field: the clump finder searched only part of the arc.',
  'RGB bands misregistered': 'The bands of this RGB composite were cut differently by tile edges and then resized to '
    + 'one shape instead of reprojected, so they do not line up: colours and shapes in the composite are not to be '
    + 'trusted.',
};
const stampNotes = (r) => (r.stamp_notes && r.stamp_notes.length
  ? h('div', {class: 'chips stamp-notes'}, r.stamp_notes.map((t) => chip(t, false, STAMP_NOTE_TIPS[t] || null)))
  : null);
const COLS = [  // sort key (null: not sortable), header, tooltip, cell
  ['rank', '#', 'Rank in the test-2 shortlist (magnification, then clump count)', (r) => String(r.rank)],
  [null, 'Image', 'Click for the candidate panel: the RGB and VIS images, with the VIS clumps circled',
    (r) => thumb(r, 'sm')],
  ['uid', 'Candidate', 'ECLIPSE identifier; RA, Dec in degrees; Observe opens the follow-up planner',
    (r) => [h('div', {class: 'mono'}, r.uid), h('div', {class: 'muted small'}, `${fmt(r.ra, 4)}, ${fmt(r.dec, 4)}`),
      h('div', {class: 'small'}, sparklyLinks(r)), stampNotes(r)]],
  ['mu', 'μ', 'Magnification from the ECLIPSE lens model', (r) => fmt(r.mu, 1)],
  ['n_clumps', 'Model clumps', 'Source clumps in the ECLIPSE lens model (not the VIS clump finder\'s count)',
    (r) => String(r.n_clumps ?? '—')],
  ['arc_mag_vis', 'Arc VIS', 'Lensed-arc AB magnitude in VIS (lens light removed)', (r) => fmt(r.arc_mag_vis)],
  ['arc_mag_h', 'Arc H', 'Lensed-arc AB magnitude in NISP H', (r) => fmt(r.arc_mag_h)],
  ['lens_z', 'Lens z', 'Lens redshift: DESI spectroscopic (spec) where available, else ECLIPSE photometric',
    (r) => [fmt(r.lens_z), r.lens_z_spec && h('span', {class: 'tag', title: 'DESI spectroscopic'}, 'spec')]],
  ['theta_e', 'θE (″)', 'Effective Einstein radius', (r) => fmt(r.theta_e)],
  ['keck_max_alt_deg', 'Keck max alt', 'Approximate maximum altitude from Mauna Kea',
    (r) => [`${fmt(r.keck_max_alt_deg, 0)}°`, meter(r.keck_max_alt_deg / 90)], 'approx.'],
  [null, 'Keck months', 'Approximate months near the meridian at midnight', (r) => months(r.keck_months), 'approx.'],
  ['jwst_window_days', 'JWST window', 'Approximate days per year in the JWST field of regard (CVZ: all year)',
    (r) => [r.jwst_cvz && h('span', {class: 'tag'}, 'CVZ'), `${r.jwst_window_days} d`, meter(r.jwst_window_days / 365)],
    'approx.'],
  ['grade', 'Grade', 'Your grade; click it again to clear', (r) => gradeControl(r.uid)],
  [null, 'Notes', null, (r) => notesInput(r.uid)],
];  // an optional 5th entry is a second header line, e.g. 'approx.'; a 6th, the header of a group of columns
// The test-2b clump finder's values, after θE when the export has them; a tooltip may be a function of S.cf.
// A candidate without a value (no clump-finder row, or no clean clump) shows a dash, never 0.
const CF_GROUP = 'VIS clumps · automated, not vetted';
const count = (v) => (v == null ? '—' : String(v));
const pct = (f) => (f == null ? '—' : `${Math.round(100 * f)}%`);
function mag80(v) {  // at the ends of the injected magnitudes it is a bound
  if (v == null) return '—';
  const [lo, hi] = (S.cf && S.cf.mag_grid) || [];
  return `${v <= lo ? '≤ ' : v >= hi ? '≥ ' : ''}${fmt(v)}`;
}
const CF_COLS = [
  ['sparkle_rank', 'Rank', 'Clump rank, 1 = clumpiest: ordered by counted clumps, then clump flux, then the brightest '
    + 'clump. Automated and not vetted: check the images.', (r) => count(r.sparkle_rank)],
  ['n_rank', 'Counted', 'Counted clumps (a count): clean clumps away from the stamp edge and the lens core, at least as '
    + 'bright as the candidate\'s 80% completeness magnitude. The rank uses this count.', (r) => count(r.n_rank)],
  ['expected_false', 'Exp. false', () => 'Expected false detections in the arc mask (a count): the rate in arc-free '
    + `regions${S.cf ? `, ${S.cf.false_rate} per arcsec²,` : ''} times the mask area. Read it beside the counted clumps.`,
  (r) => fmt(r.expected_false)],
  ['n_clumps_vis', 'Found', () => `All clumps found (a count): VIS peaks${S.cf ? ` at aperture S/N ≥ ${S.cf.snr_min}` : ''}`
    + ' in the arc mask, possible contaminants included.', (r) => count(r.n_clumps_vis)],
  ['clump_flux_fraction', 'Clump flux', 'The fraction of the arc\'s VIS flux (lens light removed, inside the mask) in '
    + 'clean clumps: 0 to 1, shown as a percentage', (r) => pct(r.clump_flux_fraction), '%'],
  ['brightest_clump_mag', 'Brightest', 'VIS AB magnitude of the brightest clean clump; a dash if there is none',
    (r) => fmt(r.brightest_clump_mag), 'AB'],
  ['completeness_mag80', '80% depth', () => 'VIS AB magnitude down to which 80% of the point sources injected into this '
    + `image were recovered${S.cf ? `; ≤ ${S.cf.mag_grid[0].toFixed(1)} or ≥ ${S.cf.mag_grid[1].toFixed(1)}: beyond `
    + 'the injected magnitudes' : ''}`, (r) => mag80(r.completeness_mag80), 'AB'],
  ['arc_mask_area_arcsec2', 'Mask', 'Area of the arc mask searched for clumps, in arcsec²',
    (r) => fmt(r.arc_mask_area_arcsec2, 1), 'arcsec²'],
].map(([key, label, title, cell, note = null]) => [key, label, title, cell, note, CF_GROUP]);
const columns = () => {
  if (!S.clumps) return COLS;
  const at = COLS.findIndex(([key]) => key === 'theta_e') + 1;
  return [...COLS.slice(0, at), ...CF_COLS, ...COLS.slice(at)];
};
const NUMERIC = new Set(['rank', 'mu', 'n_clumps', 'arc_mag_vis', 'arc_mag_h', 'lens_z', 'theta_e',
  'keck_max_alt_deg', 'jwst_window_days', ...CF_COLS.map(([key]) => key)]);
const FILTERS = ['f-search', 'f-keck', 'f-jwst', 'f-mu', 'f-clumps', 'f-grade'];
const gradeOf = (uid) => (S.grades[uid] && S.grades[uid].grade) || '';

async function initSparkly() {
  S.grades = storedGrades();
  window.addEventListener('storage', onStorage);
  for (const id of FILTERS) $(`#${id}`).addEventListener('input', renderSparkly);
  $('#f-clear').addEventListener('click', () => {
    for (const id of FILTERS) $(`#${id}`).value = '';
    renderSparkly();
  });
  const toggles = document.querySelectorAll('[data-view], [data-img]');
  for (const b of toggles) {
    b.addEventListener('click', () => {
      if (b.dataset.view) S.view = b.dataset.view; else S.img = b.dataset.img;
      for (const o of toggles) {
        o.setAttribute('aria-pressed', String(o.dataset.view ? o.dataset.view === S.view : o.dataset.img === S.img));
      }
      renderSparkly();
    });
  }
  $('#export-csv').addEventListener('click', exportCSV);
  $('#grader-change').addEventListener('click', askGrader);
  $('#grader-cancel').addEventListener('click', () => $('#grader-dialog').close('cancel'));
  initCandidatePanel();
  showGrader();
  try { S.rows = await getJSON('sparkly.json'); } catch (e) {
    const msg = noData('No sparkly candidates have been exported yet (data/sparkly.json).');
    return $('#sp-body').replaceChildren(h('p', {class: 'empty-inline muted'}, msg));
  }
  S.clumps = S.rows.some((r) => r.sparkle_rank != null);
  S.cf = S.clumps ? await getJSON('clump_finder.json').catch(() => null) : null;
  if (S.cf) $('#cf-note').replaceChildren(...clumpNote(S.cf));
  $('#cf-note').hidden = !S.cf;
  renderSparkly();
  const deep = DEEP_ID != null && S.rows.find((r) => r.uid === DEEP_ID);
  if (deep) {  // a deep link to a lens: its tab and its candidate panel
    showTab('sparkly');
    openCandidate(deep, null);
  }
}

// The note on the clump finder: every number in it comes from its summary.txt, via clump_finder.json
function clumpNote(cf) {
  const verdict = (v) => (v === 'PASS' ? 'passes' : 'fails');
  return [
    h('summary', {}, h('strong', {}, 'VIS clumps'), ' (kpc-scale complexes; automated, not vetted)'),
    h('ul', {},
      h('li', {}, 'The clump finder subtracts a smooth model of the arc and the lens galaxy from each VIS image and '
        + `keeps the peaks inside the arc mask with an aperture S/N of at least ${cf.snr_min}. It found ${cf.n_clumps} `
        + `clumps in ${cf.n_with_clumps} of the ${cf.n_candidates} candidates; ${cf.n_contaminant} of them may be `
        + 'contaminants. Click an image to see them circled.'),
      h('li', {}, `It misses many faint clumps: completeness reaches 80% only at a statistical S/N of ${cf.c80_stat} `
        + `(50% at ${cf.c50_stat}).`),
      h('li', {}, 'Its completeness verdict is not settled. At an expected S/N of at least '
        + `${cf.snr_exp}, the test asks that ${cf.target} of the injected point sources be recovered. Under the rule `
        + `as declared before the run, it ${verdict(cf.declared_verdict)} (${cf.declared_value}); under an amended `
        + `rule, it ${verdict(cf.amended_verdict)} (${cf.amended_value})`
        + `${cf.amended_pending ? ', but the amendment still awaits a decision' : ''}.`),
      h('li', {}, 'Vet the ranking by eye: it favours large Einstein radii and large arc masks, and compact multiple '
        + 'images of a source count as clumps.')),
    h('p', {class: 'muted small'}, `Numbers from the clump finder's ${cf.source} (${cf.date}).`)];
}

function filtered() {
  const num = (id) => { const v = $(`#${id}`).value; return v === '' ? null : Number(v); };
  const q = $('#f-search').value.trim().toLowerCase(), g = $('#f-grade').value;
  const keck = num('f-keck'), jwst = num('f-jwst'), mu = num('f-mu'), cl = num('f-clumps');
  return S.rows.filter((r) => (!q || r.uid.toLowerCase().includes(q) || (r.name || '').toLowerCase().includes(q))
    && (keck == null || r.keck_max_alt_deg >= keck) && (jwst == null || r.jwst_window_days >= jwst)
    && (mu == null || (r.mu ?? -Infinity) >= mu) && (cl == null || (r.n_clumps ?? -1) >= cl)
    && (!g || (g === 'none' ? !gradeOf(r.uid) : gradeOf(r.uid) === g)));
}

function sortRows(rows) {
  const {key, dir} = S.sort, val = (r) => (key === 'grade' ? GRADES.indexOf(gradeOf(r.uid)) + 1 || 9 : r[key]);
  return [...rows].sort((a, b) => {
    const x = val(a), y = val(b);
    if (x == null || y == null) return (x == null) - (y == null);  // missing values last either way
    return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir;
  });
}

function renderSparkly() {
  if (!S.rows.length) return;
  const rows = sortRows(filtered());
  S.shown = rows.length;
  countText();
  $('#sp-body').replaceChildren(rows.length ? (S.view === 'table' ? spTable(rows) : spGrid(rows))
    : h('p', {class: 'empty-inline muted'}, 'No candidates match these filters.'));
}

function countText() {
  const graded = Object.values(S.grades).filter((e) => e.grade).length;
  $('#sp-count').textContent = `${S.shown} of ${S.rows.length} candidates · ${graded} graded`;
}

function spTable(rows) {
  const cols = columns(), grouped = (c) => (c[5] ? 'in-group' : null);
  const head = h('tr', {}, cols.map((c) => {
    const [key, label, title, , note] = c, on = key && S.sort.key === key;
    const text = note ? h('span', {class: 'th-label'}, label, h('span', {class: 'th-note'}, note)) : label;
    return h('th', {scope: 'col', class: [NUMERIC.has(key) ? 'num' : '', grouped(c) || ''].join(' ').trim() || null,
      title: typeof title === 'function' ? title() : title, 'data-key': key,
      'aria-sort': on ? (S.sort.dir > 0 ? 'ascending' : 'descending') : null},
    !key ? text : h('button', {type: 'button', class: 'sort',
      onclick: () => { S.sort = {key, dir: on ? -S.sort.dir : 1}; renderSparkly(); }},
    text, h('span', {class: 'arrow', 'aria-hidden': 'true'}, on ? (S.sort.dir > 0 ? '▲' : '▼') : '')));
  }));
  const groups = [];  // a header over each run of columns of one group, if any column has one
  for (let i = 0, j; i < cols.length; i = j) {
    for (j = i; j < cols.length && cols[j][5] === cols[i][5]; j++);
    groups.push(h('th', {colspan: j - i, scope: cols[i][5] ? 'colgroup' : null, class: cols[i][5] ? 'group' : null,
      title: cols[i][5] ? 'Found by the test-2b clump finder: see the note above the table' : null}, cols[i][5] || ''));
  }
  const tr = (r) => h('tr', {'data-uid': r.uid, 'data-grade': gradeOf(r.uid)},
    cols.map((c) => h('td', {class: [NUMERIC.has(c[0]) ? 'num' : '', grouped(c) || ''].join(' ').trim() || null},
      c[3](r))));
  return h('div', {class: 'table-wrap'}, h('table', {class: 'sp-table'},
    h('thead', {}, groups.length > 1 ? h('tr', {class: 'groups'}, groups) : null, head), h('tbody', {}, rows.map(tr))));
}

function spGrid(rows) {
  const stats = (r) => [`μ ${fmt(r.mu, 1)}`, `${r.n_clumps ?? '?'} model clumps`, `arc VIS ${fmt(r.arc_mag_vis)}`,
    `lens z ${fmt(r.lens_z)}${r.lens_z_spec ? ' (spec)' : ''}`, `θE ${fmt(r.theta_e)}″`];
  const card = (r) => h('article', {class: 'card', 'data-uid': r.uid, 'data-grade': gradeOf(r.uid),
    'aria-label': `Candidate ${r.uid}`},
  thumb(r, 'lg'),
  h('div', {class: 'card-head'}, h('span', {class: 'mono'}, r.uid), h('span', {class: 'muted'}, `#${r.rank}`)),
  stampNotes(r),
  h('div', {class: 'stats'}, stats(r).map((s) => h('span', {}, s))),
  h('div', {class: 'obs'}, h('span', {class: 'tag approx', title: 'Approximate: see the note at the bottom'}, 'approx.'),
    h('span', {}, `Keck ${fmt(r.keck_max_alt_deg, 0)}°`), months(r.keck_months),
    h('span', {}, `JWST ${r.jwst_window_days} d`), r.jwst_cvz ? h('span', {class: 'tag'}, 'CVZ') : null,
    sparklyObserve(r), sparklySky(r)),
  gradeControl(r.uid), notesInput(r.uid));
  return h('div', {class: 'sp-grid'}, rows.map(card));
}

// The table crops to the centre (CSS). A click opens the candidate panel; the link itself is the full
// image, so a middle or modified click still opens that in a new tab.
function thumb(r, size) {
  const src = (S.img === 'vis' && r.vis) || r.rgb || r.vis;
  if (!src) return h('div', {class: `thumb ${size} none`}, 'no image');
  const alt = `${src === r.vis ? 'VIS' : 'RGB'} image of ${r.uid}`;
  const open = (e) => {
    if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openCandidate(r, e.currentTarget);
  };
  return h('a', {class: `thumb ${size}`, href: DATA + src, target: '_blank', rel: 'noopener', onclick: open,
    title: 'Open the candidate panel: RGB and VIS images, with the VIS clumps circled'},
  h('img', {src: DATA + src, loading: 'lazy', decoding: 'async', alt}));
}

// ---------- candidate panel: both images, the VIS clumps circled ----------
const SVG = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}
let candOpener = null;
function initCandidatePanel() {
  const dlg = $('#cand-dialog'), box = $('#cand-overlay');
  box.checked = S.overlay;
  box.addEventListener('change', () => {
    S.overlay = box.checked;
    dlg.classList.toggle('hide-overlay', !S.overlay);
  });
  $('#cand-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => {  // a click on the backdrop closes it
    const b = dlg.getBoundingClientRect();
    if (e.target === dlg && (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom)) {
      dlg.close();
    }
  });
  dlg.addEventListener('close', () => { if (candOpener && candOpener.isConnected) candOpener.focus(); });
}
function openCandidate(r, opener) {
  const dlg = $('#cand-dialog');
  candOpener = opener;
  dlg.dataset.uid = r.uid;
  dlg.classList.toggle('hide-overlay', !S.overlay);
  $('#cand-title').textContent = r.uid;
  $('#cand-sub').replaceChildren(`#${r.rank} in the shortlist`, r.name ? ` · ${r.name}` : '', ' · ', sparklyObserve(r), ' · ',
    sparklySky(r));
  $('#cand-overlay').closest('label').hidden = !(r.clumps && r.clumps.length);
  $('#cand-body').replaceChildren(...[  // replaceChildren, unlike h(), would show a null as the text "null"
    stampNotes(r),
    h('div', {class: 'cand-imgs'}, candImage(r, 'rgb'), candImage(r, 'vis')),
    r.clumps && r.clumps.length ? circleKey(r) : null,
    clumpFacts(r)].filter(Boolean));
  if (!dlg.open) dlg.showModal();
}
// One image with its clumps circled, placed in the export through this image's own pixel grid (r.wcs):
// the test-2 RGB composites are not all on the VIS grid
function candImage(r, kind) {
  if (!r[kind]) return null;
  const g = (r.wcs || {})[kind], label = kind === 'rgb' ? 'RGB (H, J, VIS)' : 'VIS';
  let over = null;
  if (g && r.clumps && r.clumps.length) {
    const rad = ((S.cf && S.cf.circle_r_arcsec) || 0.25) / (Math.abs(g.cd2_2) * 3600);
    const shown = r.clumps.filter((c) => c[kind]);
    const bad = shown.filter((c) => !c.clean).length;
    over = svg('svg', {class: 'overlay', viewBox: `0 0 ${g.w} ${g.h}`, preserveAspectRatio: 'none', role: 'img',
      'aria-label': `${shown.length} clump circles: ${shown.length - bad} clean, ${bad} possible contaminants`},
    ...shown.map((c) => svg('circle', {cx: c[kind][0] + 0.5, cy: c[kind][1] + 0.5, r: rad,
      class: c.clean ? 'clean' : 'contam', 'data-id': c.id},
    svg('title', {}, `Clump ${c.id}: ${c.clean ? 'clean' : 'possible contaminant'}`))));
  }
  return h('figure', {class: 'cand-fig', 'data-img': kind},
    h('div', {class: 'ov-wrap'}, h('img', {src: DATA + r[kind], alt: `${label} image of ${r.uid}`, decoding: 'async'}),
      over),
    h('figcaption', {}, label, ' · ', h('a', {href: DATA + r[kind], target: '_blank', rel: 'noopener'}, 'full image ↗')));
}
function circleKey(r) {
  const key = (cls) => h('span', {class: 'cand-key-ground'}, svg('svg', {class: 'key-circle', viewBox: '0 0 12 12',
    'aria-hidden': 'true'}, svg('circle', {cx: 6, cy: 6, r: 4.5, class: cls})));  // drawn as on the image
  const g = r.wcs || {}, bands = [...new Set(Object.values(g).map((w) => w.band))];
  return h('p', {class: 'circle-key small'},
    h('span', {}, key('clean'), 'clean clump'), h('span', {}, key('contam'), 'possible contaminant'),
    h('span', {class: 'muted'}, `${(S.cf && S.cf.circle_r_arcsec) || 0.25}″ circles at each clump's sky position, placed `
      + `through the ${bands.join(' and ')} stamp${bands.length > 1 ? 's\'' : '\'s'} WCS`));
}
function clumpFacts(r) {
  if (r.sparkle_rank == null) {
    return h('p', {class: 'muted'}, S.clumps ? 'This candidate is not in the clump finder\'s output.'
      : 'This export has no clump-finder values.');
  }
  const bad = (r.clumps || []).filter((c) => !c.clean).length;
  const rows = [
    ['Clump rank', `${r.sparkle_rank}${S.cf ? ` of ${S.cf.n_candidates}` : ''} (1 = clumpiest; automated, not vetted)`],
    ['Counted clumps', `${count(r.n_rank)}, with ${fmt(r.expected_false)} expected false`],
    ['All clumps found', `${count(r.n_clumps_vis)}${bad ? ` (${bad} possible contaminant${bad > 1 ? 's' : ''})` : ''}`],
    ['Clump flux', `${pct(r.clump_flux_fraction)} of the arc's VIS flux, in clean clumps`],
    ['Brightest clean clump', r.brightest_clump_mag == null ? 'none' : `${fmt(r.brightest_clump_mag)} AB`],
    ['80% complete to', r.completeness_mag80 == null ? '—' : `${mag80(r.completeness_mag80)} AB`],
    ['Arc mask', r.arc_mask_area_arcsec2 == null ? '—' : `${fmt(r.arc_mask_area_arcsec2, 1)} arcsec²`],
  ];
  return h('div', {}, h('h3', {class: 'cand-h3'}, CF_GROUP),
    h('dl', {class: 'facts cand-facts'}, rows.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    r.clumps == null ? h('p', {class: 'muted small'}, 'Clump positions are not in this export.') : null);
}

const meter = (f) => h('span', {class: 'meter', 'aria-hidden': 'true'},
  h('i', {style: `width:${Math.round(100 * Math.min(1, Math.max(0, f || 0)))}%`}));

function monthRange(ms) {  // e.g. [11, 12, 1] -> "Nov–Jan"
  if (!ms.length) return 'never rises';
  const on = new Set(ms);
  const start = ms.find((m) => !on.has(((m + 10) % 12) + 1)) ?? ms[0];
  const end = ms.find((m) => !on.has((m % 12) + 1)) ?? ms[ms.length - 1];
  return start === end ? MONTHS[start - 1] : `${MONTHS[start - 1]}–${MONTHS[end - 1]}`;
}
const months = (ms) => h('span', {class: 'months', title: `Keck, approx.: ${monthRange(ms)}`},
  h('span', {class: 'm-strip', 'aria-hidden': 'true'},
    MONTHS.map((_, k) => h('i', {class: ms.includes(k + 1) ? 'on' : null}))),
  h('span', {class: 'small'}, monthRange(ms)));

const gradeControl = (uid) => h('div', {class: 'grade', role: 'group', 'aria-label': `Grade for ${uid}`},
  GRADES.map((g) => h('button', {type: 'button', 'data-g': g, 'aria-pressed': String(gradeOf(uid) === g),
    onclick: () => setGrade(uid, g)}, g)));
const notesInput = (uid) => h('input', {class: 'notes', type: 'text', value: (S.grades[uid] || {}).notes || '',
  placeholder: 'Notes', 'aria-label': `Notes for ${uid}`, oninput: (e) => saveGrade(uid, {notes: e.target.value})});

// Grades: {uid: {grade, notes, date}} in localStorage. A cleared entry (no grade,
// no notes) is kept with its date, so the CSV carries the retraction to
// merge_grades.py. Other tabs of the page share the store: every write first
// folds in what they saved (per candidate, the later date wins).
function storedGrades() {
  try {
    const g = JSON.parse(readStore(KEYS.grades));
    return g && typeof g === 'object' && !Array.isArray(g) ? g : {};
  } catch (e) { return {}; }
}
function syncGrades() {  // returns the uids whose entry changed
  const changed = [];
  for (const [uid, e] of Object.entries(storedGrades())) {
    const mine = S.grades[uid];
    if (e && typeof e === 'object' && (!mine || String(e.date || '') > String(mine.date || ''))) {
      S.grades[uid] = e;
      changed.push(uid);
    }
  }
  return changed;
}
async function setGrade(uid, grade) {
  if (!await ensureGrader()) return;
  syncGrades().forEach(showGrade);  // toggle against the latest saved grade
  saveGrade(uid, {grade: gradeOf(uid) === grade ? '' : grade});  // a second click clears
}
function saveGrade(uid, change) {
  syncGrades().forEach(showGrade);
  const prev = S.grades[uid] || {};
  // dates order the saves (here, in other tabs and in merge_grades.py): each
  // one is later than the last, even for two keystrokes in one millisecond
  const t = Math.max(Date.now(), (Date.parse(prev.date) || 0) + 1);
  S.grades[uid] = {grade: '', notes: '', ...prev, ...change, date: new Date(t).toISOString()};
  writeStore(KEYS.grades, JSON.stringify(S.grades));
  showGrade(uid);
  countText();
}
function showGrade(uid) {  // update the candidate's row or card in place
  for (const el of document.querySelectorAll(`[data-uid="${CSS.escape(uid)}"]`)) {
    el.dataset.grade = gradeOf(uid);
    for (const b of el.querySelectorAll('.grade button')) b.setAttribute('aria-pressed', String(b.dataset.g === gradeOf(uid)));
    const notes = el.querySelector('.notes');
    if (notes && notes !== document.activeElement) notes.value = (S.grades[uid] || {}).notes || '';
  }
}
function onStorage(e) {  // another tab saved: show its grades here too
  if (e.key === KEYS.grader || e.key === null) showGrader();
  if (e.key !== KEYS.grades && e.key !== null) return;
  const changed = syncGrades();
  if (!changed.length) return;
  if (document.activeElement && document.activeElement.closest('#sp-body')) {
    changed.forEach(showGrade);  // in place, so the focused control keeps focus
    countText();
  } else renderSparkly();  // also re-applies the grade filter and sort
}
function showGrader() {
  const g = readStore(KEYS.grader);
  $('#grader-label').textContent = g ? `Grading as ${g}` : 'Not signed in';
}
function askGrader() {
  const dlg = $('#grader-dialog'), input = $('#grader-input');
  input.value = readStore(KEYS.grader) || '';
  dlg.returnValue = '';
  dlg.showModal();
  return new Promise((done) => dlg.addEventListener('close', () => {
    const v = input.value.trim(), ok = dlg.returnValue === 'ok' && v;
    if (ok) writeStore(KEYS.grader, v);
    showGrader();
    done(ok ? v : null);
  }, {once: true}));
}
const ensureGrader = () => Promise.resolve(readStore(KEYS.grader) || askGrader());

let flashTimer = 0;
function flash(msg) {
  $('#sp-flash').textContent = msg;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { $('#sp-flash').textContent = ''; }, 4000);
}

async function exportCSV() {  // uid,grade,notes,grader,date: one row per graded, annotated or cleared candidate
  const grader = await ensureGrader();
  if (!grader) return;
  syncGrades();  // include what other tabs saved
  const known = new Set(S.rows.map((r) => r.uid)), esc = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const uids = [...known, ...Object.keys(S.grades).filter((u) => !known.has(u))].filter((u) => S.grades[u]);
  const lines = uids.map((u) => [u, S.grades[u].grade, S.grades[u].notes, grader, S.grades[u].date]
    .map((x) => esc(String(x || ''))).join(','));
  if (!lines.length) return flash('Nothing to export yet: grade a candidate first.');
  const blob = new Blob([`uid,grade,notes,grader,date\n${lines.join('\n')}\n`], {type: 'text/csv;charset=utf-8'});
  const a = h('a', {href: URL.createObjectURL(blob),
    download: `ehive_grades_${grader.replace(/[^\w.-]+/g, '_')}_${new Date().toISOString().slice(0, 10)}.csv`});
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  const graded = uids.filter((u) => S.grades[u].grade).length;
  const cleared = uids.filter((u) => !S.grades[u].grade && !S.grades[u].notes).length;
  flash(`Exported ${graded} grade${graded === 1 ? '' : 's'}${cleared ? ` and ${cleared} cleared` : ''}.`);
}

// ---------- start ----------
// meta.json: which export this is; its notes say what the images lack, and "about" (scripts/export_viz.py
// meta_10k) is shown behind "About this map" in the Help box, never on the main view
const META = {};
function renderAbout(m) {
  const box = $('#about-map');
  if (!box || !Array.isArray(m.about) || !m.about.length) return;
  const facts = [m.exported && `Exported ${m.exported.slice(0, 10)}`, m.code && `code ${m.code}`].filter(Boolean);
  $('#about-body').replaceChildren(...m.about.map((t) => h('p', {}, t)),
    facts.length ? h('p', {class: 'small'}, facts.join(' · ')) : '');
  box.hidden = false;
}
for (const el of document.querySelectorAll('[data-icon]')) el.prepend(icon(el.dataset.icon));
{  // More: the colour scale, its range, the density of the points and the tiles' frames, one click away
  const btn = $('#more-btn'), pop = $('#more-pop');
  const close = (focus) => {
    if (pop.hidden) return;
    pop.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    if (focus) btn.focus();
  };
  btn.addEventListener('click', () => {
    if (!pop.hidden) return close(false);
    pop.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
  });
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#more')) close(false); });
  $('#more').addEventListener('keydown', (e) => { if (e.key === 'Escape') close(true); });
}
for (const t of ['umap', 'sparkly']) $(`#tab-${t}`).addEventListener('click', () => showTab(t));
$('.tabs').addEventListener('keydown', (e) => {  // arrow keys move between the two tabs
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const next = $('#tab-umap').getAttribute('aria-selected') === 'true' ? 'sparkly' : 'umap';
  showTab(next);
  $(`#tab-${next}`).focus();
});
const START = readHash();  // read before showTab rewrites the hash
// index.html#id=<id>: one object to open, a UMAP object or a lens (links.js, explorerUrl)
const DEEP_ID = location.hash.startsWith('#id=') ? new URLSearchParams(location.hash.slice(1)).get('id') : null;
showTab(START.tab === 'sparkly' ? 'sparkly' : 'umap');
getJSON('meta.json').then((m) => {
  Object.assign(META, m);
  initSed();  // once umap_points.json is in too
  $('#export-info').textContent = m.exported ? `Data exported ${m.exported.slice(0, 10)}` : '';
  renderAbout(m);
}).catch(() => {});
initUmap();
initSparkly();
window.ehiveDebug = {U, V, D, S, CB, CELL, T, PLOT_PRESETS, PALETTES, renderPane, HV, HISTS, paintHists, SED, drawSed, ground, colourBy, column, draw, fingerprint, observeUrl,
  skyUrl, explorerUrl, selectById, select, setMode, setHelp, landing: () => LANDING, renderGroupBar, setAxis, setAxes, setLayout, setTool, setGroup, applyPreset, layoutNow,
  // the map's own, as the checks written for one plot call them
  toX: (x) => U.toX(x), toY: (y) => U.toY(y), mosaic: () => U.mosaic(), gridOn: () => U.gridOn(), grid: () => U.grid(),
  cellAt: (x, y) => U.cellAt(x, y)};  // for browser checks
