'use strict';
/* e-hive viewer: colour the UMAP by any column. The quick picks (fields of
   umap_points.json) and the catalogue's columns (data/catalog/, written by
   scripts/export_viz.py), the colour scales and legend, and the searchable
   picker. Loaded before plot.js and app.js, whose helpers ($, h, getJSON, idle,
   fmtSig, rampColor, scaleLegend), palettes and plot state (D, V, redraw, setAxis,
   axisCol, colourChanged) it uses only inside functions; app.js calls initPicker,
   addPresets, colourBy, initCatalog, prefetch, loadFile, quantile, column and
   valueText. The same picker chooses the second plot's x and y axes (CB.target). */

// Quick picks: columns of umap_points.json itself, listed above the catalogue.
const PRESETS = {
  mag_vis: {label: 'VIS magnitude', unit: 'AB mag', flip: true},
  color_vis_h: {label: 'VIS − H colour, no S/N cut', unit: 'mag', mid: 'median', ends: ['bluer', 'redder'],
    note: 'The UMAP table’s colour (2×FWHM apertures) for every object. The catalogue’s “VIS − H, 2×FWHM '
      + 'aperture” keeps only objects with S/N ≥ 3 in both bands.'},
  sersic_n: {label: 'Sérsic n (ours)'},
  mer_n: {label: 'Sérsic n (Euclid Q1)'},
  gini: {label: 'Gini (ours)'},
  m20: {label: 'M20 (ours)'},
  zoobot_featured: {label: 'Zoobot featured fraction', unit: 'vote fraction', reverse: true, mid: 0.5,
    ends: ['smooth', 'featured']},
  resolved: {label: 'Galaxy / point-like control', kind: 'boolean',
    cats: [{value: 1, label: 'Galaxy'}, {value: 0, label: 'Point-like control'}]},
};
const NB = 48;  // colour steps of a continuous scale
const ALSO = [  // extra search words, so "magnitude", "color" or "redshift" find their columns
  [/\bmag\b/i, 'magnitude'], [/^Colours$/, 'color colour'], [/^Photo-z$/, 'photometric redshift'],
  [/^Spec-z$/, 'spectroscopic redshift'], [/\bSFR\b/, 'star formation rate'], [/R_e\b|r50/, 'effective radius size'],
  [/χ²/, 'chi2 chi-squared'], [/^Zoobot$/, 'galaxy zoo morphology'],
  [/^SED fit$/, 'spectral energy distribution template model flux'],
];

const norm = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2212\u2013\u2014]/g, '-')
  .toLowerCase();  // drops accents (combining marks); minus and dashes become '-'
function fingerprint(ids) {  // 32-bit FNV-1a of the ids joined by commas, as scripts/export_viz.py writes it
  let x = 0x811c9dc5;
  for (const b of new TextEncoder().encode(ids.join(','))) x = Math.imul(x ^ b, 0x01000193) >>> 0;
  return x.toString(16).padStart(8, '0');
}

// ---------- colour by: the quick picks plus every column of the catalogue ----------
// CB.cols: key -> {key, label, unit, group, kind, scale, coverage, mid?, flip?, cats?, note?, file?};
// CB.raw: key -> the JSON array of a loaded group file, until column(key) converts it into
// CB.vals: key -> Float64Array aligned with D.pts (NaN = no value).
const CB = {key: 'p:mag_vis', target: 'cb', axisGroup: null, scale: 'linear', range: 'robust', drawn: null, legend: null, cols: new Map(),
  raw: new Map(), vals: new Map(), sorted: new Map(), files: new Map(), meta: null, note: '', opts: [], shown: [],
  active: -1, prefetching: false, metaLoading: false, metaFailed: false};

function column(key) {  // the values of a column, or undefined while its group file is not loaded
  let v = CB.vals.get(key);
  if (!v && CB.raw.has(key)) {  // converted on first use, so loading a group stays cheap
    v = Float64Array.from(CB.raw.get(key), (x) => (x == null ? NaN : x));
    CB.vals.set(key, v);
    CB.raw.delete(key);
  }
  return v;
}

function addPresets() {
  for (const [field, p] of Object.entries(PRESETS)) {
    const v = Float64Array.from(D.pts, (pt) => (pt[field] == null ? NaN : Number(pt[field])));
    const coverage = v.reduce((m, x) => m + (x === x), 0);
    if (!coverage) continue;  // not in this export
    const cats = p.cats && p.cats.map((k) => ({...k, count: v.reduce((m, x) => m + (x === k.value), 0)}));
    CB.cols.set(`p:${field}`, {kind: 'continuous', unit: '', ...p, key: `p:${field}`, group: 'Quick picks',
      scale: 'linear', coverage, cats});
    CB.vals.set(`p:${field}`, v);
  }
  buildList();
}

async function initCatalog() {  // catalog/meta.json, if it was written for these points
  if (CB.meta || CB.metaLoading) return;
  CB.metaLoading = true;
  let meta;
  try {
    meta = await getJSON('catalog/meta.json');
  } catch (e) {
    if (e.status === 404) return;  // an export from before the catalogue: the quick picks only
    CB.metaFailed = true;  // a network or server error, or bad JSON: openPicker() tries again
    CB.note = 'The catalogue could not be loaded, so only the quick picks are offered; opening this menu tries again.';
    console.warn(`catalog/meta.json could not be loaded (${e.message}); opening the colour-by menu tries again.`);
    return renderFoot();
  } finally {
    CB.metaLoading = false;
  }
  CB.metaFailed = false;
  CB.note = '';
  renderFoot();
  if (!Array.isArray(meta.columns) || !meta.columns.length) return;
  if (meta.n !== D.pts.length || meta.fingerprint !== fingerprint(D.pts.map((p) => p.id))) {
    CB.note = 'The catalogue was exported for another set of points, so only the quick picks are offered.';
    console.warn(`catalog/meta.json: ${CB.note}`);
    return renderFoot();
  }
  CB.meta = meta;
  for (const c of meta.columns) CB.cols.set(c.key, {...c, unit: c.unit || ''});
  buildList();
  if (!$('#cb-pop').hidden || D.sheets.every((im) => im.complete)) idle(prefetch);
}

function loadFile(file) {  // one group of columns; the promise is shared by every caller
  let p = CB.files.get(file);
  if (!p) {
    p = getJSON(file).then((g) => {
      if (g.n !== D.pts.length || g.fingerprint !== CB.meta.fingerprint) throw new Error(`${file}: other points`);
      for (const [k, a] of Object.entries(g.columns)) if (!CB.vals.has(k)) CB.raw.set(k, a);
    });
    CB.files.set(file, p);
    p.catch(() => CB.files.delete(file));  // try again at the next pick
  }
  return p;
}

function prefetch() {  // after the sprites, or when the picker opens: every group, smallest first
  if (CB.prefetching || !CB.meta) return;
  CB.prefetching = true;
  (async () => {
    for (const g of [...CB.meta.groups].sort((a, b) => a.bytes - b.bytes)) {
      try { await loadFile(g.file); } catch (e) {
        console.warn(`${g.file} could not be loaded (${e.message}); it is tried again when one of its columns is picked.`);
      }
    }
  })();
}

async function colourBy(key) {
  const c = CB.cols.get(key);
  if (!c) return;
  CB.key = key;
  CB.scale = c.scale === 'log' ? 'log' : 'linear';
  syncControls();
  if (!column(key)) {
    legendMessage(c, 'Loading…');
    try { await loadFile(c.file); } catch (e) {
      console.warn(`${c.file} could not be loaded (${e.message}).`);
      if (CB.key !== key) return;
      if (CB.drawn) {  // keep showing the column that is drawn, and say what failed
        [CB.key, CB.scale] = [CB.drawn, CB.legend.log ? 'log' : 'linear'];
        syncControls();
        renderLegend();
      }
      $('#legend').append(h('span', {class: 'lg-error', role: 'alert'}, `Could not load “${c.label}”. Pick it again to retry.`));
      return;
    }
    if (CB.key !== key) return;  // another column was picked meanwhile
    syncControls();
  }
  colorize();
  redraw();
  colourChanged();
}

function positive(key) {  // does the column have a value > 0 (so a log scale is possible)?
  const c = CB.cols.get(key), v = column(key);
  if (c.hasPos == null && v) c.hasPos = v.some((x) => x > 0);
  return c.hasPos ?? c.scale === 'log';
}

function sortedValues(key, log) {  // finite (log10) values, ascending; cached per column and scale
  const id = `${log ? 'log' : 'lin'}:${key}`;
  let s = CB.sorted.get(id);
  if (!s) {
    const v = column(key), out = new Float64Array(v.length);
    let m = 0;
    for (let i = 0; i < v.length; i++) {
      const x = log ? (v[i] > 0 ? Math.log10(v[i]) : NaN) : v[i];
      if (x === x) out[m++] = x;
    }
    s = out.subarray(0, m).sort();  // typed arrays sort numerically
    CB.sorted.set(id, s);
  }
  return s;
}

function quantile(s, p) {  // linear interpolation between order statistics, as numpy.percentile
  const x = p * (s.length - 1), k = Math.floor(x);
  return k + 1 < s.length ? s[k] + (s[k + 1] - s[k]) * (x - k) : s[s.length - 1];
}

function colorize() {
  const c = CB.cols.get(CB.key), v = column(CB.key), n = D.pts.length, bins = new Int16Array(n);
  const L = {key: CB.key, nan: 0, nonpos: 0};
  let colors, prio, colorsBy;  // colorsBy: each plot's colours (PALETTES), bin for bin
  if (c.cats) {
    const idx = new Map(c.cats.slice(0, QUAL.length).map((k, j) => [k.value, j]));
    const other = c.cats.length > QUAL.length ? QUAL.length : -1;
    colors = QUAL.slice(0, Math.min(QUAL.length, c.cats.length));
    if (other >= 0) colors.push(OTHER);
    for (let i = 0; i < n; i++) bins[i] = v[i] !== v[i] ? -1 : idx.get(v[i]) ?? other;
    L.counts = colors.map(() => 0);
    for (let i = 0; i < n; i++) if (bins[i] >= 0) L.counts[bins[i]]++;
    L.items = colors.map((col, j) => [col, j === other ? `Other (${c.cats.length - QUAL.length} values)`
      : c.cats[j].label, L.counts[j]]);
    prio = (b) => -L.counts[b];  // the rarer category on top
    colorsBy = Object.fromEntries(Object.keys(PALETTES).map((n) => [n, colors]));  // one set for both plots
  } else {
    const log = CB.scale === 'log' && positive(CB.key), s = sortedValues(CB.key, log), m = s.length;
    const full = CB.range === 'full' || m < 2;
    let lo = full ? s[0] : quantile(s, 0.01), hi = full ? s[m - 1] : quantile(s, 0.99);
    if (!(hi > lo)) [lo, hi] = [s[0], s[m - 1]];
    if (!(hi > lo)) [lo, hi] = [lo - 0.5, lo + 0.5];  // a single value
    let mid = c.mid === 'median' ? quantile(s, 0.5) : c.mid == null ? null : !log ? c.mid
      : c.mid > 0 ? Math.log10(c.mid) : null;
    // diverging only about a midpoint well inside the range; symmetric about it
    if (mid != null && !(mid - lo >= 0.15 * (hi - lo) && hi - mid >= 0.15 * (hi - lo))) mid = null;
    if (mid != null) {
      const half = Math.max(mid - lo, hi - mid);
      [lo, hi] = [mid - half, mid + half];
    }
    const rampOf = (pal) => (mid != null ? (c.reverse ? [...pal.div].reverse() : pal.div) : pal.seq);
    const ramps = Object.fromEntries(Object.values(PALETTES).map((pal) => [pal.name, rampOf(pal)]));
    colorsBy = Object.fromEntries(Object.entries(ramps).map(([n, r]) => [n, Array.from({length: NB}, (_, k) => rampColor(r, k / (NB - 1)))]));
    colors = colorsBy.map;
    for (let i = 0; i < n; i++) {
      const x = log ? (v[i] > 0 ? Math.log10(v[i]) : NaN) : v[i];
      if (x !== x) { bins[i] = -1; continue; }
      const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
      bins[i] = Math.round((c.flip ? 1 - t : t) * (NB - 1));
    }
    if (log) for (let i = 0; i < n; i++) L.nonpos += v[i] <= 0;
    // values at a floor (SFR ≈ 0 in the SED fit) stand for anything below it: "≤ floor", counted
    const floor = !log && c.floor != null ? c.floor : null;
    let nFloor = 0;
    if (floor != null) for (let i = 0; i < n; i++) nFloor += v[i] <= floor;
    Object.assign(L, {log, lo, hi, mid, ramps, clipLo: s[0] < lo || (nFloor > 0 && lo <= floor),
      clipHi: s[m - 1] > hi, floor: nFloor ? floor : null, nFloor});
    if (nFloor) {
      const t = Math.min(1, Math.max(0, (floor - lo) / (hi - lo)));
      const b = Math.round((c.flip ? 1 - t : t) * (NB - 1));
      L.floorColors = Object.values(colorsBy).map((cs) => cs[b]);
    }
    // strongest departures (diverging) or highest values (sequential) on top
    prio = mid != null ? (b) => Math.abs(b - (NB - 1) / 2) : (b) => b;
  }
  for (let i = 0; i < n; i++) L.nan += v[i] !== v[i];
  // draw order, bucketed by colour: no value first (beneath), then by priority
  const buckets = Array.from({length: colors.length + 1}, () => []);
  for (let i = 0; i < n; i++) buckets[bins[i] + 1].push(i);
  const binOrder = colors.map((_, b) => b).sort((a, b) => prio(a) - prio(b) || a - b);
  const order = new Int32Array(n);
  let k = 0;
  for (const b of [-1, ...binOrder]) for (const i of buckets[b + 1]) order[k++] = i;
  Object.assign(D, {bins, binColors: colors, binColorsBy: colorsBy, order});
  CB.drawn = CB.key;
  CB.legend = L;
  renderLegend();
}

function legendTitle(c, log) {
  const unit = [c.unit, log && 'log scale'].filter(Boolean).join(' · ');
  return h('span', {class: 'lg-title'}, h('strong', {}, c.label), unit && h('span', {class: 'muted'}, unit));
}

function legendMessage(c, msg) {
  $('#legend').replaceChildren(legendTitle(c, false), h('span', {class: 'muted'}, msg));
}

// The legend: the column's name, its categories (one set for both plots), the objects with no value and a
// note in the row under the toolbar; a continuous scale's colour bar, in each plot's own ramp, with its tick
// values in the plot's head (#legend-map, #legend-plot)
function renderLegend() {
  const c = CB.cols.get(CB.drawn), L = CB.legend, el = $('#legend');
  const item = (color, label, n, cls = 'dot') => h('span', {class: 'lg-item'},
    h('i', {class: cls, style: `background:${color}`}), label, h('span', {class: 'muted'}, n.toLocaleString()));
  const parts = [legendTitle(c, L.log)];
  const inv = (x) => (L.log ? 10 ** x : x);
  const ticks = c.cats ? null : [`${L.clipLo ? '≤ ' : ''}${fmtSig(inv(L.lo), 3)}`, fmtSig(inv(L.mid ?? (L.lo + L.hi) / 2), 3),
    `${L.clipHi ? '≥ ' : ''}${fmtSig(inv(L.hi), 3)}`];
  const ends = c.cats ? null : c.ends || (L.mid != null && c.group === 'Colours' ? ['bluer', 'redder'] : null);
  for (const n of Object.keys(PALETTES)) {  // each plot's own bar, in its head: low value, the ramp, high value
    const box = $(`#legend-${n}`);
    if (!box) continue;
    box.hidden = !!c.cats;
    if (c.cats) { box.replaceChildren(); continue; }
    // flipped (magnitudes: brighter is lighter) the bar runs light to dark, still low to high values
    const stops = c.flip ? [...L.ramps[n]].reverse() : L.ramps[n];
    box.replaceChildren(h('span', {class: 'pl-tick'}, ends ? ends[0] : ticks[0]),
      h('span', {class: 'lg-bar', style: `background:linear-gradient(to right, ${stops.join(', ')})`}),
      h('span', {class: 'pl-tick'}, ends ? ends[1] : ticks[2]));
    box.title = `${c.label}: ${ticks.join(' · ')}${L.log ? ' (log scale)' : ''}, in this plot's colours`;
  }
  // the values, once, beside the column's name (the bars in the plots' heads)
  if (!c.cats) parts.push(h('span', {class: 'lg-ticks lg-values'}, ticks.map((s) => h('span', {}, s))),
    ends && h('span', {class: 'lg-ends muted'}, ends.map((s) => h('span', {class: 'lg-end'}, s))));
  if (c.cats) parts.push(...L.items.map(([color, label, n]) => item(color, label, n)));
  else if (L.nFloor) {
    parts.push(h('span', {class: 'lg-item'}, h('span', {class: 'lg-dots', title: 'On the UMAP and on the plot'}, L.floorColors.map((col) => h('i', {class: 'dot', style: `background:${col}`}))),
      `${c.floor_label || 'At the floor'} (≤ ${fmtSig(L.floor, 3)})`, h('span', {class: 'muted'}, L.nFloor.toLocaleString())));
  }
  const none = L.nan + L.nonpos;
  if (none) {
    parts.push(item(T.noneLight, L.nonpos ? (L.nan ? 'no value or ≤ 0' : '≤ 0 (not on a log scale)') : 'no value', none,
      'dot none'));
  }
  if (c.note) parts.push(h('span', {class: 'lg-note muted', title: c.note}, c.note));
  el.replaceChildren(...parts.filter(Boolean));
  el.title = c.cats ? 'The same category colours on both plots.' : 'Each plot shows the scale in its own colours, in its head.';
}

// ---------- the colour-by picker: a searchable, grouped listbox ----------
// the picker's targets: the colour-by button, and the x and y axis buttons on the plot
const pickerBtn = (t) => (t === 'cb' ? $('#cb-button') : $(`#ax-${t} .ax-btn`));
const pickerHost = (t) => (t === 'cb' ? $('#picker') : $(`#ax-${t}`));
const targetKey = (t = CB.target) => (t === 'cb' ? CB.key : V.ax[t].key);
const optCol = (key) => CB.cols.get(key) || (CB.axisGroup && CB.axisGroup.cols.get(key));

function initPicker() {
  const input = $('#cb-search'), list = $('#cb-list');
  for (const t of ['cb', 'x', 'y']) {
    const btn = pickerBtn(t);
    btn.addEventListener('click', () => ($('#cb-pop').hidden || CB.target !== t ? openPicker(t) : closePicker()));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); openPicker(t); }
    });
  }
  input.addEventListener('input', filterList);
  input.addEventListener('keydown', pickerKey);
  list.addEventListener('click', (e) => {
    const o = e.target.closest('[role="option"]');
    if (o) choose(o.dataset.key);
  });
  list.addEventListener('mousemove', (e) => {
    const o = e.target.closest('[role="option"]');
    if (o && o !== CB.shown[CB.active]) setActive(CB.shown.indexOf(o), false);
  });
  document.addEventListener('pointerdown', (e) => {  // a press outside the open picker closes it
    const host = e.target.closest('.picker');
    if (!host || !host.contains($('#cb-pop'))) closePicker(false);
  });
  for (const b of document.querySelectorAll('#cb-scale button, #cb-range button')) {
    b.addEventListener('click', () => {
      if (b.dataset.scale) CB.scale = b.dataset.scale; else CB.range = b.dataset.range;
      syncControls();
      if (CB.drawn === CB.key) { colorize(); redraw(); }
    });
  }
}

function buildList() {  // one group per heading; the quick picks first
  const groups = new Map();
  for (const c of CB.cols.values()) {
    if (!groups.has(c.group)) groups.set(c.group, []);
    groups.get(c.group).push(c);
  }
  CB.opts = [];
  $('#cb-list').replaceChildren(...[...groups].map(([g, cols], gi) => h('div', {role: 'group',
    'aria-labelledby': `cbg-${gi}`, class: 'pk-group'},
  h('div', {class: 'pk-head', id: `cbg-${gi}`}, g),
  cols.map((c) => {
    const text = [c.label, c.unit, c.group, c.key.replace(/_/g, ' ')].join(' ');
    c.hay = norm(`${text} ${ALSO.filter(([re]) => re.test(c.label) || re.test(c.group)).map(([, w]) => w).join(' ')}`);
    c.hay += ` ${c.hay.replace(/\s*-\s*/g, '-')}`;  // "g-r" finds "g − r"
    const o = h('div', {role: 'option', id: `cbo-${CB.opts.length}`, class: 'pk-opt', 'data-key': c.key,
      'aria-selected': String(c.key === CB.key), title: c.note || null},
    h('span', {class: 'pk-label'}, c.label), c.unit && h('span', {class: 'pk-unit'}, c.unit),
    h('span', {class: 'pk-cov', title: `${c.coverage.toLocaleString()} of ${D.pts.length.toLocaleString()} objects`
      + ' have a value'}, c.coverage.toLocaleString()));
    CB.opts.push(o);
    return o;
  }))));
  if (!$('#cb-pop').hidden) filterList();
  renderFoot();
}

function filterList() {
  const terms = norm($('#cb-search').value).split(/\s+/).filter(Boolean);
  CB.shown = [];
  for (const g of $('#cb-list').children) {
    let any = false;
    for (const o of g.querySelectorAll('[role="option"]')) {
      const ok = terms.every((t) => optCol(o.dataset.key).hay.includes(t));
      o.hidden = !ok;
      if (ok) { CB.shown.push(o); any = true; }
    }
    g.hidden = !any;
  }
  const cur = CB.shown.findIndex((o) => o.dataset.key === targetKey());
  setActive(terms.length || cur < 0 ? (CB.shown.length ? 0 : -1) : cur, true);
  renderFoot();
}

function renderFoot() {
  const q = $('#cb-search').value.trim(), all = CB.opts.length;
  const text = !q ? `${all} column${all === 1 ? '' : 's'} · the numbers are how many objects have a value`
    : CB.shown.length ? `${CB.shown.length} of ${all} columns match` : `No column matches “${q}”.`;
  $('#cb-foot').textContent = CB.note ? `${text}. ${CB.note}` : text;
}

function setActive(k, scroll = true) {
  const prev = CB.shown[CB.active];
  if (prev) prev.classList.remove('active');
  CB.active = k;
  const o = CB.shown[k], input = $('#cb-search');
  if (!o) return input.removeAttribute('aria-activedescendant');
  o.classList.add('active');
  input.setAttribute('aria-activedescendant', o.id);
  if (scroll) o.scrollIntoView({block: 'nearest'});
}

function pickerKey(e) {
  const n = CB.shown.length, step = {ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10}[e.key];
  if (step) {
    e.preventDefault();
    if (n) setActive(Math.min(n - 1, Math.max(0, CB.active + step)));
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (CB.shown[CB.active]) choose(CB.shown[CB.active].dataset.key);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closePicker();
  } else if (e.key === 'Tab') closePicker(false);
}

// The axes' own group, listed first when the picker chooses an axis: the UMAP coordinates
function axisGroup() {
  if (!CB.axisGroup) {
    const cols = new Map(['u:x', 'u:y'].map((key) => [key, {...axisCol(key), group: 'UMAP',
      hay: norm(`${axisCol(key).label} umap embedding manifold`)}]));
    const el = h('div', {role: 'group', 'aria-labelledby': 'cbg-axis', class: 'pk-group'},
      h('div', {class: 'pk-head', id: 'cbg-axis'}, 'UMAP'),
      [...cols.values()].map((c) => h('div', {role: 'option', id: `cbo-${c.key.replace(':', '-')}`, class: 'pk-opt',
        'data-key': c.key, 'aria-selected': 'false'}, h('span', {class: 'pk-label'}, c.label),
      h('span', {class: 'pk-cov', title: 'Every object has a value'}, D.pts.length.toLocaleString()))));
    CB.axisGroup = {el, cols};
  }
  return CB.axisGroup;
}

function openPicker(target = 'cb') {
  const pop = $('#cb-pop'), input = $('#cb-search'), list = $('#cb-list');
  if (!pop.hidden && CB.target !== target) closePicker(false);
  CB.target = target;
  pickerHost(target).append(pop);  // the one popover opens under its button, or above it low on the page
  pop.classList.toggle('up', pickerHost(target).getBoundingClientRect().top > window.innerHeight * 0.55);
  pop.style.left = '';
  const g = axisGroup().el;
  if (target === 'cb') g.remove(); else if (list.firstChild !== g) list.prepend(g);
  list.setAttribute('aria-label', target === 'cb' ? 'Colour by' : `${target} axis`);
  for (const o of list.querySelectorAll('[role="option"]')) o.setAttribute('aria-selected', String(o.dataset.key === targetKey()));
  pop.hidden = false;
  pickerBtn(target).setAttribute('aria-expanded', 'true');
  const over = pop.getBoundingClientRect().right - (window.innerWidth - 8);  // kept inside the window
  if (over > 0) pop.style.left = `${-over}px`;
  input.value = '';
  filterList();
  const o = CB.shown[CB.active];
  if (o) o.scrollIntoView({block: 'center'});
  input.focus();
  if (CB.metaFailed) initCatalog();  // the catalogue failed to load: try again
  prefetch();
}

function closePicker(focusButton = true) {
  if ($('#cb-pop').hidden) return;
  $('#cb-pop').hidden = true;
  pickerBtn(CB.target).setAttribute('aria-expanded', 'false');
  if (focusButton) pickerBtn(CB.target).focus();
}

function choose(key) {
  closePicker();
  if (CB.target === 'cb') colourBy(key); else setAxis(CB.target, key);
}

function syncControls() {  // the button, the selected option and the two toggles follow CB
  const c = CB.cols.get(CB.key);
  if (!c) return;
  const cont = !c.cats, canLog = cont && positive(CB.key);
  if (!canLog) CB.scale = 'linear';
  $('#cb-current').textContent = c.label;
  $('#cb-button').title = `${c.label}${c.unit ? ` (${c.unit})` : ''}`;
  for (const o of CB.opts) o.setAttribute('aria-selected', String(o.dataset.key === CB.key));
  for (const b of document.querySelectorAll('#cb-scale button')) {
    b.disabled = !cont || (b.dataset.scale === 'log' && !canLog);
    b.title = !cont ? 'Categories have no scale' : b.disabled ? 'A log scale needs values above 0' : '';
    b.setAttribute('aria-pressed', String(cont && b.dataset.scale === CB.scale));
  }
  for (const b of document.querySelectorAll('#cb-range button')) {
    b.disabled = !cont;
    b.setAttribute('aria-pressed', String(cont && b.dataset.range === CB.range));
  }
}

function valueText(c, x) {  // the tooltip's value of column c
  if (x !== x) return ['no value', ''];
  if (c.cats) return [(c.cats.find((k) => k.value === x) || {label: fmtSig(x)}).label, ''];
  if (c.floor != null && x <= c.floor) return [`≤ ${fmtSig(c.floor)}`, c.unit];  // below the floor: not measured
  return [fmtSig(x), c.unit];
}
