// e-hive sky map: the Euclid Q1 mosaics, as the HiPS tiles CDS serves, with the e-hive catalogues on top. A FitsMap-
// style page: sky.html?ra=<deg>&dec=<deg>&zoom=<n>[&id=<id>][&layer=<key>] opens a view, the address bar follows
// the map, and a click on a marker opens its catalogue information. Drawn with Aladin Lite (vendored, LGPL-3.0;
// vendor/aladin-lite/SOURCE.txt). Nothing is downloaded or stored by the site: the browser fetches the tiles of
// the sky in view from CDS. Our own files come from data/, written by scripts/export_viz.py.
import A from '../vendor/aladin-lite/aladin.js';
import {parseCoords, formatRa, formatDec, resolveName} from '../observe/resolver.js';

const DATA = 'data/';
const CDS = 'https://alasky.cds.unistra.fr/Euclid/Q1/';
// The image layers: CDS's public HiPS of the Euclid Q1 mosaics (MocServer records, checked 2026-12-11).
// px: the tiles' finest pixel, arcsec (HiPS order 13 for VIS and the colours, 11 for NISP).
export const LAYERS = [
  {key: 'color', name: 'Colour (H, Y, VIS)', url: `${CDS}CDS_P_Euclid_Q1_color`, px: 0.05, colour: true,
    note: 'R = NISP H, G = NISP Y, B = VIS'},
  {key: 'azulero', name: 'Colour (Azulero)', url: `${CDS}CDS_P_Euclid_Q1_color-azulero`, px: 0.05, colour: true,
    note: 'VIS and NISP, processed with Azulero'},
  {key: 'vis', name: 'VIS', url: `${CDS}CDS_P_Euclid_Q1_VIS`, px: 0.05, note: 'Optical, 0.55–0.9 µm'},
  {key: 'y', name: 'NISP Y', url: `${CDS}CDS_P_Euclid_Q1_NISP.Y`, px: 0.2, note: '0.95–1.2 µm'},
  {key: 'j', name: 'NISP J', url: `${CDS}CDS_P_Euclid_Q1_NISP.J`, px: 0.2, note: '1.2–1.5 µm'},
  {key: 'h', name: 'NISP H', url: `${CDS}CDS_P_Euclid_Q1_NISP.H`, px: 0.2, note: '1.5–2.0 µm'},
];

// ---------- zoom: FitsMap-style levels, each twice as close as the last ----------
// zoom n shows 0.05 x 2^(10 - n) arcsec per screen pixel, so 10 is the VIS tiles' own pixel (HiPS order 13) and
// the level does not depend on the window. Aladin's field of view (getFov()[0]) spans the map's width.
export const ZOOM = {ref: 10, refArcsec: 0.05, min: 0, max: 14, object: 11, start: 4};
export const arcsecPerPx = (zoom) => ZOOM.refArcsec * 2 ** (ZOOM.ref - zoom);
const span = () => MAP.clientWidth || 1;
export const fovForZoom = (zoom, px = span()) => (arcsecPerPx(zoom) * px) / 3600;
export const zoomForFov = (fov, px = span()) => ZOOM.ref - Math.log2((fov * 3600) / (px * ZOOM.refArcsec));

// ---------- marker styles: thin rings in the house palette, no fills (style.css holds the palette) ----------
const css = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const COL = {galaxy: css('--accent-ring-dark', '#e58b72'), control: css('--good', '#5fa583'),
  lens: css('--warn', '#c2922b'), clumpClean: css('--good', '#5fa583'), clumpContam: css('--accent', '#c4573d'),
  sel: '#fbf9f4', search: '#fbf9f4', halo: 'rgba(20, 18, 16, 0.55)'};
// A galaxy's ring: the MER ellipse at ELLIPSE_K x its semi-major axis (SourceXtractor's second-moment A, in MER
// pixels of 0.1 arcsec), b/a = 1 - ellipticity, at its position angle (east of north; checked against the
// light of 40 elongated galaxies in CDS cut-outs, median offset 0.6 deg). 3 A reaches about the visible edge.
const ELLIPSE_K = 3, MER_PX = 0.1;
const MIN_R = 3.5, LINE = 1.5;  // px: the smallest ring drawn, and its line
const CLUMP_R = 0.25;  // arcsec, as the candidate panel draws them
const CLUMP_ZOOM = 9;  // clumps show from this zoom in (0.1 arcsec per pixel)
const STAMP_ZOOM = 7;  // lens stamps are placed on the sky from this zoom in

// ---------- page state ----------
const MAP = document.getElementById('sky');
const S = {al: null, layer: LAYERS[0], recs: [], byId: new Map(), cats: {}, sel: null, search: null,
  on: {galaxy: true, control: true, lens: true, stamps: true, clump: true}, ellipses: true,
  shape: null, phz: null, sprites: null, sheets: new Map(), stamps: new Map(), tiles: null, urlTimer: 0,
  ready: false, draws: 0, drawMs: 0, lenses: [], pts: []};

// ---------- helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
function h(tag, attrs = {}, ...kids) {  // tiny DOM builder, as in app.js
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
const getJSON = (path) => fetch(DATA + path).then((r) => {
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), {status: r.status});
  return r.json();
});
function fingerprint(ids) {  // 32-bit FNV-1a of the ids joined by commas, as scripts/export_viz.py writes it
  let x = 0x811c9dc5;
  for (const b of new TextEncoder().encode(ids.join(','))) x = Math.imul(x ^ b, 0x01000193) >>> 0;
  return x.toString(16).padStart(8, '0');
}
const deg = Math.PI / 180;
function angDist(ra1, de1, ra2, de2) {  // degrees
  const s = Math.sin((de2 - de1) * deg / 2) ** 2 + Math.cos(de1 * deg) * Math.cos(de2 * deg) * Math.sin((ra2 - ra1) * deg / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(s))) / deg;
}

// ---------- icons: the house style (24 px grid, 1.5 px stroke, round caps and joins, currentColor) ----------
export const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>',
  layers: '<path d="M12 4l8.5 4.5L12 13 3.5 8.5z"/><path d="M3.5 12.5L12 17l8.5-4.5"/><path d="M3.5 16.5L12 21l8.5-4.5"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><circle cx="12" cy="7.8" r="0.9" class="f"/>',
  map: '<path d="M4 4v16h16"/><circle cx="9" cy="14.5" r="1.6" class="f"/><circle cx="13" cy="10" r="1.6" class="f"/>'
    + '<circle cx="17.5" cy="12.5" r="1.6" class="f"/><circle cx="16" cy="6.5" r="1.6" class="f"/>',
  scope: '<path d="M4.5 12.5l11.5-5 1.6 3.6-11.5 5z"/><path d="M16 7.5l2.6-1.1 1.6 3.6-2.6 1.1"/>'
    + '<path d="M11.2 14.1 8 20.5M12.6 13.5l3.4 7"/>',
  chart: '<path d="M4 20V5M4 20h16"/><path d="M8 20v-6M12 20V9M16 20v-9"/>',
  sky: '<circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="3.6" ry="8"/><path d="M4 12h16"/>',
  explorer: '<circle cx="7" cy="15" r="2.2" class="f"/><circle cx="12.5" cy="9" r="2.2" class="f"/>'
    + '<circle cx="17" cy="15.5" r="2.2" class="f"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="8" ry="4.5" transform="rotate(-30 12 12)"/>',
  ring: '<circle cx="12" cy="12" r="6"/>',
  dashed: '<circle cx="12" cy="12" r="6" stroke-dasharray="3 2.6"/>',
  stamp: '<rect x="5" y="5" width="14" height="14" rx="1.5"/><path d="M8.5 15.5c2-4 5-4 7 0"/>',
};
export function icon(name, cls = 'icon') {
  const t = document.createElement('template');
  t.innerHTML = `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" `
    + `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
  for (const f of t.content.querySelectorAll('.f')) Object.assign(f.style, {fill: 'currentColor', stroke: 'none'});
  return t.content.firstChild;
}

// ---------- the URL: sky.html?ra=&dec=&zoom=&id=&layer= ----------
function readUrl() {
  const q = new URLSearchParams(location.search), num = (k) => (q.has(k) && q.get(k).trim() !== '' ? Number(q.get(k)) : NaN);
  const ra = num('ra'), dec = num('dec'), zoom = num('zoom');
  const pos = Number.isFinite(ra) && Number.isFinite(dec) && dec >= -90 && dec <= 90;
  return {ra: pos ? ((ra % 360) + 360) % 360 : null, dec: pos ? dec : null,
    zoom: Number.isFinite(zoom) ? Math.min(ZOOM.max, Math.max(ZOOM.min, zoom)) : null,
    id: q.get('id') || null, layer: LAYERS.find((l) => l.key === (q.get('layer') || '').toLowerCase()) || null,
    bad: [...(q.has('ra') || q.has('dec') ? (pos ? [] : ['ra/dec']) : []),
      ...(q.has('zoom') && !Number.isFinite(zoom) ? ['zoom'] : []),
      ...(q.has('layer') && !LAYERS.some((l) => l.key === (q.get('layer') || '').toLowerCase()) ? ['layer'] : [])]};
}
const round = (x, d) => String(Number(x.toFixed(d)));
function urlNow() {
  const [ra, dec] = S.al.getRaDec(), q = new URLSearchParams();
  q.set('ra', round(((ra % 360) + 360) % 360, 7));
  q.set('dec', round(dec, 7));
  q.set('zoom', round(zoomNow(), 2));
  if (S.sel) q.set('id', S.sel.id);
  if (S.layer !== LAYERS[0]) q.set('layer', S.layer.key);
  return `?${q}`;
}
function writeUrl(now = false) {  // replaceState, at most every 250 ms (browsers throttle a faster stream)
  clearTimeout(S.urlTimer);
  const go = () => { S.urlTimer = 0; if (S.al) history.replaceState(null, '', urlNow()); };
  if (now) go(); else S.urlTimer = setTimeout(go, 250);
}

// ---------- the view ----------
const zoomNow = () => zoomForFov(S.al.getFov()[0]);  // getFov(): [across, down], degrees
function setZoom(z) {
  S.al.setFoV(fovForZoom(Math.min(ZOOM.max, Math.max(ZOOM.min, z))));
  afterView();
}
function goTo(ra, dec, zoom) {
  S.al.gotoRaDec(ra, dec);
  if (zoom != null) S.al.setFoV(fovForZoom(zoom));
  afterView();
}
function afterView() {  // after any move: scale bar, popup, clumps, lens stamps, URL
  const z = zoomNow();
  MINR = Math.min(MIN_R, Math.max(2, 2 + (z - 4) * 0.5));
  scaleBar(z);
  placePopup();
  if (S.cats.clump) (S.on.clump && z >= CLUMP_ZOOM ? S.cats.clump.show() : S.cats.clump.hide());
  stampsInView(z);
  $('#layer-name').textContent = `${S.layer.name}${S.stamps.size ? ' + our lens stamps' : ''} · zoom ${round(z, 1)}`;
  if (!S.cursor) {  // until the pointer moves over the map: the centre
    const [ra, dec] = S.al.getRaDec();
    $('#cursor-coo').textContent = `Centre RA ${fmt(ra, 5)}°, Dec ${fmt(dec, 5)}° · ${sexa(ra, dec)}`;
  }
  writeUrl();
}

function scaleBar(z) {  // a bar of a round angle, 60 to 150 px long
  const a = arcsecPerPx(z), want = 100 * a, steps = [];
  for (const u of [1 / 100, 1 / 10, 1, 60, 3600]) for (const m of [1, 2, 5]) steps.push(u * m);
  steps.push(2 * 3600, 5 * 3600, 10 * 3600);
  const len = steps.reduce((b, s) => (Math.abs(Math.log(s / want)) < Math.abs(Math.log(b / want)) ? s : b), steps[0]);
  const label = len >= 3600 ? `${round(len / 3600, 2)}°` : len >= 60 ? `${round(len / 60, 2)}′` : `${round(len, 2)}″`;
  const bar = $('#scalebar');
  $('i', bar).style.width = `${(len / a).toFixed(1)}px`;
  $('span', bar).textContent = label;
  bar.dataset.arcsec = String(len);
}

// ---------- image layers ----------
function hipsLayer(l) {
  return A.HiPS(l.url, {name: l.name, imgFormat: 'png'});
}
function setLayer(l, {probe = true} = {}) {
  S.layer = l;
  S.al.setBaseImageLayer(hipsLayer(l));
  for (const b of document.querySelectorAll('#layer-list [role="radio"]')) {
    b.setAttribute('aria-checked', String(b.dataset.key === l.key));
    b.tabIndex = b.dataset.key === l.key ? 0 : -1;
  }
  restamp();
  afterView();
  if (probe) probeTiles();
}
// Can the tiles be reached? The layer's properties file is a few hundred bytes from the same host as the tiles;
// if it fails, the page says so plainly and the markers stay, on a blank ground.
async function probeTiles() {
  const l = S.layer;
  // CDS drops the odd request (HTTP/2 resets), so one failure is not "offline": three tries, 1 s and 3 s apart.
  for (const wait of [0, 1000, 3000]) {
    if (wait) await new Promise((res) => setTimeout(res, wait));
    if (l !== S.layer) return;
    try {
      const r = await fetch(`${l.url}/properties`, {cache: 'no-cache'});
      S.tiles = r.ok;
    } catch (e) {
      S.tiles = false;
    }
    if (S.tiles) break;
  }
  if (l !== S.layer || (S.tiles && $('#sky-note').dataset.kind !== 'offline')) return;  // keeps other notes
  note(S.tiles ? '' : 'The sky images could not be loaded: CDS (alasky.cds.unistra.fr) cannot be reached, perhaps '
    + 'because this computer is offline. The catalogue markers are drawn on a blank ground; the images come back '
    + 'once the connection does.', 'offline');
}
function note(text, kind = '') {
  const el = $('#sky-note');
  el.textContent = text;
  el.hidden = !text;
  el.dataset.kind = kind;
}

// ---------- the records: one per marker ----------
// kind galaxy | control (the UMAP sample), lens (the sparkly list), clump (the clump finder's VIS clumps)
function buildRecords(pts, lenses) {
  const recs = [];
  pts.forEach((p, i) => {
    if (p.ra == null || p.dec == null) return;
    recs.push({kind: p.resolved === false ? 'control' : 'galaxy', id: p.id, ra: p.ra, dec: p.dec, i, p});
  });
  for (const r of lenses) {
    if (r.ra == null || r.dec == null) continue;
    recs.push({kind: 'lens', id: r.uid, ra: r.ra, dec: r.dec, r});
    for (const c of r.clumps || []) {
      recs.push({kind: 'clump', id: `${r.uid}/clump-${c.id}`, ra: c.ra, dec: c.dec, c, r});
    }
  }
  recs.forEach((rec, k) => { rec.k = k; S.byId.set(rec.id, rec); });
  return recs;
}
// MER shape: ELLIPSE_K x the semi-major axis, in degrees; b/a; PA east of north (deg). null: draw a circle.
function shapeOf(rec) {
  const sh = S.shape;
  if (!sh || rec.i == null) return null;
  const a = sh.a[rec.i], e = sh.e[rec.i], pa = sh.pa[rec.i];
  if (!(a > 0) || !(e >= 0 && e < 1) || !Number.isFinite(pa)) return null;
  return {a: (ELLIPSE_K * a * MER_PX) / 3600, q: 1 - e, pa};
}

// ---------- drawing: one custom shape per catalogue, on Aladin's catalogue canvas ----------
// Screen pixels per degree, from the view: getFov()[0] spans the map's width. (Aladin's getViewParams, handed to
// the shape functions, divides by the height in a portrait window, 1.2 times too large at 800 x 950: not used.)
const pxPerDegNow = () => span() / S.al.getFov()[0];
// The shapes ask for it once per marker (10,500 with the 10k run): read it once per drawing pass, which Aladin
// runs synchronously, and forget it as soon as the pass ends (a microtask), so the next pass reads it afresh
let pxPerDegPass = null;
const pxPerDeg = () => {
  if (pxPerDegPass == null) {
    pxPerDegPass = pxPerDegNow();
    queueMicrotask(() => { pxPerDegPass = null; });
  }
  return pxPerDegPass;
};
// The smallest ring: 2 px across the whole field (thousands of markers), 3.5 px from zoom 7 in
let MINR = MIN_R;
const minR = () => MINR;
const lensRadius = (rec, k) => {
  const te = rec.r.theta_e;
  return Math.max(minR() + 3, ((Number.isFinite(te) && te > 0 ? 1.5 * te : 2.5) / 3600) * k);
};
function ring(ctx, x, y, r, colour, {dash = null, width = LINE, sel = false} = {}) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 2 * Math.PI);
  stroke(ctx, colour, dash, width, sel);
}
function stroke(ctx, colour, dash, width, sel) {
  if (sel) {  // the selected marker: a dark halo under an off-white ring
    ctx.setLineDash([]);
    ctx.lineWidth = width + 3;
    ctx.strokeStyle = COL.halo;
    ctx.stroke();
    ctx.lineWidth = width + 1;
    ctx.strokeStyle = COL.sel;
  } else {
    ctx.lineWidth = width;
    ctx.strokeStyle = colour;
  }
  ctx.setLineDash(dash && !sel ? dash : []);
  ctx.stroke();
}
function timed(fn) {  // counts the time spent drawing markers, for the browser checks and the report
  return (s, ctx, vp) => {
    const t0 = performance.now();
    fn(s, ctx, vp);
    S.drawMs += performance.now() - t0;
    S.draws++;
  };
}
const drawGalaxy = timed((s, ctx, vp) => {
  const rec = S.recs[s.data.k], sel = S.sel === rec, colour = rec.kind === 'control' ? COL.control : COL.galaxy;
  const sh = S.ellipses ? shapeOf(rec) : null, k = pxPerDeg(vp);
  if (!sh || sh.a * k < minR()) return ring(ctx, s.x, s.y, sh ? minR() : minR() + 1.5, colour, {sel});
  // north up, east left: a position angle p points to (-sin p, -cos p) on the canvas
  const a = sh.a * k, b = Math.max(1, a * sh.q), rot = Math.atan2(-Math.cos(sh.pa * deg), -Math.sin(sh.pa * deg));
  ctx.beginPath();
  ctx.ellipse(s.x, s.y, a, b, rot, 0, 2 * Math.PI);
  stroke(ctx, colour, null, LINE, sel);
});
const drawControl = timed((s, ctx, vp) => {  // point-like controls: a circle at the PSF scale
  const rec = S.recs[s.data.k];
  ring(ctx, s.x, s.y, Math.max(minR() + 1.5, (0.6 / 3600) * pxPerDeg(vp)), COL.control, {sel: S.sel === rec});
});
const drawLens = timed((s, ctx, vp) => {  // a circle of 1.5 Einstein radii (2.5 arcsec without one)
  const rec = S.recs[s.data.k];
  ring(ctx, s.x, s.y, lensRadius(rec, pxPerDeg(vp)), COL.lens, {sel: S.sel === rec, width: 2});
});
const drawClump = timed((s, ctx, vp) => {
  const rec = S.recs[s.data.k], clean = rec.c.clean;
  ring(ctx, s.x, s.y, Math.max(minR(), (CLUMP_R / 3600) * pxPerDeg(vp)), clean ? COL.clumpClean : COL.clumpContam,
    {dash: clean ? null : [3, 2.5], sel: S.sel === rec});
});
function drawSearch(s, ctx) {  // a searched position: a small open cross
  ctx.beginPath();
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    ctx.moveTo(s.x + dx * 5, s.y + dy * 5);
    ctx.lineTo(s.x + dx * 13, s.y + dy * 13);
  }
  stroke(ctx, COL.search, null, LINE, false);
}

const OVERLAYS = [
  {key: 'galaxy', label: 'UMAP-sample galaxies', icon: 'ellipse', colour: () => COL.galaxy, draw: drawGalaxy,
    desc: 'MER ellipses (3 × the semi-major axis)'},
  {key: 'control', label: 'Point-like controls', icon: 'ring', colour: () => COL.control, draw: drawControl,
    desc: 'circles'},
  {key: 'lens', label: 'Sparkly lens candidates', icon: 'ring', colour: () => COL.lens, draw: drawLens,
    desc: 'circles of 1.5 θE'},
  {key: 'stamps', label: 'Lens stamps (Euclid DR1)', icon: 'stamp', colour: () => '#d8d0c0', desc: 'our 20″ cut-outs, on the sky by their WCS'},
  {key: 'clump', label: 'VIS clumps of the lenses', icon: 'ring', colour: () => COL.clumpClean, draw: drawClump,
    desc: `0.25″ circles from zoom ${CLUMP_ZOOM}; dashed: possible contaminant`},
];

function addCatalogs() {
  for (const o of OVERLAYS) {
    if (!o.draw) continue;
    const cat = A.catalog({name: o.label, shape: o.draw, sourceSize: 18, color: o.colour()});
    S.al.addCatalog(cat);
    const recs = S.recs.filter((r) => (o.key === 'galaxy' ? r.kind === 'galaxy' : r.kind === o.key));
    cat.addSources(recs.map((r) => A.source(r.ra, r.dec, {k: r.k})));
    S.cats[o.key] = cat;
    o.n = recs.length;
  }
  S.cats.search = A.catalog({name: 'Search', shape: drawSearch, sourceSize: 26});
  S.al.addCatalog(S.cats.search);
}
function redrawMarkers() {
  for (const c of Object.values(S.cats)) c.reportChange();
}

// ---------- picking: our own, so a click inside a large ellipse finds its galaxy ----------
// Aladin gives each drawn source its screen position (x, y); the nearest marker under the pointer wins, clumps
// and lenses before galaxies.
function pick(x, y) {
  const order = ['clump', 'lens', 'control', 'galaxy'];
  for (const key of order) {
    const cat = S.cats[key];
    if (!cat || !cat.isShowing || !S.on[key]) continue;
    let best = null, bd = Infinity;
    for (const s of cat.getSources()) {
      if (!(s.x >= -50 && s.y >= -50 && s.x <= MAP.clientWidth + 50 && s.y <= MAP.clientHeight + 50)) continue;
      const d = Math.hypot(s.x - x, s.y - y);
      if (d >= bd || d > 60) continue;
      if (d <= 12 || inside(S.recs[s.data.k], s, x, y)) [best, bd] = [s, d];
    }
    if (best) return S.recs[best.data.k];
  }
  return null;
}
function inside(rec, s, x, y) {  // within the drawn ellipse or circle
  const k = pxPerDegNow();
  if (rec.kind === 'galaxy' && S.ellipses) {
    const sh = shapeOf(rec);
    if (!sh || sh.a * k < minR()) return false;
    const a = sh.a * k, b = Math.max(1, a * sh.q), t = Math.atan2(-Math.cos(sh.pa * deg), -Math.sin(sh.pa * deg));
    const dx = x - s.x, dy = y - s.y, u = dx * Math.cos(t) + dy * Math.sin(t), v = -dx * Math.sin(t) + dy * Math.cos(t);
    return (u / a) ** 2 + (v / b) ** 2 <= 1;
  }
  if (rec.kind === 'lens') return Math.hypot(x - s.x, y - s.y) <= lensRadius(rec, k);
  return false;
}

// ---------- the popup: catalogue information, crucial numbers first, details behind "more" ----------
const KIND_NAME = {galaxy: 'Galaxy', control: 'Point-like control', lens: 'Lens candidate', clump: 'VIS clump'};
function select(rec, {centre = false} = {}) {
  S.sel = rec;
  redrawMarkers();
  if (!rec) {
    $('#popup').hidden = true;
    writeUrl();
    return;
  }
  if (centre) S.al.gotoRaDec(rec.ra, rec.dec);
  if (rec.kind === 'clump' && S.on.clump && zoomNow() < CLUMP_ZOOM) setZoom(CLUMP_ZOOM + 1);
  if (S.on[rec.kind] === false) toggleOverlay(rec.kind, true);
  renderPopup(rec);
  if (narrow()) {  // the popup is a sheet over the lower part: put the object in the middle of what is left
    S.al.gotoRaDec(rec.ra, rec.dec);
    const c = S.al.pix2world(MAP.clientWidth / 2, MAP.clientHeight / 2 + $('#popup').offsetHeight / 2);
    if (c) S.al.gotoRaDec(c[0], c[1]);
  }
  afterView();
}
const narrow = () => matchMedia('(max-width: 640px)').matches;

function keyNumbers(pairs) {
  return h('div', {class: 'pk-nums'}, pairs.map(([k, v]) => h('div', {class: 'pk-num'}, h('b', {}, v), h('span', {}, k))));
}
function facts(rows) {
  return h('dl', {class: 'pk-facts'}, rows.filter(Boolean).map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
}
const sexa = (ra, dec) => `${formatRa(ra)} ${formatDec(dec)}`;

function observeTarget(rec) {  // the planner's parameters, exactly as the explorer sends them (links.js)
  if (rec.kind === 'lens' || rec.kind === 'clump') {
    const r = rec.r;
    return {ra: r.ra, dec: r.dec, name: r.uid, id: r.uid, z: r.lens_z, zkind: 'lens',
      mags: {VIS: r.arc_mag_vis, H: r.arc_mag_h}, src: 'hive-sparkly'};
  }
  const p = rec.p;
  return {ra: p.ra, dec: p.dec, name: `${KIND_NAME[rec.kind]} ${p.id}`, id: p.id, z: p.z, zkind: p.zkind,
    mags: p.mags, src: 'hive-umap'};
}

function renderPopup(rec) {
  const pop = $('#popup'), kind = KIND_NAME[rec.kind];
  const explorerId = rec.kind === 'clump' ? rec.r.uid : rec.id;
  const head = h('div', {class: 'pk-head'},
    h('p', {class: 'pk-label'}, 'Catalog information'),
    h('button', {type: 'button', class: 'pk-close', 'aria-label': 'Close', title: 'Close (Esc)',
      onclick: () => select(null)}, icon('close')));
  const thumb = h('div', {class: 'pk-thumb'});
  const title = h('div', {class: 'pk-title'},
    h('h2', {id: 'popup-title'}, kind),
    h('div', {class: 'mono pk-id'}, rec.kind === 'clump' ? `${rec.r.uid} · clump ${rec.c.id}` : rec.id),
    h('div', {class: 'pk-pos'}, `RA ${fmt(rec.ra, 6)}°, Dec ${fmt(rec.dec, 6)}°`),
    h('div', {class: 'pk-pos muted'}, sexa(rec.ra, rec.dec)));
  let nums, extra, more;
  if (rec.kind === 'galaxy' || rec.kind === 'control') {
    const p = rec.p;
    // the four key numbers the explorer's object panel shows first
    nums = keyNumbers(p.morph
      ? [['VIS magnitude', fmt(p.mag_vis)], ['VIS − H', fmt(p.color_vis_h)], ['Sérsic n (ours)', fmt(p.sersic_n)],
        ['Gini (ours)', fmt(p.gini, 3)]]
      : [['VIS magnitude', fmt(p.mag_vis)], ['VIS − H', fmt(p.color_vis_h)],
        ['Sérsic n (Euclid Q1)', fmt(p.mer_n)], ['Zoobot featured fraction', fmt(p.zoobot_featured)]]);
    const phz = S.phz ? S.phz[rec.i] : p.zkind === 'phot' ? p.z : null;
    extra = h('p', {class: 'pk-z'}, h('span', {class: 'muted'}, 'Photo-z '), h('b', {}, fmt(phz)),
      p.zkind === 'spec' ? h('span', {class: 'muted'}, ` · spec-z ${fmt(p.z, 3)} (agrees)`) : null);
    spriteThumb(thumb, p);
    const sh = shapeOf(rec), mags = p.mags || {};
    more = facts([
      ['Magnitudes (AB, 2×FWHM)', ['VIS', 'Y', 'J', 'H'].filter((b) => mags[b] != null).map((b) => `${b} ${fmt(mags[b])}`).join(' · ') || '—'],
      ['Redshift sent to the planner', p.z == null ? 'none' : `${fmt(p.z, 3)} (${p.zkind === 'spec' ? 'NISP spec-z' : 'photo-z'})`],
      sh ? ['MER shape', `A ${fmt(sh.a * 3600 / ELLIPSE_K, 2)}″ · b/a ${fmt(sh.q)} · PA ${fmt(sh.pa, 0)}°`] : null,
      ['Sérsic n (Euclid Q1)', fmt(p.mer_n)],
      p.morph ? ['Gini, M20 (ours)', `${fmt(p.gini, 3)}, ${fmt(p.m20)}`] : null,
      ['Zoobot featured fraction', fmt(p.zoobot_featured)],
      ['Morphology sample', p.morph ? 'yes: our Sérsic and non-parametric fits' : 'no'],
    ]);
  } else {
    const r = rec.r;
    nums = keyNumbers([['μ', fmt(r.mu, 1)], ['θE', `${fmt(r.theta_e)}″`], ['Arc VIS', fmt(r.arc_mag_vis)],
      ['Lens z', `${fmt(r.lens_z)}${r.lens_z_spec ? ' spec' : ''}`]]);
    const bad = (r.clumps || []).filter((c) => !c.clean).length;
    extra = rec.kind === 'clump'
      ? h('p', {class: 'pk-z'}, h('b', {}, rec.c.clean ? 'Clean clump' : 'Possible contaminant'),
        h('span', {class: 'muted'}, ` · one of ${(r.clumps || []).length} VIS clumps of this lens; automated, not vetted`))
      : h('p', {class: 'pk-z'}, h('span', {class: 'muted'}, 'VIS clumps '), h('b', {}, String(r.n_clumps_vis ?? '—')),
        h('span', {class: 'muted'}, r.sparkle_rank != null ? ` · clump rank ${r.sparkle_rank} (automated, not vetted)` : ''));
    lensThumb(thumb, r);
    more = facts([
      r.name ? ['Name', r.name] : null,
      ['Shortlist rank', `#${r.rank}`],
      ['Model clumps (ECLIPSE)', String(r.n_clumps ?? '—')],
      ['VIS clumps found, counted', `${r.n_clumps_vis ?? '—'}, ${r.n_rank ?? '—'}${bad ? ` (${bad} possible contaminant${bad > 1 ? 's' : ''})` : ''}`],
      ['Arc H', fmt(r.arc_mag_h)],
      ['Keck max altitude (approx.)', r.keck_max_alt_deg == null ? '—' : `${fmt(r.keck_max_alt_deg, 0)}°`],
      ['JWST window (approx.)', r.jwst_window_days == null ? '—' : `${r.jwst_window_days} d${r.jwst_cvz ? ' (CVZ)' : ''}`],
      ...(r.stamp_notes || []).map((t) => ['Stamp note', t]),
      ['Image here', 'Euclid DR1 stamp (outside the Q1 tiles)'],
    ]);
  }
  const links = h('div', {class: 'pk-links'},
    h('a', {class: 'pk-link', id: 'pk-explorer', href: explorerUrl(explorerId),
      title: 'Open this object in the explorer (UMAP manifold or sparkly-lens panel)'}, icon('explorer'), 'Open in explorer'),
    h('a', {class: 'pk-link', id: 'pk-observe', href: observeUrl(observeTarget(rec)), target: '_blank', rel: 'noopener',
      title: 'Plan follow-up observations (opens the planner in a new tab)'}, icon('scope'), 'Plan follow-up ↗'));
  pop.replaceChildren(head, h('div', {class: 'pk-top'}, thumb, title), nums, extra, links,
    h('details', {class: 'pk-more'}, h('summary', {}, 'More'), more));
  pop.dataset.id = rec.id;
  pop.dataset.kind = rec.kind;
  pop.hidden = false;
  placePopup();
}

// The thumbnail: the explorer's 64 px colour sprite (its sheet loads only now), or the lens's RGB stamp
function spriteThumb(box, p) {
  const m = S.sprites;
  if (!m || p.sprite_idx == null) return box.append(h('span', {class: 'muted small'}, 'no image'));
  const sheet = m.sheets[Math.floor(p.sprite_idx / m.per_sheet)], c = p.sprite_idx % m.per_sheet;
  const cv = h('canvas', {width: 128, height: 128, role: 'img', 'aria-label': `Thumbnail of ${p.id}`});
  box.append(cv);
  let im = S.sheets.get(sheet);
  if (!im) {
    im = new Image();
    im.src = DATA + sheet;
    S.sheets.set(sheet, im);
  }
  const draw = () => {
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(im, (c % m.per_row) * m.tile, Math.floor(c / m.per_row) * m.tile, m.tile, m.tile, 0, 0, 128, 128);
  };
  if (im.complete && im.naturalWidth) draw(); else im.addEventListener('load', draw, {once: true});
}
function lensThumb(box, r) {
  const src = r.rgb || r.vis;
  box.append(src ? h('img', {src: DATA + src, alt: `RGB image of ${r.uid}`, decoding: 'async'})
    : h('span', {class: 'muted small'}, 'no image'));
}

// A marker's radius on screen, px (an ellipse's semi-major axis): the popup keeps clear of it
function markerRadius(rec) {
  const k = pxPerDegNow();
  if (rec.kind === 'galaxy') { const sh = S.ellipses ? shapeOf(rec) : null; return sh ? Math.max(minR(), sh.a * k) : minR() + 1.5; }
  if (rec.kind === 'control') return Math.max(minR() + 1.5, (0.6 / 3600) * k);
  if (rec.kind === 'lens') return lensRadius(rec, k);
  return Math.max(minR(), (CLUMP_R / 3600) * k);
}
// The popup sits beside its marker and follows it; on a narrow screen it is a sheet at the bottom (CSS)
function placePopup() {
  const pop = $('#popup');
  if (pop.hidden || !S.sel) return;
  if (narrow()) { pop.style.left = pop.style.top = ''; return; }
  const xy = S.al.world2pix(S.sel.ra, S.sel.dec), W = MAP.clientWidth, H = MAP.clientHeight;
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  if (!xy) { pop.style.left = `${W - pw - 16}px`; pop.style.top = '16px'; return; }
  const [x, y] = xy, gap = 14 + markerRadius(S.sel);
  let left = x + gap, top = Math.max(12, Math.min(H - ph - 40, y - 60));
  if (left + pw > W - 12) left = x - gap - pw;
  if (left < 12) [left, top] = [W - pw - 16, 16];  // no room beside it: the top right corner
  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;
}

// ---------- lens stamps: our Euclid DR1 cut-outs, placed on the sky by their WCS ----------
// The lenses lie outside the Q1 fields, so CDS has no Euclid tiles there; each lens's 20-arcsec stamp (the
// explorer's RGB or VIS image) is drawn as an image layer when the view is near it.
// The export's WCS counts PNG rows from the top (cd2_2 < 0, as the explorer draws its clump circles); Aladin
// reads a PNG's WCS the FITS way, row 1 at the bottom, so the rows are turned over here.
function stampWcs(g) {
  return {NAXIS: 2, NAXIS1: g.w, NAXIS2: g.h, CTYPE1: 'RA---TAN', CTYPE2: 'DEC--TAN', CUNIT1: 'deg', CUNIT2: 'deg',
    CRVAL1: g.crval1, CRVAL2: g.crval2, CRPIX1: g.crpix1, CRPIX2: g.h + 1 - g.crpix2, CD1_1: g.cd1_1, CD1_2: 0,
    CD2_1: 0, CD2_2: -g.cd2_2, RADESYS: 'ICRS'};
}
function stampsInView(z = zoomNow()) {
  if (!S.al) return;
  const want = new Set();
  if (S.on.stamps && z >= STAMP_ZOOM) {
    const [ra, dec] = S.al.getRaDec(), fov = Math.max(...S.al.getFov());
    S.lenses.filter((r) => r.wcs && angDist(ra, dec, r.ra, r.dec) < fov)
      .sort((a, b) => angDist(ra, dec, a.ra, a.dec) - angDist(ra, dec, b.ra, b.dec))
      .slice(0, 4).forEach((r) => want.add(r.uid));
  }
  for (const [uid, name] of S.stamps) if (!want.has(uid)) { S.al.removeImageLayer(name); S.stamps.delete(uid); }
  for (const uid of want) {
    if (S.stamps.has(uid)) continue;
    const r = S.lenses.find((x) => x.uid === uid), kind = S.layer.colour && r.rgb ? 'rgb' : 'vis';
    if (!r[kind] || !r.wcs[kind]) continue;
    const name = `stamp:${uid}`;
    try {
      S.al.setOverlayImageLayer(A.image(DATA + r[kind], {name: `${uid} ${kind.toUpperCase()} stamp`,
        wcs: stampWcs(r.wcs[kind]), imgFormat: 'png'}), name);
      S.stamps.set(uid, name);
    } catch (e) {
      console.warn(`The stamp of ${uid} could not be placed (${e.message || e}).`);
    }
  }
}
function restamp() {  // the layer changed between colour and a single band: swap the stamps
  for (const name of S.stamps.values()) S.al.removeImageLayer(name);
  S.stamps.clear();
}

// ---------- controls ----------
function bindControls() {
  for (const el of document.querySelectorAll('[data-icon]')) el.prepend(icon(el.dataset.icon));
  $('#zoom-in').addEventListener('click', () => setZoom(Math.floor(zoomNow() + 1e-6) + 1));
  $('#zoom-out').addEventListener('click', () => setZoom(Math.ceil(zoomNow() - 1e-6) - 1));
  const pops = [['#btn-search', '#pop-search'], ['#btn-layers', '#pop-layers'], ['#btn-overlays', '#pop-overlays'],
    ['#btn-about', '#pop-about']];
  const closeAll = (except) => {
    for (const [b, p] of pops) {
      if (p === except) continue;
      $(p).hidden = true;
      $(b).setAttribute('aria-expanded', 'false');
    }
  };
  for (const [b, p] of pops) {
    $(b).addEventListener('click', () => {
      const open = $(p).hidden;
      closeAll(p);
      $(p).hidden = !open;
      $(b).setAttribute('aria-expanded', String(open));
      if (open && p === '#pop-search') $('#search-q').focus();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (pops.some(([, p]) => !$(p).hidden)) closeAll(null); else if (S.sel) select(null);
  });
  MAP.addEventListener('pointerdown', () => closeAll(null));

  // layers: one radio list
  $('#layer-list').replaceChildren(...LAYERS.map((l) => h('button', {type: 'button', role: 'radio', class: 'opt',
    'data-key': l.key, 'aria-checked': String(l === S.layer), tabindex: l === S.layer ? 0 : -1,
    onclick: () => setLayer(l)}, h('span', {class: 'radio', 'aria-hidden': 'true'}),
  h('span', {class: 'opt-label'}, l.name, h('span', {class: 'opt-desc muted small'}, `${l.note}; ${l.px}″ pixels`)))));

  // overlays: one checkbox each, with its marker
  $('#overlay-list').replaceChildren(...OVERLAYS.map((o) => h('label', {class: 'opt', 'data-key': o.key},
    h('input', {type: 'checkbox', id: `ov-${o.key}`, checked: S.on[o.key],
      onchange: (e) => toggleOverlay(o.key, e.target.checked)}),
    h('span', {class: 'swatch', style: `color:${o.colour()}`}, icon(o.key === 'clump' ? 'ring' : o.icon)),
    h('span', {class: 'opt-label'}, o.label, o.n != null ? h('span', {class: 'muted small'}, ` · ${o.n.toLocaleString()}`) : null,
      h('span', {class: 'opt-desc muted small'}, o.desc)))));
  $('#opt-grid').addEventListener('change', (e) => S.al.setCooGrid({enabled: e.target.checked, color: '#d8d0c0',
    opacity: 0.45, labelSize: 11, thickness: 1}));
  $('#opt-ellipses').addEventListener('change', (e) => { S.ellipses = e.target.checked; redrawMarkers(); });
  $('#opt-ellipses').closest('label').hidden = !S.shape;

  $('#search-form').addEventListener('submit', (e) => { e.preventDefault(); search($('#search-q').value); });
}
function toggleOverlay(key, on) {
  S.on[key] = on;
  const box = $(`#ov-${key}`);
  if (box) box.checked = on;
  if (key === 'stamps') return stampsInView();
  const cat = S.cats[key];
  if (!cat) return;
  if (key === 'clump') (on && zoomNow() >= CLUMP_ZOOM ? cat.show() : cat.hide());
  else (on ? cat.show() : cat.hide());
  if (!on && S.sel && S.sel.kind === key) select(null);
}

// Search: coordinates (as the planner reads them), one of our ids, else a name for CDS Sesame
async function search(text) {
  const q = (text || '').trim(), msg = $('#search-msg');
  if (!q) return;
  const c = parseCoords(q.replace(/−/g, '-'));
  if (c) {
    S.cats.search.removeAll();
    S.cats.search.addSources([A.source(c.ra, c.dec, {k: -1})]);
    goTo(c.ra, c.dec, Math.max(zoomNow(), 8));
    msg.textContent = `RA ${fmt(c.ra, 6)}°, Dec ${fmt(c.dec, 6)}° (${sexa(c.ra, c.dec)})`;
    return;
  }
  const up = q.toUpperCase();
  const rec = S.byId.get(q) || S.recs.find((r) => r.kind === 'lens' && (r.id.toUpperCase() === up
    || r.id.toUpperCase().endsWith(`-${up}`) || (r.r.name || '').toUpperCase() === up));
  if (rec) {
    goTo(rec.ra, rec.dec, Math.max(zoomNow(), ZOOM.object));
    select(rec);
    msg.textContent = `${KIND_NAME[rec.kind]} ${rec.id}`;
    return;
  }
  msg.textContent = `Looking up “${q}” with CDS Sesame…`;
  const r = await resolveName(q);
  if (!r) { msg.textContent = `Not found: “${q}” is not coordinates, one of our ids, or a name Sesame knows.`; return; }
  S.cats.search.removeAll();
  S.cats.search.addSources([A.source(r.ra, r.dec, {k: -1})]);
  goTo(r.ra, r.dec, Math.max(zoomNow(), 8));
  msg.textContent = `${q}: RA ${fmt(r.ra, 6)}°, Dec ${fmt(r.dec, 6)}° (${r.resolver})`;
}

// ---------- data ----------
async function loadData() {
  const [pts, lenses, sprites, cmeta] = await Promise.all([
    getJSON('umap_points.json').catch(() => []), getJSON('sparkly.json').catch(() => []),
    getJSON('sprites_meta.json').catch(() => null), getJSON('catalog/meta.json').catch(() => null)]);
  Object.assign(S, {pts, lenses, sprites});
  // MER shapes and the photo-z, from the colour-by catalogue's groups, if this export has them for these points
  if (cmeta && cmeta.n === pts.length && cmeta.columns && cmeta.fingerprint === fingerprint(pts.map((p) => p.id))) {
    const col = (key) => cmeta.columns.find((c) => c.key === key);
    const need = ['semimajor_axis', 'ellipticity', 'position_angle', 'phz_median'].map(col);
    const files = [...new Set(need.filter(Boolean).map((c) => c.file))];
    const groups = Object.fromEntries(await Promise.all(files.map((f) => getJSON(f.replace(/^catalog\//, 'catalog/'))
      .then((g) => [f, g.fingerprint === cmeta.fingerprint ? g.columns : null]).catch(() => [f, null]))));
    const values = (c) => (c && groups[c.file] ? groups[c.file][c.key] : null);
    const [a, e, pa, phz] = need.map(values);
    if (a && e && pa) S.shape = {a, e, pa};
    if (phz) S.phz = phz;
  }
  S.recs = buildRecords(pts, lenses);
}

// ---------- start ----------
async function start() {
  const want = readUrl();
  bindControlsEarly();
  const dataP = loadData();
  try {
    await A.init;
  } catch (e) {
    // say which it is: no WebGL 2 at all, or the viewer failing for another reason (then show the reason)
    let gl2 = false;
    try { gl2 = !!document.createElement('canvas').getContext('webgl2'); } catch (_) { gl2 = false; }
    const why = String((e && e.message) || e || 'no message').slice(0, 200);
    note(gl2
      ? `The sky viewer could not start in this browser (${why}). The explorer and the planner still work.`
      : 'This browser cannot draw the sky map: WebGL 2 is not available. Turn on hardware acceleration (graphics '
        + 'acceleration) in the browser settings, or open the page in a current Chrome, Firefox or Safari. '
        + 'The explorer and the planner still work.', 'nowebgl');
    return;
  }
  S.layer = want.layer || LAYERS[0];
  await dataP;
  // with no position, the UMAP sample's patch (the middle of its range), or the Q1 EDF-South field
  const mid = (xs) => (Math.min(...xs) + Math.max(...xs)) / 2;
  const home = S.pts.length ? {ra: mid(S.pts.map((p) => p.ra)), dec: mid(S.pts.map((p) => p.dec))}
    : {ra: 61.2, dec: -48.4};
  const target = want.id && S.byId.get(want.id), ra = want.ra ?? (target ? target.ra : home.ra);
  const dec = want.dec ?? (target ? target.dec : home.dec), zoom = want.zoom ?? (target ? ZOOM.object : ZOOM.start);
  S.al = A.aladin(MAP, {
    survey: hipsLayer(S.layer), target: `${ra} ${dec}`, fov: fovForZoom(zoom), cooFrame: 'ICRS', projection: 'TAN',
    backgroundColor: css('--plot-dark', '#24211f'), hipsList: [], log: false, samp: false,
    showZoomControl: false, showLayersControl: false, showFullscreenControl: false, showSimbadPointerControl: false,
    showCooGridControl: false, showSettingsControl: false, showShareControl: false, showFrame: false, showFov: false,
    showCooLocation: false, showProjectionControl: false, showContextMenu: false, showStatusBar: false,
    showReticle: false, showCatalog: true, inertia: true});
  // When the base layer fails while no layer has loaded yet (view.empty), Aladin 3.9.5 falls back to DSS2 by its
  // CDS id. If that lookup also fails, Aladin searches the IVOA registry (dc.g-vo.org) and pings a dozen other HiPS
  // hosts. The page promises to contact CDS only, so it keeps its blank ground instead: Aladin uses the flag for
  // nothing else.
  if ('empty' in S.al.view) S.al.view.empty = false;
  S.al.setFoVRange(fovForZoom(ZOOM.max), fovForZoom(ZOOM.min));
  addCatalogs();
  bindControls();
  S.al.on('positionChanged', () => afterView());
  S.al.on('zoomChanged', () => afterView());
  S.al.on('click', (e) => {
    if (e.isDragging) return;
    const rec = pick(e.x, e.y);
    if (rec) select(rec); else if (S.sel) select(null);
  });
  S.al.on('mouseMove', (e) => {
    S.cursor = e.ra != null;
    $('#cursor-coo').textContent = e.ra == null ? 'RA —, Dec —'
      : `RA ${fmt(e.ra, 5)}°, Dec ${fmt(e.dec, 5)}° · ${sexa(e.ra, e.dec)}`;
  });
  new ResizeObserver(() => afterView()).observe(MAP);
  const bad = want.bad.length ? `This link's ${want.bad.join(', ')} could not be read; the map shows the default.` : '';
  if (want.id && !target) note(`No object “${want.id}” in this export.`, 'notfound');
  else if (bad) note(bad, 'badurl');
  if (target) select(target);
  afterView();
  writeUrl(true);
  S.ready = true;
  probeTiles();
}
function bindControlsEarly() {  // the header icons, before the map exists
  for (const el of document.querySelectorAll('.sky-nav [data-icon]')) {
    el.prepend(icon(el.dataset.icon));
    delete el.dataset.icon;
  }
}

start();
// for the browser checks
window.ehiveSky = {S, LAYERS, ZOOM, fovForZoom, zoomForFov, arcsecPerPx, zoomNow: () => zoomNow(), goTo, setLayer,
  setZoom, select, pick, search, toggleOverlay, urlNow: () => urlNow(), redrawMarkers, ICONS};
