// Wavelength coverage panel: every facility's instrument ranges from the UV to millimetres, the ground-based
// atmospheric windows, and the target's redshifted key lines with the instruments that cover each.
import { html, svg, legend, crosshair } from './charts.js';
import {
  LINES, observedUm, atmosphere, modesCovering, union, splitByWindows, lineTable, isImaging, isSpectro, umToGhz,
} from './lines.js';

const X_MIN = 0.09;    // microns
const X_MAX = 12000;
const FAC_ORDER = ['jwst', 'hst', 'keck1', 'keck2', 'gemini_north', 'gemini_south', 'alma', 'subaru', 'cfht', 'irtf', 'ukirt', 'jcmt', 'sma'];
const SHORT = { jwst: 'JWST', hst: 'HST', keck1: 'Keck I', keck2: 'Keck II', gemini_north: 'Gemini N', gemini_south: 'Gemini S', alma: 'ALMA' };
const TICKS = [[0.1, '0.1 µm'], [0.3, '0.3'], [1, '1 µm'], [3, '3'], [10, '10 µm'], [30, '30'], [100, '100 µm'], [300, '300'], [1000, '1 mm'], [3000, '3 mm'], [10000, '1 cm']];
const zChoice = new Map();

export function fmtUm(um) {
  if (!Number.isFinite(um)) return '–';
  if (um < 1) return `${Math.round(um * 1000)} nm`;
  if (um < 300) return `${um < 10 ? um.toFixed(3) : um.toFixed(1)} µm`;
  return `${(um / 1000).toFixed(3)} mm (${umToGhz(um).toFixed(1)} GHz)`;
}

function zOptions(t) {
  const out = [];
  if (Number.isFinite(t.zsrc)) out.push({ id: 'src', z: t.zsrc, label: `Source z = ${t.zsrc}` });
  if (Number.isFinite(t.z)) {
    const kind = { lens: 'Deflector z', spec: 'z (spectroscopic)', phot: 'z (photometric)' }[t.zkind] || 'z';
    out.push({ id: 'cat', z: t.z, label: `${kind} = ${t.z}` });
  }
  out.push({ id: 'rest', z: 0, label: 'Rest frame' });
  return out;
}

export function renderCoverage(host, state) {
  host.replaceChildren();
  const t = state.target;
  if (!t || !state.reg || !state.rows) return;
  const opts = zOptions(t);
  const key = `${t.ra},${t.dec}`;
  const pick = opts.find((o) => o.id === zChoice.get(key)) || opts[0];

  const head = html('div', { class: 'controls' }, host);
  html('span', { class: 'muted' }, head, 'Lines at');
  const seg = html('div', { class: 'seg', role: 'group', 'aria-label': 'Redshift of the lines' }, head);
  for (const o of opts) html('button', { type: 'button', 'data-z': o.id, 'aria-pressed': String(o === pick) }, seg, o.label);
  seg.addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-z]');
    if (!b) return;
    zChoice.set(key, b.dataset.z);
    renderCoverage(host, state);
  });
  if (t.zkind === 'lens') {
    html('p', { class: 'caveat' }, host, Number.isFinite(t.zsrc)
      ? 'The catalogue redshift is the lens (deflector) galaxy’s; “Source z” is the value typed above for the lensed source.'
      : 'The catalogue redshift is the lens (deflector) galaxy’s. Type the lensed source’s redshift in “Source z” above to place the source’s lines.');
  } else if (pick.id === 'rest') {
    html('p', { class: 'caveat' }, host, 'No redshift given: lines are at their rest wavelengths. Type a redshift in “Source z” above.');
  }

  const facIds = FAC_ORDER.filter((f) => state.reg.facilities[f] && state.rows.some((r) => r.facility === f && Number.isFinite(r.wl_min_um)));
  legend(host, [
    { kind: 'bar', color: 'var(--accent)', label: 'imaging' },
    { kind: 'bar', color: 'var(--series-2)', label: 'spectroscopy (incl. IFU, slitless, interferometry)' },
    { kind: 'bar', color: 'rgba(156, 156, 156, 0.35)', label: 'ground: outside the atmospheric windows' },
    { kind: 'swatch', color: 'var(--ink)', label: 'line covered' },
    { kind: 'swatch', color: 'transparent', border: 'var(--ink)', label: 'covered, but in an atmospheric absorption band' },
  ]);
  const chart = html('div', { class: 'chart', id: 'coverage-chart' }, host);
  const table = lineTable(state.rows, pick.z, facIds);
  draw(chart, state, facIds, pick.z, table);
  html('p', { class: 'caveat' }, host, 'Atmospheric windows are approximate (optical to J, H, K, L, M, N and Q bands from a high, dry site); transmission varies inside them. ALMA’s bands are the receivers’ ranges. Wavelength ranges are each mode’s full range from the facility registry; check filters, gratings and the exposure time calculators.');
  drawTable(host, table, pick);
  drawRanges(host, state, facIds);
}

function draw(host, state, facIds, z, table) {
  const W = Math.max(320, Math.round(host.clientWidth || 900));
  const narrow = W < 640;
  const rowH = 22;
  const trackH = 6;
  const plot = { l: narrow ? 64 : 92, r: W - 14, t: 48 };
  plot.b = plot.t + facIds.length * rowH;
  const H = plot.b + 28;
  const root = svg('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img',
    'aria-label': `Wavelength coverage of ${facIds.length} facilities from 0.1 µm to 1 cm, with ${LINES.length} key lines at z = ${z}` }, host);
  const l0 = Math.log10(X_MIN);
  const l1 = Math.log10(X_MAX);
  const lx = (um) => plot.l + ((Math.log10(um) - l0) / (l1 - l0)) * (plot.r - plot.l);
  const ux = (px) => 10 ** (l0 + ((px - plot.l) / (plot.r - plot.l)) * (l1 - l0));

  for (const [um, lab] of TICKS) {
    const x = lx(um);
    svg('line', { class: 'grid', x1: x, x2: x, y1: plot.t, y2: plot.b }, root);
    if (!narrow || /µm|mm|cm/.test(lab)) svg('text', { x, y: plot.b + 16, 'text-anchor': 'middle' }, root, lab);
  }
  svg('line', { class: 'axis', x1: plot.l, x2: plot.r, y1: plot.b, y2: plot.b }, root);

  facIds.forEach((f, i) => {
    const y0 = plot.t + i * rowH;
    const fac = state.reg.facilities[f];
    svg('text', { x: plot.l - 8, y: y0 + rowH / 2 + 4, 'text-anchor': 'end', class: 'ink' }, root, SHORT[f] || fac.name);
    const mine = state.rows.filter((r) => r.facility === f && Number.isFinite(r.wl_min_um));
    const ground = fac.kind !== 'space';
    const tracks = [[mine.filter(isImaging), 'var(--accent)', y0 + 4], [mine.filter(isSpectro), 'var(--series-2)', y0 + 6 + trackH]];
    for (const [list, color, y] of tracks) {
      const u = union(list.map((r) => [r.wl_min_um, r.wl_max_um]));
      const pieces = ground ? splitByWindows(u) : u.map(([a, b]) => [a, b, true]);
      for (const [a, b, ok] of pieces) {
        const x0 = lx(Math.max(a, X_MIN));
        const x1 = lx(Math.min(b, X_MAX));
        if (x1 <= x0) continue;
        svg('rect', { x: x0, y, width: Math.max(1.5, x1 - x0), height: trackH, rx: 2, fill: ok ? color : 'rgba(156, 156, 156, 0.35)' }, root);
      }
    }
  });

  // Lines: a rule each, labels on up to three rows without overlaps, a dot where a facility covers it.
  const slots = [-Infinity, -Infinity, -Infinity];
  const visible = table.filter((e) => e.um >= X_MIN && e.um <= X_MAX).sort((a, b) => a.um - b.um);
  for (const e of visible) {
    const x = lx(e.um);
    svg('line', { x1: x, x2: x, y1: plot.t - 4, y2: plot.b, stroke: 'var(--ink-2)', 'stroke-width': 1, 'stroke-dasharray': e.line.broad ? '1 3' : '3 3', 'stroke-opacity': 0.7 }, root);
    const w = e.line.label.length * 6.2;
    const k = slots.findIndex((end) => x - w / 2 > end + 4);
    if (k >= 0) {
      slots[k] = x + w / 2;
      svg('text', { x, y: 12 + k * 13, 'text-anchor': 'middle', class: 'ink' }, root, e.line.label);
    }
    for (const f of e.facilities) {
      const i = facIds.indexOf(f.facility);
      if (i < 0) continue;
      const cy = plot.t + i * rowH + rowH / 2;
      const through = f.sky !== 'absorbed';
      svg('circle', { cx: x, cy, r: 4, fill: through ? 'var(--ink)' : 'var(--surface)', stroke: through ? 'var(--surface)' : 'var(--ink)', 'stroke-width': through ? 2 : 1.5 }, root);
    }
  }

  // Hover: any wavelength, the facilities and instruments covering it.
  const n = 600;
  const xs = Array.from({ length: n }, (_, i) => plot.l + (i / (n - 1)) * (plot.r - plot.l));
  crosshair({
    host, root, plot, n, top: plot.t - 4, bottom: plot.b,
    xOf: (i) => xs[i],
    indexAt: (px) => Math.round(((px - plot.l) / (plot.r - plot.l)) * (n - 1)),
    markers: (i) => {
      const um = ux(xs[i]);
      const hits = modesCovering(state.rows, um, facIds);
      return [...new Set(hits.map((h) => h.row.facility))].map((f) => ({ y: plot.t + facIds.indexOf(f) * rowH + rowH / 2, color: 'var(--ink)' }));
    },
    tooltip: (i) => {
      const um = ux(xs[i]);
      const hits = modesCovering(state.rows, um, facIds);
      const byFac = new Map();
      for (const h of hits) {
        const s = byFac.get(h.row.facility) || new Set();
        s.add(h.row.instrument);
        byFac.set(h.row.facility, s);
      }
      const rows = [...byFac].map(([f, s]) => ({ value: SHORT[f] || f, label: [...s].slice(0, 4).join(', ') + (s.size > 4 ? ', …' : '') }));
      const sky = atmosphere(um);
      if (sky !== 'mm') rows.push({ value: sky === 'window' ? 'window' : 'absorbed', label: 'atmosphere (ground)' });
      if (!byFac.size) rows.unshift({ value: 'none', label: 'no instrument here' });
      return { head: `${fmtUm(um)}${z ? ` · rest ${fmtUm(um / (1 + z))}` : ''}`, rows };
    },
  });
}

function drawTable(host, table, pick) {
  const wrap = html('div', { class: 'table-scroll' }, host);
  const tbl = html('table', { class: 'data', id: 'lines-table' }, wrap);
  html('caption', {}, tbl, `Key lines at ${pick.id === 'rest' ? 'rest wavelength' : pick.label} and the instruments that cover them`);
  const hr = html('tr', {}, html('thead', {}, tbl));
  for (const [h, num] of [['Line'], ['Rest', true], ['Observed', true], ['Covered by']]) html('th', { scope: 'col', class: num ? 'num' : '' }, hr, h);
  const tb = html('tbody', {}, tbl);
  for (const e of table) {
    const tr = html('tr', { 'data-line': e.line.id }, tb);
    html('td', {}, tr, e.line.label + (e.line.broad ? ' (continuum)' : ''));
    html('td', { class: 'num' }, tr, fmtUm(e.rest_um));
    html('td', { class: 'num' }, tr, fmtUm(e.um));
    const td = html('td', {}, tr);
    if (!e.facilities.length) {
      html('span', { class: 'muted' }, td, e.um < 0.1 ? 'not covered (below 0.1 µm)' : 'not covered');
      continue;
    }
    e.facilities.forEach((f, k) => {
      if (k) td.append(' · ');
      const s = html('span', { title: [...f.instruments].map(([ins, modes]) => `${ins}: ${modes.join('; ')}`).join('\n') }, td);
      html('b', {}, s, SHORT[f.facility] || f.name);
      s.append(` ${[...f.instruments.keys()].join(', ')}`);
      if (f.sky === 'absorbed') html('span', { class: 'muted' }, s, ' (in an atmospheric absorption band)');
    });
  }
}

function drawRanges(host, state, facIds) {
  const d = html('details', { class: 'table-view' }, host);
  html('summary', {}, d, 'Table view: wavelength range of every instrument mode');
  const rows = state.rows.filter((r) => facIds.includes(r.facility));
  const wrap = html('div', { class: 'table-scroll' }, d);
  const tbl = html('table', { class: 'data' }, wrap);
  const hr = html('tr', {}, html('thead', {}, tbl));
  for (const h of ['Facility', 'Instrument', 'Mode', 'From', 'To']) html('th', { scope: 'col' }, hr, h);
  const tb = html('tbody', {}, tbl);
  for (const r of rows) {
    const tr = html('tr', {}, tb);
    html('td', {}, tr, SHORT[r.facility] || r.facilityName);
    html('td', {}, tr, r.instrument);
    html('td', {}, tr, r.mode);
    html('td', { class: 'num' }, tr, Number.isFinite(r.wl_min_um) ? fmtUm(r.wl_min_um) : 'see notes');
    html('td', { class: 'num' }, tr, Number.isFinite(r.wl_max_um) ? fmtUm(r.wl_max_um) : '');
  }
}

export { observedUm };
