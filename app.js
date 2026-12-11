'use strict';
/* e-hive Euclid test viewer: a UMAP manifold of the patch's galaxies with our
   morphology fits, and a sparkly-lens target list for grading. Plain JS, no
   build step; everything is fetched from data/, written by scripts/export_viz.py.
   The colour-by picker, scales and legend are in colourby.js, loaded first. */

const DATA = 'data/';
const KEYS = {grades: 'ehive_grades_v1', grader: 'ehive_grader_v1'};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const GRADES = ['A', 'B', 'C', 'junk'];

// Plot colours: dataviz palette steps for the dark image well (#0b0b0b), where
// all of them were validated.
const WELL = '#0b0b0b', NONE = '#303030', RING = '#efefef';
const SEQ = ['#1757ac', '#1b64be', '#2370cd', '#257de0', '#338ced', '#519ced',
  '#6aabf1', '#84b9f3', '#9dc8f7', '#b6d5f8', '#cce3fd'];  // blue 600 -> 100
const DIV = ['#338ced', '#4176b3', '#475f7c', '#474747', '#7d5351', '#b35c5a', '#eb6263'];
const QUAL = ['#338ced', '#e76624', '#00a888'];  // categories in fixed order; the rest fold into OTHER
const OTHER = '#757575';
const RESID = ['#338ced', '#3b70ad', '#3c5471', '#383838', '#724947', '#ad5755', '#eb6263'];
const MOSAIC_PX = 18, MAX_THUMB_PX = 96;  // thumbnails replace dots from 18 px; never drawn above 96 px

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

// ---------- Observe link: opens the follow-up planner (observe.html) on one target ----------
// URL contract: section 2 of the follow-up tool's design spec (2026-12-10), which lives in the e-hive
// repository, not on this site. The id stays
// the exported string throughout: Euclid object ids exceed 2^53, beyond what a JS number holds.
function observeUrl({ra, dec, name, id, z, zkind, mags, src, zsrc}) {
  const q = new URLSearchParams({ra: ra.toFixed(6), dec: dec.toFixed(6)});
  if (name) q.set('name', name);
  if (id != null) q.set('id', String(id));
  const hasZ = z != null && Number.isFinite(z);
  if (hasZ) q.set('z', String(z));
  q.set('zkind', hasZ ? zkind : 'none');
  const m = Object.entries(mags || {}).filter(([, v]) => v != null && Number.isFinite(v));
  if (m.length) q.set('mags', m.map(([band, v]) => `${band}:${v.toFixed(2)}`).join(','));
  q.set('src', src);
  if (zsrc != null && Number.isFinite(zsrc)) q.set('zsrc', String(zsrc));
  return `observe.html?${q}`;
}
const observeLink = (t) => (t.ra == null || t.dec == null ? null
  : h('a', {class: 'observe', href: observeUrl(t), target: '_blank', rel: 'noopener',
    title: `Plan follow-up observations of ${t.name} (opens the planner in a new tab)`}, 'Observe ↗'));

function showTab(name) {
  for (const t of ['umap', 'sparkly']) {
    const on = t === name, tab = $(`#tab-${t}`);
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    $(`#view-${t}`).hidden = !on;
  }
  history.replaceState(null, '', `#${name}`);
  if (name === 'umap') resize();
}

// ---------- UMAP manifold ----------
const U = {pts: [], X: null, Y: null, view: null, fitS: 1, w0: 0.1, W: 0, H: 0, nMorph: 0,
  hover: -1, sel: -1, bins: new Int16Array(0), binColors: [], order: new Int32Array(0), sheets: [], meta: null, raf: 0};

// Why a tab has no data: opened as a local file (file://), the browser blocks the page's data loads
const noData = (missing) => (location.protocol === 'file:'
  ? 'This page was opened as a local file, and the browser blocks it from loading its data. Serve the folder '
    + 'instead: run python -m http.server in it and open http://localhost:8000/.'
  : missing);
async function initUmap() {
  U.canvas = $('#plot');
  U.ctx = U.canvas.getContext('2d');
  U.help = $('#panel-help');
  initPicker();
  bindPlot();
  new ResizeObserver(resize).observe(U.canvas.parentElement);
  try {
    [U.pts, U.meta] = await Promise.all([getJSON('umap_points.json'), getJSON('sprites_meta.json')]);
  } catch (e) {
    const msg = noData('No UMAP data has been exported yet (data/umap_points.json).');
    return Object.assign($('#umap-empty'), {hidden: false, textContent: msg});
  }
  U.X = Float64Array.from(U.pts, (p) => p.x);
  U.Y = Float64Array.from(U.pts, (p) => p.y);
  U.nMorph = U.pts.filter((p) => p.morph).length;
  $('#n-morph').textContent = `${U.nMorph.toLocaleString()} of ${U.pts.length.toLocaleString()}`;
  U.w0 = thumbWorld();
  U.sheets = U.meta.sheets.map((name) => Object.assign(new Image(), {onload: sheetDone, onerror: sheetDone,
    src: DATA + name}));
  U.bitmaps = U.sheets.map(() => null);  // decoded copies of the sheets, drawn in their place (sheetDone)
  addPresets();
  U.bins = new Int16Array(U.pts.length).fill(-1);  // until a column is coloured
  U.order = Int32Array.from(U.pts, (_, i) => i);
  colourBy(CB.cols.has(CB.key) ? CB.key : CB.cols.keys().next().value);
  resize();
  await initCatalog();
}

// A sprite sheet arrived: draw it; once all have, fetch the catalogue columns. Each sheet is also decoded
// at once (createImageBitmap) and drawn once, 1 px, so that its first use does not fall on the first frame
// of the thumbnail mosaic: drawing the five 2048 px sheets undecoded made that frame take about 160 ms.
function sheetDone() {
  const k = U.sheets.indexOf(this);
  if (k >= 0 && this.naturalWidth && window.createImageBitmap) {
    createImageBitmap(this).then((bm) => {
      U.bitmaps[k] = bm;
      U.ctx.drawImage(bm, 0, 0, 1, 1);  // the redraw below paints over it before the frame is shown
      redraw();
    }, () => {});  // without it the sheet is drawn from the image
  }
  redraw();
  if (U.sheets.every((im) => im.complete)) idle(prefetch);
}
const idle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, {timeout: 2000}) : setTimeout(fn, 200));

function thumbWorld() {  // thumbnail size in UMAP units: 1.2 x the median nearest-neighbour gap
  const n = U.pts.length, d = [];
  for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 500))) {
    let best = Infinity;
    for (let j = 0; j < n; j++) {
      const dd = (U.X[i] - U.X[j]) ** 2 + (U.Y[i] - U.Y[j]) ** 2;
      if (j !== i && dd < best) best = dd;
    }
    if (Number.isFinite(best)) d.push(Math.sqrt(best));
  }
  return 1.2 * (d.sort((a, b) => a - b)[d.length >> 1] || 0.1);
}

const toX = (x) => (x - U.view.cx) * U.view.s + U.W / 2;
const toY = (y) => U.H / 2 - (y - U.view.cy) * U.view.s;
const thumbPx = () => U.w0 * U.view.s;
const mosaic = () => U.view && thumbPx() >= MOSAIC_PX && U.sheets.some((im) => im.complete && im.naturalWidth);
const dotR = () => Math.min(5, Math.max(2.5, 2.5 * (U.view.s / U.fitS) ** 0.3));
function redraw() { if (!U.raf) U.raf = requestAnimationFrame(draw); }

function resize() {
  const box = U.canvas && U.canvas.parentElement.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
  if (!box || !box.width || !box.height) return;  // hidden tab
  [U.W, U.H] = [box.width, box.height];
  [U.canvas.width, U.canvas.height] = [Math.round(U.W * dpr), Math.round(U.H * dpr)];
  U.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!U.view && U.pts.length) fitView();
  redraw();
}

function fitView() {
  const ext = (a) => [a.reduce((m, v) => Math.min(m, v)), a.reduce((m, v) => Math.max(m, v))];
  const [[x0, x1], [y0, y1]] = [ext(U.X), ext(U.Y)];
  U.fitS = 0.9 * Math.min(U.W / (x1 - x0 || 1), U.H / (y1 - y0 || 1));
  U.view = {cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, s: U.fitS};
  status();
}

function blit(ctx, idx, x, y, size) {  // draw sprite idx from its sheet; false if not loaded yet
  const m = U.meta, k = Math.floor(idx / m.per_sheet), img = U.sheets[k], c = idx % m.per_sheet;
  if (!img || !img.complete || !img.naturalWidth) return false;
  ctx.drawImage(U.bitmaps[k] || img, (c % m.per_row) * m.tile, Math.floor(c / m.per_row) * m.tile, m.tile, m.tile, x, y, size, size);
  return true;
}

function draw() {
  U.raf = 0;
  const {ctx, W, H} = U;
  if (!W) return;
  ctx.fillStyle = WELL;
  ctx.fillRect(0, 0, W, H);
  if (!U.view) return;
  const mos = mosaic(), t = Math.min(thumbPx(), MAX_THUMB_PX), r = dotR();
  const color = (i) => (U.bins[i] < 0 ? NONE : U.binColors[U.bins[i]]);
  ctx.imageSmoothingQuality = 'high';
  if (mos) {
    ctx.lineWidth = 2;
    for (const i of U.order) {
      const x = toX(U.X[i]) - t / 2, y = toY(U.Y[i]) - t / 2;
      if (x < -t || y < -t || x > W || y > H || !blit(ctx, U.pts[i].sprite_idx, x, y, t)) continue;
      ctx.strokeStyle = color(i);
      ctx.strokeRect(x + 1, y + 1, t - 2, t - 2);  // the frame carries the colour scale
    }
  } else {
    let cur = null;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = WELL;  // surface ring between overlapping dots
    for (const i of U.order) {
      const x = toX(U.X[i]), y = toY(U.Y[i]), b = U.bins[i], rr = b < 0 ? r * 0.6 : r;
      if (x < -8 || y < -8 || x > W + 8 || y > H + 8) continue;
      if (b !== cur) {  // one path per colour bin
        if (cur !== null) { ctx.stroke(); ctx.fill(); }
        ctx.beginPath();
        ctx.fillStyle = color(i);
        cur = b;
      }
      ctx.moveTo(x + rr, y);
      ctx.arc(x, y, rr, 0, 2 * Math.PI);
    }
    if (cur !== null) { ctx.stroke(); ctx.fill(); }
  }
  ctx.strokeStyle = RING;
  for (const [i, w] of [[U.sel, 2.5], [U.hover, 1.5]]) {  // selection and hover rings on top
    if (i < 0) continue;
    const x = toX(U.X[i]), y = toY(U.Y[i]);
    ctx.lineWidth = w;
    if (mos && blit(ctx, U.pts[i].sprite_idx, x - t / 2, y - t / 2, t)) {
      ctx.strokeRect(x - t / 2 - 2, y - t / 2 - 2, t + 4, t + 4);
    } else {
      ctx.beginPath();
      ctx.arc(x, y, r + 3, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }
}

function status() {
  if (!U.view) return;
  $('#umap-status').textContent = `${U.pts.length.toLocaleString()} objects · ${U.nMorph.toLocaleString()} with fits`
    + ` · zoom ×${(U.view.s / U.fitS).toFixed(1)}${mosaic() ? ' · thumbnails' : ''}`;
}

function zoomAt(mx, my, factor) {  // keeps the point under (mx, my) fixed
  const v = U.view;
  if (!v) return;
  const s = Math.min(U.fitS * 200, Math.max(U.fitS * 0.5, v.s * factor));
  const wx = v.cx + (mx - U.W / 2) / v.s, wy = v.cy - (my - U.H / 2) / v.s;
  Object.assign(v, {s, cx: wx - (mx - U.W / 2) / s, cy: wy + (my - U.H / 2) / s});
  status();
  redraw();
}

function pick(mx, my) {  // nearest point within reach of the pointer, or -1
  if (!U.view) return -1;
  const reach = mosaic() ? Math.max(12, Math.min(thumbPx(), MAX_THUMB_PX) / 2) : 12;
  let best = -1, bd = reach * reach;
  for (let i = 0; i < U.pts.length; i++) {
    const d = (toX(U.X[i]) - mx) ** 2 + (toY(U.Y[i]) - my) ** 2;
    if (d < bd) [bd, best] = [d, i];
  }
  return best;
}

function bindPlot() {
  const cv = U.canvas, tip = $('#tooltip');
  let drag = null;
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015));
  }, {passive: false});
  cv.addEventListener('pointerdown', (e) => {
    drag = {x: e.clientX, y: e.clientY, moved: false};
    cv.setPointerCapture(e.pointerId);
  });
  cv.addEventListener('pointermove', (e) => {
    if (!drag || !U.view) return hoverAt(e.offsetX, e.offsetY);
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) <= 4) return;  // still a click
    drag = {x: e.clientX, y: e.clientY, moved: true};
    U.view.cx -= dx / U.view.s;
    U.view.cy += dy / U.view.s;
    tip.hidden = true;
    redraw();
  });
  cv.addEventListener('pointerup', (e) => {
    if (drag && !drag.moved) select(pick(e.offsetX, e.offsetY));
    drag = null;
  });
  cv.addEventListener('pointerleave', () => { if (!drag) { U.hover = -1; tip.hidden = true; redraw(); } });
  const zoomBy = (f) => () => zoomAt(U.W / 2, U.H / 2, f);
  $('#zoom-in').addEventListener('click', zoomBy(1.6));
  $('#zoom-out').addEventListener('click', zoomBy(1 / 1.6));
  $('#zoom-reset').addEventListener('click', () => { if (U.pts.length) { fitView(); redraw(); } });
}

function hoverAt(mx, my) {
  const i = pick(mx, my);
  if (i !== U.hover) { U.hover = i; redraw(); }
  if (i >= 0) showTip(i, mx, my); else $('#tooltip').hidden = true;
}

function showTip(i, mx, my) {
  const p = U.pts[i], c = CB.cols.get(CB.drawn), tip = $('#tooltip'), cv = $('canvas', tip), cx = cv.getContext('2d');
  cx.fillStyle = WELL;
  cx.fillRect(0, 0, cv.width, cv.height);
  cx.imageSmoothingQuality = 'high';
  blit(cx, p.sprite_idx, 0, 0, cv.width);
  const [value, unit] = c ? valueText(c, column(CB.drawn)[i]) : ['—', ''];
  const lines = [`VIS ${fmt(p.mag_vis)} · VIS−H ${fmt(p.color_vis_h)}`,
    `Sérsic n ${p.morph ? `${fmt(p.sersic_n)} ours · ` : ''}${fmt(p.mer_n)} Q1`,
    `Zoobot featured ${fmt(p.zoobot_featured)}`];
  const hint = p.morph ? 'Morphology sample · click for fits'
    : p.resolved === false ? 'Point-like control · click for details' : 'Click for details';
  $('.tt-text', tip).replaceChildren(
    h('div', {class: 'tt-val'}, h('i', {class: 'key', style: `background:${U.bins[i] < 0 ? NONE : U.binColors[U.bins[i]]}`}),
      h('strong', {}, value), unit && h('span', {}, unit)),
    h('div', {class: 'tt-col muted'}, c ? c.label : ''),
    ...lines.map((t) => h('div', {class: 'muted'}, t)), h('div', {class: 'tt-hint'}, hint));
  tip.hidden = false;
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  tip.style.left = `${mx + 18 + tw > U.W ? mx - 18 - tw : mx + 18}px`;
  tip.style.top = `${Math.max(6, Math.min(U.H - th - 6, my - th / 2))}px`;
}

// ---------- object panel ----------
function select(i) {
  U.sel = i;
  redraw();
  if (i < 0) $('#panel').replaceChildren(U.help); else openPanel(i);
}

const dl = (pairs) => h('dl', {class: 'facts'}, pairs.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
const chip = (text, ok, title) => h('span', {class: `chip ${ok ? 'ok' : 'warn'}`, title},
  h('i', {'aria-hidden': 'true'}, ok ? '✓' : '!'), text);

async function openPanel(i) {
  const p = U.pts[i], panel = $('#panel'), kind = p.resolved === false ? 'Point-like control' : 'Galaxy';
  const sprite = h('canvas', {width: 88, height: 88, class: 'sprite', role: 'img', 'aria-label': `Thumbnail of ${p.id}`});
  blit(sprite.getContext('2d'), p.sprite_idx, 0, 0, 88);
  // z: a spec-z only where it agrees with the photo-z (the exporter decides), else the photo-z
  const observe = observeLink({ra: p.ra, dec: p.dec, name: `${kind} ${p.id}`, id: p.id, z: p.z, zkind: p.zkind,
    mags: p.mags, src: 'hive-umap'});
  panel.replaceChildren(h('div', {class: 'p-head'}, sprite,
    h('div', {class: 'p-title'}, h('h2', {}, kind),
      h('div', {class: 'mono small'}, p.id),
      h('div', {class: 'muted small'}, `RA ${fmt(p.ra, 5)}°, Dec ${fmt(p.dec, 5)}°`),
      observe && h('div', {class: 'small'}, observe)),
    h('button', {type: 'button', class: 'ghost close', 'aria-label': 'Close details', onclick: () => select(-1)}, '×')));
  if (!p.morph) {
    return panel.append(dl([['VIS magnitude', fmt(p.mag_vis)], ['VIS − H', fmt(p.color_vis_h)],
      ['Sérsic n (Euclid Q1)', fmt(p.mer_n)], ['Zoobot featured fraction', fmt(p.zoobot_featured)]]),
    h('p', {class: 'muted'}, p.resolved === false
      ? 'A point-like control object, included to test that the UMAP separates unresolved sources from galaxies.'
        + ' It has no morphology fits.'
      : 'Not in the morphology sample, so there are no fits for this object.'));
  }
  const note = h('p', {class: 'muted'}, 'Loading fits…');
  panel.append(note);
  try {
    const obj = await getJSON(`objects/${encodeURIComponent(p.id)}.json`), img = await loadImage(DATA + obj.image.src);
    if (U.sel === i) note.replaceWith(...objectViews(obj, img));
  } catch (e) {
    if (U.sel === i) note.textContent = 'Could not load the fits for this object.';
  }
}

function objectViews(obj, img) {
  const {pixscale_arcsec: px, resid_sigma: s, tiles} = obj.image, f = obj.fit, out = [];
  const tile = (t) => {
    const c = h('canvas', {width: t.w, height: t.h, role: 'img', 'aria-label': t.label});
    c.getContext('2d').drawImage(img, t.x, t.y, t.w, t.h, 0, 0, t.w, t.h);
    return h('figure', {}, c, h('figcaption', {}, t.label));
  };
  const section = (group, title, note, cls) => {
    const ts = tiles.filter((t) => t.group === group);
    if (!ts.length) return;
    out.push(h('h3', {}, title, h('span', {class: 'muted'}, `${(ts[0].w * px).toFixed(1)}″ · ${note}`)),
      h('div', {class: `tiles ${cls}`}, ts.map(tile)));
  };
  section('bands', 'Bands', 'own stretch per band', 'four');
  section('fit', 'VIS Sérsic fit', 'data and model share a stretch', 'three');
  if (tiles.some((t) => t.key === 'resid')) {
    out.push(h('div', {class: 'resid-legend', title: 'Residual = data − model, in units of the background noise σ'},
      scaleLegend(RESID, [`−${s}σ`, '0', `+${s}σ`], ['model brighter', 'data brighter'])));
  }
  // the non-parametric statistics and their flag: statmorph's in the first runs, ehive.nonparam's since
  const flagName = f.flag_by === 'nonparam' ? 'non-parametric flag' : 'statmorph flag';
  const unmeasured = f.stamp_status && f.stamp_status !== 'ok';  // no usable VIS stamp: nothing was fitted
  const why = {truncated: 'Stamp cut by a mosaic edge: not measured', no_wcs: 'Stamp without a WCS: not measured'};
  out.push(h('div', {class: 'chips'}, unmeasured
    ? chip(why[f.stamp_status] || 'No VIS stamp: not measured', false)
    : [f.converged != null && chip(f.converged ? `Sérsic fit converged · χ²ν ${fmt(f.chi2nu)}` : 'Sérsic fit did not converge',
      f.converged),
    f.flag != null && chip(`${flagName[0].toUpperCase()}${flagName.slice(1)} ${f.flag}`, f.flag === 0, f.error),
    f.segmap && chip(f.segmap === 'mer' ? 'MER segmentation map'
      : `${f.segmap} segmentation, not MER’s${f.deblended === false ? ', not deblended' : ''}`, f.segmap === 'mer'),
    f.stamp_capped && chip('Stamp capped at 600 px: C uses MER’s total flux', false)],
  f.psf_fallback ? chip('PSF borrowed from a neighbouring cell', false) : null), paramTable(obj.params, flagName));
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
      h('div', {class: 'small'}, sparklyObserve(r)), stampNotes(r)]],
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
    sparklyObserve(r)),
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
  $('#cand-sub').replaceChildren(`#${r.rank} in the shortlist`, r.name ? ` · ${r.name}` : '', ' · ', sparklyObserve(r));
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
  const key = (cls) => svg('svg', {class: 'key-circle', viewBox: '0 0 12 12', 'aria-hidden': 'true'},
    svg('circle', {cx: 6, cy: 6, r: 4.5, class: cls}));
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
for (const t of ['umap', 'sparkly']) $(`#tab-${t}`).addEventListener('click', () => showTab(t));
$('.tabs').addEventListener('keydown', (e) => {  // arrow keys move between the two tabs
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const next = $('#tab-umap').getAttribute('aria-selected') === 'true' ? 'sparkly' : 'umap';
  showTab(next);
  $(`#tab-${next}`).focus();
});
showTab(location.hash === '#sparkly' ? 'sparkly' : 'umap');
getJSON('meta.json').then((m) => {
  $('#export-info').textContent = m.exported ? `Data exported ${m.exported.slice(0, 10)}` : '';
}).catch(() => {});
initUmap();
initSparkly();
window.ehiveDebug = {U, S, CB, toX, toY, mosaic, colourBy, column, draw, fingerprint, observeUrl};  // for browser checks
