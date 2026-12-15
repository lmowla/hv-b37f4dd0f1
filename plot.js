'use strict';
/* e-hive viewer: one scatter plot of the objects on a canvas, the engine behind both plots of the UMAP tab
   (the UMAP map, and the second plot of any two columns). Loaded after colourby.js and before app.js, whose
   shared state (D: the objects, sprites, colours, hover, selection and group) and helpers ($, h, T, blit,
   fmtSig, quantile, column, ...) it uses only inside functions.

   Each plot has two canvases: the base (ground, grid lines, points or thumbnails, axes) and, above it, an
   overlay (hover and selection marks, the linked pop-out, a brush being drawn). The overlay is cheap to
   redraw, so hovering never repaints the 10,000 points of either plot. Each plot draws in its own palette
   (PALETTES[name]: its colour ramps and accent); the marks of a hovered or selected object are one shared
   off-white ring on both, so it reads as the same object. */

// ---------- columns as axes ----------
const UMAP_AXIS = {'u:x': 'UMAP 1', 'u:y': 'UMAP 2'};
const isUmapKey = (key) => key in UMAP_AXIS;
// an axis column's description: the UMAP pseudo-columns, the quick picks and the catalogue's columns
const axisCol = (key) => (isUmapKey(key) ? {key, label: UMAP_AXIS[key], unit: '', scale: 'linear'} : CB.cols.get(key));
const axisValues = (key) => (key === 'u:x' ? D.UX : key === 'u:y' ? D.UY : column(key));
// a log axis is offered where the column's suggested scale is log (fluxes, radii, errors, skewed spreads)
// and it has values above 0
const canLogAxis = (key) => !isUmapKey(key) && !!axisCol(key) && axisCol(key).scale === 'log' && !!axisValues(key)
  && axisValues(key).some((v) => v > 0);
// the scale an axis starts on: log where it is offered; a magnitude on y runs bright at the top (flipped)
const axisDefaults = (a, key) => ({log: canLogAxis(key), flip: a === 'y' && !!(axisCol(key) || {}).flip});

const MOSAIC_PX = 18, MAX_THUMB_PX = 96;  // thumbnails replace dots from 18 px; never drawn above 96 px
// Images mode: the plane is cut into square cells of CELL CSS px at every zoom, each showing one object
const CELL = 56;
// gutters for tick labels when an axis is a physical quantity (CSS px): left, bottom, and the top margin
// (each plot keeps its own copy, P.gut)
const GUT = {L: 50, B: 30, T: 14};
const FADE = 0.16;  // alpha of the objects outside a group, while a group is selected
// Density (D.density: 'off', 'auto' or 'contours'). Auto: the dots shrink where the view is crowded and
// crowded dots are drawn partly transparent, so the density of the points shows and the colours stay; Contours
// adds thin lines of equal density over the dots. Both are worked out from a coarse grid of counts over the
// view (DENS.cell px), made again when a zoom or pan comes to rest, never on a mouse move.
const DENSITIES = ['off', 'auto', 'contours'];
const DENS = {
  cell: 8,          // CSS px: the density grid's cell
  cover: 1,         // a dot's area over the room each dot has in the crowd a typical dot sees
  rMin: 1.25,       // CSS px: the smallest dot (a smaller one is mostly its anti-aliased edge, and loses its colour)
  alpha: [1, 0.8, 0.65, 0.5],  // by how many other dots overlap one: under 0.5, 1.5, 3, more
  slices: 16,       // draw order: random slices, each in its own order of colours (no colour always on top);
  paths: 400,       // fewer slices when colours x alpha levels x slices would pass this many paths (48 bins: 2)
  rest: 150,        // ms after the last zoom or pan frame before the grid is made again
  levels: [0.2, 0.5, 0.8],  // contours: through the density at these quantiles of the dots (enclosing 80, 50, 20 %)
};
// each object's random slice, the same on both plots and on every load (a fixed seed)
let SLICE = new Uint8Array(0);
function slices(n) {
  if (SLICE.length === n) return SLICE;
  SLICE = new Uint8Array(n);
  let a = 0x9e3779b9;
  for (let i = 0; i < n; i++) {  // mulberry32
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    SLICE[i] = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * DENS.slices;
  }
  return SLICE;
}

// the state every plot shows: read through each plot, so a plot reads like the single plot it once was
const SHARED = ['pts', 'UX', 'UY', 'sheets', 'decoded', 'meta', 'bins', 'binColors', 'binColorsBy', 'order', 'mode', 'frames',
  'hover', 'sel', 'nMorph', 'group'];

function makePlot({name, wrap, umap = false}) {
  const P = {name, wrap, umap, canvas: $('canvas.base', wrap), ov: $('canvas.over', wrap), W: 0, H: 0,
    X: null, Y: null, view: null, plane: null, fitS: 1, w0: 6, gen: 0, cells: null, index: null, ticks: {x: [], y: []},
    ax: {x: {key: 'u:x', log: false, flip: false}, y: {key: 'u:y', log: false, flip: false}}, axisNote: '',
    shown: true, ready: false, dirty: true, ovDirty: true, brush: null, gut: {...GUT}, dens: null, rNow: 2.5};
  for (const k of SHARED) Object.defineProperty(P, k, {get: () => D[k], enumerable: false});
  P.ctx = P.canvas.getContext('2d');
  P.octx = P.ov.getContext('2d');

  const toX = (x) => (x - P.view.cx) * P.view.s + P.W / 2;
  const toY = (y) => P.H / 2 - (y - P.view.cy) * P.view.s * P.view.ay;
  const has = (i) => i >= 0 && P.X != null && P.X[i] === P.X[i] && P.Y[i] === P.Y[i];  // on this plot (not NaN)
  const thumbPx = () => P.w0 * P.view.s / P.fitS;
  const sheetsIn = () => D.sheets.some((im) => im.complete && im.naturalWidth);
  // Images mode shows one object per cell until the objects themselves are about a cell apart; deeper
  // than that, every object at its own place, as the Points mode's thumbnails
  const gridOn = () => !!P.view && D.mode === 'images' && thumbPx() < CELL;
  const mosaic = () => !!P.view && sheetsIn() && (D.mode === 'images' ? thumbPx() >= CELL : thumbPx() >= MOSAIC_PX);
  const dotR = () => Math.min(5, Math.max(2.5, 2.5 * (P.view.s / P.fitS) ** 0.3));
  const ground = () => (D.mode === 'images' ? T.plotDark : T.plotLight);
  // this plot's colour for each colour bin (its own ramp; the categories are shared), and its accent
  const colors = () => (D.binColorsBy && D.binColorsBy[name]) || D.binColors;
  const pal = () => PALETTES[name] || {accent: T.ring};
  const colorOf = (i) => (D.bins[i] < 0 ? (D.mode === 'images' ? T.noneDark : T.noneLight) : colors()[D.bins[i]]);
  Object.assign(P, {toX, toY, has, thumbPx, gridOn, mosaic, ground, colors, colorOf, pal});

  // ---------- the plane: two axes, the UMAP's or any numeric column's ----------
  P.setPlane = function setPlane() {  // the objects' places on the plane of P.ax; refits the view
    const n = D.pts.length, X = new Float64Array(n), Y = new Float64Array(n), Q = {iso: true, n, nIn: 0, axes: {}};
    for (const [a, out] of [['x', X], ['y', Y]]) {
      const {key, log, flip} = P.ax[a], c = axisCol(key), v = axisValues(key);
      const sign = flip ? -1 : 1;
      let nNonpos = 0;
      for (let i = 0; i < n; i++) {
        const x = v[i];
        if (log && x <= 0) nNonpos++;
        out[i] = sign * (log ? (x > 0 ? Math.log10(x) : NaN) : x);
      }
      const phys = !isUmapKey(key);
      if (phys) Q.iso = false;
      Q.axes[a] = {key, log, flip, sign, phys, c, nNonpos};
    }
    for (let i = 0; i < n; i++) Q.nIn += X[i] === X[i] && Y[i] === Y[i];
    // fit to the full extent of the UMAP, and to the 0.5-99.5 percentiles of a physical axis
    const ext = (arr, phys) => {
      const s = arr.filter((x) => x === x).sort(), m = s.length;
      if (!m) return [0, 1];
      let [lo, hi] = phys ? [quantile(s, 0.005), quantile(s, 0.995)] : [s[0], s[m - 1]];
      if (!(hi > lo)) [lo, hi] = [s[0], s[m - 1]];
      if (!(hi > lo)) [lo, hi] = [lo - 0.5, lo + 0.5];
      const pad = phys ? 0.03 * (hi - lo) : 0;
      return [lo - pad, hi + pad];
    };
    [Q.x0, Q.x1] = ext(X, Q.axes.x.phys);
    [Q.y0, Q.y1] = ext(Y, Q.axes.y.phys);
    Object.assign(P, {X, Y, plane: Q, cells: null, index: null, ready: true});
    P.gen++;
    P.view = null;
    if (P.W) P.fitView();
    P.redraw();
  };

  P.fitView = function fitView() {
    const Q = P.plane, dx = Q.x1 - Q.x0 || 1, dy = Q.y1 - Q.y0 || 1;
    if (Q.iso) {  // the UMAP: one scale for both axes
      P.fitS = 0.9 * Math.min(P.W / dx, P.H / dy);
      P.view = {cx: (Q.x0 + Q.x1) / 2, cy: (Q.y0 + Q.y1) / 2, s: P.fitS, ay: 1};
    } else {  // each axis fills the plot, inside the tick gutters
      const L = Q.axes.y.phys ? P.gut.L : 16, B = Q.axes.x.phys ? P.gut.B : 16, R = 16, Tm = P.gut.T;
      const s = (P.W - L - R) / dx, ay = Math.max(1e-9, (P.H - Tm - B) / dy / s);
      P.fitS = s;
      P.view = {s, ay, cx: (Q.x0 + Q.x1) / 2 - ((L + (P.W - L - R) / 2) - P.W / 2) / s,
        cy: (Q.y0 + Q.y1) / 2 + ((Tm + (P.H - Tm - B) / 2) - P.H / 2) / (s * ay)};
    }
    P.w0 = thumbWorld();
    P.cells = null;
    P.redraw();
  };

  P.resize = function resize() {
    const box = wrap.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    if (!box.width || !box.height) return;  // hidden tab or plot
    if (box.width === P.W && box.height === P.H && P.canvas.width === Math.round(P.W * dpr)) return;
    const first = !P.W;
    [P.W, P.H] = [box.width, box.height];
    for (const [cv, cx] of [[P.canvas, P.ctx], [P.ov, P.octx]]) {
      [cv.width, cv.height] = [Math.round(P.W * dpr), Math.round(P.H * dpr)];
      cx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    if (P.plane && (first || !P.view)) P.fitView();
    else if (P.plane && !P.plane.iso) P.fitView();  // a physical plot keeps its axes filling the frame
    P.redraw();
  };

  // ---------- spatial index: a grid of buckets over the plane, so a hover looks at a few dozen objects ----------
  // (one pass to build, per plane; queries cost the objects in the cells within reach, not all of them)
  function spatial() {
    if (P.index && P.index.gen === P.gen) return P.index;
    const Q = P.plane, n = D.pts.length, m = Math.max(1, Math.round(Math.sqrt(Q.nIn / 4)));
    const cw = (Q.x1 - Q.x0) / m || 1, ch = (Q.y1 - Q.y0) / m || 1, cell = new Int32Array(n).fill(-1);
    const start = new Int32Array(m * m + 1);
    const kOf = (i) => {
      const kx = Math.min(m - 1, Math.max(0, Math.floor((P.X[i] - Q.x0) / cw)));
      const ky = Math.min(m - 1, Math.max(0, Math.floor((P.Y[i] - Q.y0) / ch)));
      return ky * m + kx;
    };
    for (let i = 0; i < n; i++) if (has(i)) { cell[i] = kOf(i); start[cell[i] + 1]++; }
    for (let k = 0; k < m * m; k++) start[k + 1] += start[k];
    const fill = start.slice(0, m * m), items = new Int32Array(start[m * m]);
    for (let i = 0; i < n; i++) if (cell[i] >= 0) items[fill[cell[i]]++] = i;
    P.index = {gen: P.gen, m, cw, ch, start, items};
    return P.index;
  }
  // every object within the plane box [wx0, wx1] x [wy0, wy1] (edge cells hold the outliers too), visited by fn
  function visit(wx0, wx1, wy0, wy1, fn) {
    const I = spatial(), Q = P.plane, m = I.m;
    const c = (v, o, w) => Math.min(m - 1, Math.max(0, Math.floor((v - o) / w)));
    const [ka, kb] = [c(Math.min(wx0, wx1), Q.x0, I.cw), c(Math.max(wx0, wx1), Q.x0, I.cw)];
    const [la, lb] = [c(Math.min(wy0, wy1), Q.y0, I.ch), c(Math.max(wy0, wy1), Q.y0, I.ch)];
    for (let ky = la; ky <= lb; ky++) {
      for (let kx = ka; kx <= kb; kx++) {
        const k = ky * m + kx;
        for (let j = I.start[k]; j < I.start[k + 1]; j++) fn(I.items[j]);
      }
    }
  }
  const worldX = (mx) => P.view.cx + (mx - P.W / 2) / P.view.s;
  const worldY = (my) => P.view.cy - (my - P.H / 2) / (P.view.s * P.view.ay);

  // Thumbnail size at the fit, in px: 1.2 x the median distance to the nearest neighbour on screen (pairs at
  // the same place left out), from up to 500 sampled objects, each searched in its own and the next cells
  function thumbWorld() {
    const idx = [];
    for (let i = 0; i < P.X.length; i++) if (has(i)) idx.push(i);
    const m = idx.length, sx = P.view.s, sy = P.view.s * P.view.ay, d = [], I = m ? spatial() : null;
    for (let a = 0; a < m; a += Math.max(1, Math.floor(m / 500))) {
      const i = idx[a];
      let best = Infinity;
      for (let r = 1; r <= 3 && !Number.isFinite(best); r++) {
        visit(P.X[i] - r * I.cw, P.X[i] + r * I.cw, P.Y[i] - r * I.ch, P.Y[i] + r * I.ch, (j) => {
          const dd = ((P.X[i] - P.X[j]) * sx) ** 2 + ((P.Y[i] - P.Y[j]) * sy) ** 2;
          if (dd > 0 && dd < best) best = dd;
        });
      }
      if (Number.isFinite(best)) d.push(Math.sqrt(best));
    }
    return 1.2 * (d.sort((x, y) => x - y)[d.length >> 1] || 6);
  }

  // ---------- density: a grid of counts over the view, made when the view comes to rest ----------
  // cnt: the objects in each DENS.cell px cell of the view; sm: the same, smoothed (a 1-2-1 filter twice each
  // way, about a cell's Gaussian); rho: the crowd a dot sees, the points-weighted mean density (dots per px²);
  // path: the contours (Contours only), in the grid's own screen px. The view it was made for is kept, so a
  // zoom or pan in between maps the grid onto the screen (densities scale by the change of area).
  function densityGrid() {
    const t0 = performance.now(), v = P.view, {W, H} = P, c = DENS.cell, nx = Math.ceil(W / c), ny = Math.ceil(H / c);
    const cnt = new Float32Array(nx * ny);
    let N = 0;
    visit(worldX(0), worldX(W), worldY(H), worldY(0), (i) => {
      const x = toX(P.X[i]), y = toY(P.Y[i]);
      if (!(x >= 0 && y >= 0 && x < W && y < H)) return;
      cnt[Math.floor(y / c) * nx + Math.floor(x / c)]++;
      N++;
    });
    let s2 = 0;
    for (let k = 0; k < cnt.length; k++) s2 += cnt[k] * cnt[k];
    const sm = cnt.slice(), tmp = new Float32Array(nx * ny);
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const k = y * nx + x;
          tmp[k] = (2 * sm[k] + (x > 0 ? sm[k - 1] : 0) + (x < nx - 1 ? sm[k + 1] : 0)) / 4;
        }
      }
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const k = y * nx + x;
          sm[k] = (2 * tmp[k] + (y > 0 ? tmp[k - nx] : 0) + (y < ny - 1 ? tmp[k + nx] : 0)) / 4;
        }
      }
    }
    P.dens = {gen: P.gen, W, H, cx: v.cx, cy: v.cy, s: v.s, ay: v.ay, nx, ny, cnt, sm, N,
      rho: N ? s2 / (N * c * c) : 0, path: null, levels: []};
    if (D.density === 'contours') densityContours(P.dens);
    P.dens.ms = performance.now() - t0;
  }
  // the contours of sm at the levels that enclose 80, 50 and 20 % of the dots in view, by marching squares
  // through the cell centres (a saddle is split one way); one Path2D of line segments
  function densityContours(d) {
    const {nx, ny, sm, cnt} = d, c = DENS.cell, at = [];
    for (let k = 0; k < cnt.length; k++) for (let j = 0; j < cnt[k]; j++) at.push(sm[k]);
    at.sort((a, b) => a - b);
    d.levels = at.length > 20 ? [...new Set(DENS.levels.map((q) => quantile(at, q)))].filter((L) => L > 0.05) : [];
    const path = new Path2D(), X = (x) => (x + 0.5) * c, Y = (y) => (y + 0.5) * c;
    for (const L of d.levels) {
      for (let y = 0; y < ny - 1; y++) {
        for (let x = 0; x < nx - 1; x++) {
          const a = sm[y * nx + x], b = sm[y * nx + x + 1], e = sm[(y + 1) * nx + x + 1], f = sm[(y + 1) * nx + x];
          const code = (a >= L) | ((b >= L) << 1) | ((e >= L) << 2) | ((f >= L) << 3);
          if (code === 0 || code === 15) continue;
          const t = (p, q) => (L - p) / (q - p);  // where the level crosses an edge, from its first corner
          const top = [X(x + t(a, b)), Y(y)], right = [X(x + 1), Y(y + t(b, e))];
          const bottom = [X(x + t(f, e)), Y(y + 1)], left = [X(x), Y(y + t(a, f))];
          const seg = (p, q) => { path.moveTo(p[0], p[1]); path.lineTo(q[0], q[1]); };
          switch (code) {
            case 1: case 14: seg(left, top); break;
            case 2: case 13: seg(top, right); break;
            case 3: case 12: seg(left, right); break;
            case 4: case 11: seg(right, bottom); break;
            case 6: case 9: seg(top, bottom); break;
            case 7: case 8: seg(left, bottom); break;
            case 5: seg(left, top); seg(right, bottom); break;
            case 10: seg(top, right); seg(left, bottom); break;
          }
        }
      }
    }
    d.path = path;
  }
  let densTimer = 0;
  // the grid for this view: made at once when there is none (or the plot changed size or plane), else again
  // DENS.rest ms after the view stops moving; until then the last one, mapped onto the moved view
  function densityNow() {
    const v = P.view, d = P.dens;
    if (!d || d.gen !== P.gen || d.W !== P.W || d.H !== P.H || d.ay !== v.ay
      || (D.density === 'contours' && !d.path)) {
      clearTimeout(densTimer);
      densityGrid();
    } else if (d.cx !== v.cx || d.cy !== v.cy || d.s !== v.s) {
      clearTimeout(densTimer);
      densTimer = setTimeout(() => { densityGrid(); P.redraw(); }, DENS.rest);
    }
    return P.dens;
  }
  // the dot radius with density on: a dot's area is DENS.cover times the room each dot has in the crowd a
  // typical dot sees (rho), between DENS.rMin and the radius without density (dotR); it grows smoothly as one
  // zooms in, and is the old size again by about x4
  const densR = (d) => {
    const r0 = dotR(), area = (d.s / P.view.s) ** 2;  // the grid's px² per px² now
    if (!d.rho) return r0;
    return Math.min(r0, Math.max(DENS.rMin, Math.sqrt(DENS.cover / (Math.PI * d.rho * area))));
  };
  P.densR = () => (D.density && D.density !== 'off' && P.dens ? densR(P.dens) : dotR());

  // The Images mode's cells at this zoom: cached per plane and zoom level, so panning reuses them and only a
  // zoom bins the objects again (one pass over them). The grid is fixed to the plane (cell 0 starts at the
  // plane's lower-left corner, x0, y0), so a pan moves the tiles without changing them. Each cell's object
  // is the one nearest its centre, ties to the lower index: the same at every visit. While a group is
  // selected, each cell also keeps its nearest member (repM, -1 if none), which the cell then shows.
  P.grid = function grid() {
    const v = P.view, Q = P.plane, G = D.group && D.group.mask, gk = D.group ? D.group.gen : 0;
    if (P.cells && P.cells.gen === P.gen && P.cells.s === v.s && P.cells.gk === gk) return P.cells;
    const cw = CELL / v.s, ch = CELL / (v.s * v.ay), n = P.X.length, ix = new Map();
    let rep = new Int32Array(256), cnt = new Int32Array(256), dist = new Float64Array(256);
    let gx = new Int32Array(256), gy = new Int32Array(256), repM = new Int32Array(256), distM = new Float64Array(256);
    let m = 0;
    const OFF = 2 ** 25, clamp = (k) => Math.max(1 - OFF, Math.min(OFF - 1, k));
    for (let i = 0; i < n; i++) {
      const x = P.X[i], y = P.Y[i];
      if (x !== x || y !== y) continue;
      const fx = (x - Q.x0) / cw, fy = (y - Q.y0) / ch, kx = clamp(Math.floor(fx)), ky = clamp(Math.floor(fy));
      const d = (fx - kx - 0.5) ** 2 + (fy - ky - 0.5) ** 2, key = (kx + OFF) * 2 ** 26 + (ky + OFF);
      let k = ix.get(key);
      if (k === undefined) {
        if (m === rep.length) {  // grow the arrays
          const grow = (a) => { const b = new a.constructor(a.length * 2); b.set(a); return b; };
          [rep, cnt, dist, gx, gy, repM, distM] = [rep, cnt, dist, gx, gy, repM, distM].map(grow);
        }
        k = m++;
        ix.set(key, k);
        [rep[k], cnt[k], dist[k], gx[k], gy[k], repM[k], distM[k]] = [i, 0, d, kx, ky, -1, Infinity];
      } else if (d < dist[k]) [rep[k], dist[k]] = [i, d];
      if (G && G[i] && d < distM[k]) [repM[k], distM[k]] = [i, d];
      cnt[k]++;
    }
    P.cells = {gen: P.gen, s: v.s, gk, cw, ch, ix, n: m, rep, cnt, gx, gy, repM: G ? repM : null, OFF};
    return P.cells;
  };
  // the object a cell shows: its nearest member of the selected group, if it has one, else its nearest object
  const shownIn = (g, k) => (g.repM && g.repM[k] >= 0 ? g.repM[k] : g.rep[k]);
  // a cell's top-left corner on screen; the origin is rounded once, so every cell lies on whole pixels
  const gridOrigin = () => [Math.round(toX(P.plane.x0)), Math.round(toY(P.plane.y0))];
  P.cellAt = function cellAt(mx, my) {  // the cell under (mx, my) as an index into grid(), or -1
    const g = P.grid(), [bx, by] = gridOrigin();
    const kx = Math.floor((mx - bx) / CELL), ky = Math.floor((by - my) / CELL);
    const k = g.ix.get((kx + g.OFF) * 2 ** 26 + (ky + g.OFF));
    return k === undefined ? -1 : k;
  };
  P.cellOf = function cellOf(i) {  // the cell holding object i, or -1
    if (!has(i)) return -1;
    const g = P.grid(), Q = P.plane;
    const kx = Math.floor((P.X[i] - Q.x0) / g.cw), ky = Math.floor((P.Y[i] - Q.y0) / g.ch);
    const k = g.ix.get((kx + g.OFF) * 2 ** 26 + (ky + g.OFF));
    return k === undefined ? -1 : k;
  };

  // ---------- drawing ----------
  P.redraw = () => { P.dirty = true; P.ovDirty = true; schedule(); };
  P.redrawOverlay = () => { P.ovDirty = true; schedule(); };

  P.draw = function drawBase() {
    P.dirty = false;
    const {ctx, W, H} = P;
    if (!W) return;
    ctx.globalAlpha = 1;
    ctx.fillStyle = ground();
    ctx.fillRect(0, 0, W, H);
    if (!P.view || !P.plane) return;
    const tiles = gridOn(), mos = !tiles && mosaic(), t = Math.min(thumbPx(), MAX_THUMB_PX), r = dotR();
    const color = colorOf;
    const G = D.group && D.group.mask, out = (i) => G && !G[i];
    P.ticks = axisTicksOn();
    drawGridLines();
    ctx.imageSmoothingQuality = 'high';
    if (tiles) {
      // one thumbnail per cell, 1 px of well on each side (a quiet 2 px gap), and a thin frame in the
      // colour-scale colour of the object shown
      const g = P.grid(), [bx, by] = gridOrigin(), sz = CELL - 2;
      ctx.lineWidth = 1.25;
      for (let k = 0; k < g.n; k++) {
        const x = bx + g.gx[k] * CELL, y = by - (g.gy[k] + 1) * CELL;
        if (x <= -CELL || y <= -CELL || x >= W || y >= H) continue;
        const i = shownIn(g, k);
        ctx.globalAlpha = out(i) ? FADE : 1;
        if (!blit(ctx, D.pts[i].sprite_idx, x + 1, y + 1, sz)) {  // sheets still loading: a square of its colour
          ctx.fillStyle = color(i);
          ctx.fillRect(x + CELL / 2 - 4, y + CELL / 2 - 4, 8, 8);
          continue;
        }
        if (D.frames) {
          ctx.strokeStyle = color(i);
          ctx.strokeRect(x + 1.625, y + 1.625, sz - 1.25, sz - 1.25);
        }
      }
    } else if (mos) {
      ctx.lineWidth = 2;
      for (const pass of G ? [0, 1] : [1]) {  // a group: the others faded beneath it
        ctx.globalAlpha = pass ? 1 : FADE;
        for (const i of D.order) {
          if (G && (G[i] ? 0 : 1) === pass) continue;
          const x = toX(P.X[i]) - t / 2, y = toY(P.Y[i]) - t / 2;
          if (!(x >= -t && y >= -t && x <= W && y <= H) || !blit(ctx, D.pts[i].sprite_idx, x, y, t)) continue;
          if (D.mode === 'images' && !D.frames) continue;
          ctx.strokeStyle = color(i);
          ctx.strokeRect(x + 1, y + 1, t - 2, t - 2);  // the frame carries the colour scale
        }
      }
    } else if (D.density && D.density !== 'off') {
      drawDense(G);
    } else {
      P.rNow = r;
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = ground();  // a halo of the ground between overlapping dots
      if (G) {  // a group: every other object a small faded dot of one colour, beneath it
        ctx.beginPath();
        ctx.fillStyle = D.mode === 'images' ? T.fadeDark : T.fadeLight;
        const rr = r * 0.7;
        for (const i of D.order) {
          if (G[i]) continue;
          const x = toX(P.X[i]), y = toY(P.Y[i]);
          if (!(x >= -8 && y >= -8 && x <= W + 8 && y <= H + 8)) continue;
          ctx.moveTo(x + rr, y);
          ctx.arc(x, y, rr, 0, 2 * Math.PI);
        }
        ctx.fill();
      }
      let cur = null;
      for (const i of D.order) {
        if (G && !G[i]) continue;
        const x = toX(P.X[i]), y = toY(P.Y[i]), b = D.bins[i], rr = b < 0 ? r * 0.6 : r;
        if (!(x >= -8 && y >= -8 && x <= W + 8 && y <= H + 8)) continue;  // also drops objects left out (NaN)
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
    ctx.globalAlpha = 1;
    drawAxes();
    plotStatus(P);
  };

  // The dots with density on. Each dot's alpha comes from the dots that overlap it: the density at its place
  // (the smoothed grid less its own share, and never more than the others in its own cell) times the area of a
  // dot two radii across. A dot with less than half another over it, and so any dot alone in its cell, is
  // drawn at full alpha, its legend colour exactly; a crowded one down to 0.4, so where dots of
  // one colour pile up the pile keeps that colour, and where colours mix, the mix shows. Draw order: the
  // objects without a value first (beneath, smaller), then random slices (16, or 2 for a scale of 48 colours),
  // each in its own order of colours (rotated, and every other slice reversed), so no colour is always on top. One path per slice, colour and
  // alpha level.
  let BK = {n: 0, cnt: null};
  function drawDense(G) {
    const {ctx, W, H} = P, d = densityNow(), r = densR(d), area = (d.s / P.view.s) ** 2, c = DENS.cell;
    const dpr = P.canvas.width / W || 1, snap = r < 2;
    const nb = colors().length, NL = DENS.alpha.length, sl = slices(D.pts.length);
    const ns = Math.max(2, Math.min(DENS.slices, Math.floor(DENS.paths / (nb * NL)))), nk = NL + ns * nb * NL;
    const n = D.pts.length;
    if (BK.n !== n) BK = {n, x: new Float32Array(n), y: new Float32Array(n), key: new Int32Array(n), idx: new Int32Array(n), ord: new Int32Array(n)};
    if (!BK.cnt || BK.cnt.length !== nk + 1) [BK.cnt, BK.start, BK.fill] = [new Int32Array(nk + 1), new Int32Array(nk + 1), new Int32Array(nk + 1)];
    const cnt = BK.cnt.fill(0), disc = Math.PI * (2 * r) ** 2, own = 0.140625;  // (6/16)² of a dot stays in its cell
    // screen px now to the grid's px: g = x * k0 + ax (and y * k0 + ay)
    const v = P.view, k0 = d.s / v.s, ax = d.W / 2 - (W / 2) * k0 + (v.cx - d.cx) * d.s;
    const ay = d.H / 2 - (H / 2) * k0 - (v.cy - d.cy) * d.s * v.ay;
    const oMean = d.rho * area * disc;
    P.rNow = r;
    if (G) {  // a group: every other object a small faded dot of one colour, beneath it
      ctx.beginPath();
      ctx.fillStyle = D.mode === 'images' ? T.fadeDark : T.fadeLight;
      const rr = Math.max(0.8, r * 0.7);
      for (const i of D.order) {
        if (G[i]) continue;
        const x = toX(P.X[i]), y = toY(P.Y[i]);
        if (!(x >= -8 && y >= -8 && x <= W + 8 && y <= H + 8)) continue;
        ctx.moveTo(x + rr, y);
        ctx.arc(x, y, rr, 0, 2 * Math.PI);
      }
      ctx.fill();
    }
    let m = 0;
    for (const i of D.order) {
      if (G && !G[i]) continue;
      let x = toX(P.X[i]), y = toY(P.Y[i]);
      if (!(x >= -8 && y >= -8 && x <= W + 8 && y <= H + 8)) continue;  // also drops objects left out (NaN)
      // the grid cell under the dot, in the grid's view
      const gx = Math.floor((x * k0 + ax) / c), gy = Math.floor((y * k0 + ay) / c);
      const g = gy * d.nx + gx, o = gx >= 0 && gy >= 0 && gx < d.nx && gy < d.ny
        ? Math.max(0, Math.min(d.sm[g] - own, d.cnt[g] - 1)) / (c * c) * area * disc : oMean;
      const lev = o < 0.5 ? 0 : o < 1.5 ? 1 : o < 3 ? 2 : 3, b = D.bins[i], s = sl[i] % ns;
      if (snap) {  // a small dot centred on a device pixel, so that pixel is wholly inside it
        x = (Math.round(x * dpr - 0.5) + 0.5) / dpr;
        y = (Math.round(y * dpr - 0.5) + 0.5) / dpr;
      }
      const pos = (b + 5 * s) % nb, key = b < 0 ? lev : NL + ((s * nb + (s % 2 ? nb - 1 - pos : pos)) * NL) + lev;
      BK.x[m] = x;
      BK.y[m] = y;
      BK.key[m] = key;
      BK.idx[m++] = i;
      cnt[key + 1]++;
    }
    for (let k = 0; k < nk; k++) cnt[k + 1] += cnt[k];
    const start = BK.start, fill = BK.fill, ord = BK.ord;  // (kept between draws: no garbage per frame)
    start.set(cnt);
    fill.set(cnt);
    for (let j = 0; j < m; j++) ord[fill[BK.key[j]]++] = j;
    const lw = Math.min(1.5, r - 2);  // a halo of the ground only round dots large enough to keep it
    ctx.lineWidth = Math.max(lw, 0);
    ctx.strokeStyle = ground();
    for (let k = 0; k < nk; k++) {
      if (start[k + 1] === start[k]) continue;
      const lev = k % NL, j0 = ord[start[k]], i0 = BK.idx[j0], rr = D.bins[i0] < 0 ? Math.max(DENS.rMin * 0.8, r * 0.6) : r;
      ctx.globalAlpha = DENS.alpha[lev];
      ctx.fillStyle = colorOf(i0);
      ctx.beginPath();
      for (let q = start[k]; q < start[k + 1]; q++) {
        const j = ord[q];
        ctx.moveTo(BK.x[j] + rr, BK.y[j]);
        ctx.arc(BK.x[j], BK.y[j], rr, 0, 2 * Math.PI);
      }
      if (lw >= 0.4) ctx.stroke();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (D.density === 'contours' && d.path) {  // thin neutral lines of equal density, over the dots
      ctx.save();
      ctx.setTransform(dpr / k0, 0, 0, dpr / k0, -dpr * ax / k0, -dpr * ay / k0);
      ctx.strokeStyle = D.mode === 'images' ? T.inkDark : T.inkLight;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = k0;
      ctx.stroke(d.path);
      ctx.restore();
    }
  }

  // The overlay: the selected object (a ring with four ticks, or an arrow at the edge when it is off screen),
  // the hovered one, the linked highlight of an object hovered on the other plot (a ring and its thumbnail
  // in a small card beside it), and a brush being drawn
  P.drawOverlay = function drawOverlay() {
    P.ovDirty = false;
    const c = P.octx, {W, H} = P;
    c.clearRect(0, 0, W, H);
    if (!P.view || !P.plane) return;
    const dark = D.mode === 'images', ring = dark ? T.ringDark : T.ring;
    const tiles = gridOn(), mos = !tiles && mosaic(), t = Math.min(thumbPx(), MAX_THUMB_PX), r = dotR();
    const halo = ground();  // the plot's own ground
    const stroke = (w, path) => {  // a ring in the accent over a halo of the ground, so it reads on any colour
      for (const [col, lw] of [[halo, w + 3], [ring, w]]) {
        c.strokeStyle = col;
        c.lineWidth = lw;
        c.beginPath();
        path();
        c.stroke();
      }
    };
    const mark = (i, w, ticks) => {  // a ring round object i as it is drawn; false if it is not on screen
      if (!has(i)) return false;
      const x = toX(P.X[i]), y = toY(P.Y[i]);
      if (tiles) {
        const g = P.grid(), k = P.cellOf(i), [bx, by] = gridOrigin();
        if (k < 0) return false;
        stroke(w, () => c.rect(bx + g.gx[k] * CELL - 0.5, by - (g.gy[k] + 1) * CELL - 0.5, CELL + 1, CELL + 1));
        return true;
      }
      if (x < -4 || y < -4 || x > W + 4 || y > H + 4) return false;
      const rad = mos ? t / 2 + 2 : Math.max(P.rNow, 1.5) + 3;
      stroke(w, () => (mos ? c.rect(x - rad, y - rad, 2 * rad, 2 * rad) : c.arc(x, y, rad, 0, 2 * Math.PI)));
      if (ticks) {  // the selection: four short ticks outside the ring, so it reads at a glance
        stroke(w, () => {
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            c.moveTo(x + dx * (rad + 3), y + dy * (rad + 3));
            c.lineTo(x + dx * (rad + 9), y + dy * (rad + 9));
          }
        });
      }
      return true;
    };
    if (D.sel >= 0 && !mark(D.sel, 2.5, true) && has(D.sel)) edgeArrow(c, D.sel, ring);
    // the hovered object: a ring where the pointer is; on the other plot it pops out (popOut), drawn larger
    // on top with the same ring, or an arrow on the edge when it lies outside the view
    const linked = D.hover >= 0 && D.hoverFrom !== P;  // (from a thumbnail in the details: both plots)
    if (linked && has(D.hover)) {
      if (!popOut(c, D.hover, stroke, {tiles, mos, t, r})) edgeArrow(c, D.hover, ring);
    } else if (D.hover >= 0 && D.hover !== D.sel) mark(D.hover, 1.5, false);
    if (P.brush) drawBrush(c, P.brush);
  };

  // an arrow on the plot's edge pointing to the selected object, when it lies outside the view
  function edgeArrow(c, i, color) {
    const x = toX(P.X[i]), y = toY(P.Y[i]), cx = P.W / 2, cy = P.H / 2, dx = x - cx, dy = y - cy;
    const k = Math.min((P.W / 2 - 14) / Math.abs(dx || 1e-9), (P.H / 2 - 14) / Math.abs(dy || 1e-9));
    const ax = cx + dx * k, ay = cy + dy * k, a = Math.atan2(dy, dx);
    c.save();
    c.translate(ax, ay);
    c.rotate(a);
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(8, 0);
    c.lineTo(-5, -6);
    c.lineTo(-5, 6);
    c.closePath();
    c.fill();
    c.restore();
  }

  // the linked pop-out: the object hovered on the other plot, drawn again on top and larger (a dot in this
  // plot's colour for it, or its thumbnail in a mosaic or a tile), ringed in the shared off-white over a halo
  // of the ground; false if it is outside the view. No card or leader: the side window shows its details.
  function popOut(c, i, stroke, {tiles, mos, t, r}) {
    const x = toX(P.X[i]), y = toY(P.Y[i]);
    if (!(x >= 0 && y >= 0 && x <= P.W && y <= P.H)) return false;
    c.save();
    if (tiles || mos) {  // its thumbnail, half as large again as a tile (or a mosaic thumbnail), centred on it
      let cx = x, cy = y, s = Math.max(48, Math.round(1.6 * (mos ? t : CELL - 2)));
      if (tiles) {
        const g = P.grid(), k = P.cellOf(i), [bx, by] = gridOrigin();
        if (k >= 0) [cx, cy] = [bx + (g.gx[k] + 0.5) * CELL, by - (g.gy[k] + 0.5) * CELL];
      }
      s = Math.min(s, 2 * MAX_THUMB_PX);
      const x0 = Math.round(cx - s / 2), y0 = Math.round(cy - s / 2);
      c.fillStyle = ground();
      c.fillRect(x0 - 3, y0 - 3, s + 6, s + 6);
      c.fillStyle = T.plotDark;
      c.fillRect(x0, y0, s, s);
      c.imageSmoothingQuality = 'high';
      blit(c, D.pts[i].sprite_idx, x0, y0, s);
      stroke(2.5, () => c.rect(x0 - 1.5, y0 - 1.5, s + 3, s + 3));
    } else {  // a dot two and a half times the size, in its colour, ringed
      const R = Math.max(7, 2.5 * r);
      c.fillStyle = ground();
      c.beginPath();
      c.arc(x, y, R + 2, 0, 2 * Math.PI);
      c.fill();
      c.fillStyle = colorOf(i);
      c.beginPath();
      c.arc(x, y, R, 0, 2 * Math.PI);
      c.fill();
      stroke(2.5, () => c.arc(x, y, R + 4, 0, 2 * Math.PI));
    }
    c.restore();
    return true;
  }

  function drawBrush(c, b) {
    c.save();
    c.fillStyle = pal().accent;  // this plot's accent, faintly, inside the brush
    c.strokeStyle = c.fillStyle;
    c.globalAlpha = 0.1;
    c.lineWidth = 1.25;
    c.setLineDash([5, 4]);
    c.beginPath();
    if (b.kind === 'box') {
      const [p, q] = [b.pts[0], b.pts[b.pts.length - 1]];
      c.rect(Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1]));
    } else {
      b.pts.forEach(([x, y], k) => (k ? c.lineTo(x, y) : c.moveTo(x, y)));
      c.closePath();
    }
    c.fill();
    c.globalAlpha = 1;
    c.stroke();
    c.restore();
  }

  // the objects inside a brush (screen px), as a 0/1 mask; null if none
  P.brushMembers = function brushMembers(b) {
    const n = D.pts.length, mask = new Uint8Array(n), xs = b.pts.map((p) => p[0]), ys = b.pts.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const poly = b.kind === 'lasso' ? b.pts : null;
    let m = 0;
    visit(worldX(x0), worldX(x1), worldY(y1), worldY(y0), (i) => {
      const x = toX(P.X[i]), y = toY(P.Y[i]);
      if (x < x0 || x > x1 || y < y0 || y > y1 || (poly && !inPolygon(poly, x, y))) return;
      mask[i] = 1;
      m++;
    });
    return m ? mask : null;
  };

  // ---------- axis ticks, for an axis that is a physical quantity ----------
  function axisTicksOn() {  // [plot value, label, screen px] of each tick drawn
    const Q = P.plane, {W, H} = P, out = {x: [], y: []};
    if (Q.iso) return out;
    const X = Q.axes.x, Y = Q.axes.y, L = Y.phys ? P.gut.L : 0, B = X.phys ? P.gut.B : 0;
    if (X.phys) {
      const a = P.view.cx + (L - W / 2) / P.view.s, b = P.view.cx + (W / 2) / P.view.s;
      for (const [v, text] of axisTicks(X, a, b, Math.max(2, Math.floor((W - L) / 100)))) {
        const x = Math.round(toX(v)) + 0.5;
        if (x >= L + 12 && x <= W - 12) out.x.push([v, text, x]);
      }
    }
    if (Y.phys) {
      const sy = P.view.s * P.view.ay, a = P.view.cy - (H - B - H / 2) / sy, b = P.view.cy + (H / 2) / sy;
      for (const [v, text] of axisTicks(Y, a, b, Math.max(2, Math.floor((H - B) / 60)))) {
        const y = Math.round(toY(v)) + 0.5;
        if (y >= P.gut.T && y <= H - B - 8) out.y.push([v, text, y]);
      }
    }
    return out;
  }
  function drawGridLines() {  // quiet lines across the plot at the ticks, beneath the points
    const Q = P.plane, {ctx, W, H} = P;
    if (Q.iso || (!P.ticks.x.length && !P.ticks.y.length)) return;
    const L = Q.axes.y.phys ? P.gut.L : 0, B = Q.axes.x.phys ? P.gut.B : 0;
    ctx.save();
    ctx.strokeStyle = D.mode === 'images' ? T.gridDark : T.gridLight;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const [, , x] of P.ticks.x) { ctx.moveTo(x, 0); ctx.lineTo(x, H - B); }
    for (const [, , y] of P.ticks.y) { ctx.moveTo(L, y); ctx.lineTo(W, y); }
    ctx.stroke();
    ctx.restore();
  }
  function drawAxes() {
    const Q = P.plane, {ctx, W, H} = P;
    if (Q.iso) return;
    const X = Q.axes.x, Y = Q.axes.y, L = Y.phys ? P.gut.L : 0, B = X.phys ? P.gut.B : 0, dark = D.mode === 'images';
    ctx.save();
    ctx.fillStyle = ground();  // gutters under the labels
    if (X.phys) ctx.fillRect(0, H - B, W, B);
    if (Y.phys) ctx.fillRect(0, 0, L, H - B);
    ctx.strokeStyle = dark ? T.axisDark : T.axisLight;
    ctx.fillStyle = dark ? T.inkDark : T.inkLight;
    ctx.font = `11px ${T.font}`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (X.phys) {
      const y0 = H - B + 0.5;
      ctx.moveTo(L, y0);
      ctx.lineTo(W, y0);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const [, text, x] of P.ticks.x) {
        ctx.moveTo(x, y0);
        ctx.lineTo(x, y0 + 4);
        ctx.fillText(text, x, y0 + 6);
      }
    }
    if (Y.phys) {
      const x0 = L - 0.5;
      ctx.moveTo(x0, 0);
      ctx.lineTo(x0, H - B);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const [, text, y] of P.ticks.y) {
        ctx.moveTo(x0, y);
        ctx.lineTo(x0 - 4, y);
        ctx.fillText(text, x0 - 6, y);
      }
    }
    ctx.stroke();
    ctx.restore();
  }

  // ---------- interaction ----------
  P.zoomAt = function zoomAt(mx, my, factor) {  // keeps the point under (mx, my) fixed
    const v = P.view;
    if (!v) return;
    const s = Math.min(P.fitS * 200, Math.max(P.fitS * 0.5, v.s * factor));
    const wx = worldX(mx), wy = worldY(my);
    Object.assign(v, {s, cx: wx - (mx - P.W / 2) / s, cy: wy + (my - P.H / 2) / (s * v.ay)});
    P.redraw();
    plotStatus(P);
  };
  P.pan = function pan(dx, dy) {
    P.view.cx -= dx / P.view.s;
    P.view.cy += dy / (P.view.s * P.view.ay);
    P.redraw();
  };
  P.centreOn = function centreOn(i) {
    if (P.view && has(i)) Object.assign(P.view, {cx: P.X[i], cy: P.Y[i]});
    P.redraw();
  };

  // the object under the pointer: its cell's in Images mode, else the nearest in reach; or -1
  P.pick = function pick(mx, my) {
    if (!P.view || !P.plane) return -1;
    if (gridOn()) {
      const k = P.cellAt(mx, my);
      return k < 0 ? -1 : shownIn(P.cells, k);
    }
    const reach = mosaic() ? Math.max(12, Math.min(thumbPx(), MAX_THUMB_PX) / 2) : 12;
    const G = D.group && D.group.mask;
    let best = -1, bd = reach * reach, bestG = -1, bdG = reach * reach;
    const rx = reach / P.view.s, ry = reach / (P.view.s * P.view.ay), wx = worldX(mx), wy = worldY(my);
    visit(wx - rx, wx + rx, wy - ry, wy + ry, (i) => {
      const d = (toX(P.X[i]) - mx) ** 2 + (toY(P.Y[i]) - my) ** 2;
      if (d < bd) [bd, best] = [d, i];
      if (G && G[i] && d < bdG) [bdG, bestG] = [d, i];
    });
    return bestG >= 0 ? bestG : best;  // the selected group is drawn on top: it is picked first
  };

  P.show = function show(on) {
    P.shown = on;
    (wrap.closest('.pcol') || wrap).hidden = !on;
  };
  return P;
}

function inPolygon(poly, x, y) {  // even-odd rule
  let inside = false;
  for (let a = 0, b = poly.length - 1; a < poly.length; b = a++) {
    const [xa, ya] = poly[a], [xb, yb] = poly[b];
    if ((ya > y) !== (yb > y) && x < ((xb - xa) * (y - ya)) / (yb - ya) + xa) inside = !inside;
  }
  return inside;
}

function niceStep(span, n) {
  const raw = span / n, p = 10 ** Math.floor(Math.log10(raw)), e = raw / p;
  return p * (e >= 7.5 ? 10 : e >= 3.5 ? 5 : e >= 1.5 ? 2 : 1);
}
// ticks between plot values a < b: [plot value, label]. On a log axis the plot value is log10 of the
// column's, and the ticks fall on 1, 2, 5 x 10^k (or only 10^k over three decades and more)
function axisTicks(A, a, b, n) {
  const [lo, hi] = [A.sign * a, A.sign * b].sort((p, q) => p - q), out = [];
  const lab = (v, step) => {
    const d = step >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(step) - 1e-9));
    return (Math.abs(v) >= 1e5 || (v !== 0 && Math.abs(v) < 1e-3) ? fmtSig(v, 2) : v.toFixed(d)).replace('-', '−');
  };
  if (A.log) {
    const mult = hi - lo >= 3 ? [1] : [1, 2, 5];
    for (let k = Math.floor(lo); k <= Math.ceil(hi); k++) {
      for (const m of mult) {
        const t = k + Math.log10(m);
        if (t >= lo && t <= hi) out.push([A.sign * t, fmtSig(m * 10 ** k, 3)]);
      }
    }
    if (out.length >= 2) {
      const every = Math.ceil(out.length / (n + 2));  // thin out a crowded axis
      return out.filter((_, j) => j % every === 0);
    }
    out.length = 0;
    const v0 = 10 ** lo, v1 = 10 ** hi, step = niceStep(v1 - v0, n);
    for (let v = Math.ceil(v0 / step) * step; v <= v1; v += step) out.push([A.sign * Math.log10(v), lab(v, step)]);
    return out;
  }
  const step = niceStep(hi - lo, n);
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9 * step; v += step) {
    out.push([A.sign * v, lab(Math.abs(v) < step * 1e-9 ? 0 : v, step)]);
  }
  return out;
}
