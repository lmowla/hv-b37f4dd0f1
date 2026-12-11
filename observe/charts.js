// SVG charts for the Observe window: nightly altitude, usable-hours strip, space windows. No dependencies.
// Each draw function clears its host and redraws at the host's width; main.js redraws on resize.
// Colours come from observe.css classes and tokens; text always uses the ink tokens, never a series colour.
import { hm, lstHM, deg, am, hours, hoursInt, niceDate, monthLabel } from './fmt.js';

const NS = 'http://www.w3.org/2000/svg';
const DAY = 86400e3;
const SIDEREAL_RATE = 1.00273790935;

export const COLORS = {
  accent: 'var(--accent)', series2: 'var(--series-2)', ink2: 'var(--ink-2)', axis: 'var(--axis)',
  dim: 'var(--accent-dim)', marginal: 'var(--accent-soft)',
};
const CONFIG_RAMP = ['#3f7a5c', '#5a9670', '#5fa583', '#a4cfb1', '#d2e8d8'];  // sage, compact to extended  // ordinal slate, compact to extended
const CONFIG_INK = ['#ffffff', '#ffffff', '#2e2925', '#2e2925', '#2e2925'];
const SKY = ['#efeae0', '#e3dccf', '#ddd5c6', '#d6cebd', '#d0c7b5'];  // cream to greige  // day, twilights, night: lighter to darker
const SKY_NAMES = ['Day', 'Civil twilight', 'Nautical twilight', 'Astronomical twilight', 'Night'];

export function svg(tag, attrs = {}, parent = null, text = null) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v);
  if (text !== null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}

export function html(tag, attrs = {}, parent = null, text = null) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else e.setAttribute(k, v);
  }
  if (text !== null) e.textContent = text;
  if (parent) parent.appendChild(e);
  return e;
}

function lin(d0, d1, r0, r1) {
  const k = d1 === d0 ? 0 : (r1 - r0) / (d1 - d0);
  const f = (v) => r0 + (v - d0) * k;
  f.invert = (p) => (k === 0 ? d0 : d0 + (p - r0) / k);
  return f;
}

const r1 = (v) => Math.round(v * 10) / 10;

function width(host) {
  return Math.max(320, Math.floor(host.clientWidth || host.getBoundingClientRect().width || 960));
}

/** Legend row: items { label, kind: 'line' | 'dim' | 'swatch' | 'bar', color }. */
export function legend(host, items) {
  const box = html('div', { class: 'legend' }, host);
  for (const it of items) {
    const item = html('span', { class: 'item' }, box);
    const key = html('span', { class: it.kind === 'swatch' || it.kind === 'bar' ? 'swatch' : 'key' }, item);
    key.style.background = it.color;
    if (it.kind === 'bar') key.style.height = '6px';
    if (it.border) key.style.boxShadow = `inset 0 0 0 1px ${it.border}`;
    html('span', {}, item, it.label);
  }
  return box;
}

/** Tooltip: a head line and rows whose value leads (value, then label), keyed by a line or swatch. */
export class Tip {
  constructor(host) {
    this.host = host;
    this.el = html('div', { class: 'tooltip', role: 'status', 'aria-live': 'polite' }, host);
    this.el.hidden = true;
  }

  show(px, py, head, rows) {
    this.el.replaceChildren();
    html('div', { class: 'tt-head' }, this.el, head);
    for (const r of rows) {
      const row = html('div', { class: 'tt-row' }, this.el);
      const key = html('span', { class: 'key' }, row);
      if (r.color) key.style.background = r.color;
      if (r.swatch) { key.style.height = '8px'; key.style.width = '8px'; }
      html('b', {}, row, r.value);
      html('span', { class: 'muted' }, row, r.label);
    }
    this.el.hidden = false;
    const hw = this.host.clientWidth;
    const hh = this.host.clientHeight;
    const tw = this.el.offsetWidth;
    const th = this.el.offsetHeight;
    let x = px + 16;
    if (x + tw > hw) x = px - tw - 16;
    let y = py - th / 2;
    y = Math.max(0, Math.min(hh - th, y));
    this.el.style.left = `${Math.max(0, x)}px`;
    this.el.style.top = `${y}px`;
  }

  hide() { this.el.hidden = true; }
}

/**
 * Crosshair hover layer: snaps to the nearest index, draws a vertical rule and markers, shows one tooltip that
 * lists every series. Keyboard: focus the chart, then arrow keys step, Home/End jump, Escape hides.
 */
export function crosshair({ host, root, plot, n, xOf, indexAt, markers, tooltip, top = plot.t, bottom = plot.b }) {
  const tip = new Tip(host);
  const g = svg('g', { 'pointer-events': 'none' }, root);
  const rule = svg('line', { class: 'cross', y1: top, y2: bottom, visibility: 'hidden' }, g);
  const dots = [];
  const hit = svg('rect', { class: 'hit', x: plot.l, y: top, width: plot.r - plot.l, height: bottom - top }, root);
  let cur = -1;
  const show = (i, py) => {
    i = Math.max(0, Math.min(n - 1, i));
    cur = i;
    const x = xOf(i);
    rule.setAttribute('x1', x);
    rule.setAttribute('x2', x);
    rule.setAttribute('visibility', 'visible');
    dots.forEach((d) => d.remove());
    dots.length = 0;
    for (const mk of markers(i)) {
      if (!Number.isFinite(mk.y)) continue;
      dots.push(svg('circle', { cx: x, cy: mk.y, r: 4, fill: mk.color, stroke: 'var(--surface)', 'stroke-width': 2 }, g));
    }
    const t = tooltip(i);
    tip.show(x, py ?? (top + bottom) / 2, t.head, t.rows);
  };
  const hide = () => {
    cur = -1;
    rule.setAttribute('visibility', 'hidden');
    dots.forEach((d) => d.remove());
    dots.length = 0;
    tip.hide();
  };
  const local = (ev) => {
    const r = root.getBoundingClientRect();
    const k = Number(root.getAttribute('width')) / r.width;
    return [(ev.clientX - r.left) * k, (ev.clientY - r.top) * k];
  };
  hit.addEventListener('pointermove', (ev) => { const [px, py] = local(ev); show(indexAt(px), py); });
  hit.addEventListener('pointerleave', hide);
  root.setAttribute('tabindex', '0');
  root.addEventListener('focus', () => { if (cur < 0) show(Math.floor(n / 2)); });
  root.addEventListener('blur', hide);
  root.addEventListener('keydown', (ev) => {
    const step = ev.shiftKey ? 10 : 1;
    if (ev.key === 'ArrowRight') show(cur + step);
    else if (ev.key === 'ArrowLeft') show(cur - step);
    else if (ev.key === 'Home') show(0);
    else if (ev.key === 'End') show(n - 1);
    else if (ev.key === 'Escape') hide();
    else return;
    ev.preventDefault();
  });
}

function pathOf(points) {
  let d = '';
  let pen = false;
  for (const p of points) {
    if (!p) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${r1(p[0])},${r1(p[1])}`;
    pen = true;
  }
  return d;
}

function skyLevel(sunAlt) {
  if (sunAlt > -0.8333) return 0;
  if (sunAlt > -6) return 1;
  if (sunAlt > -12) return 2;
  if (sunAlt > -18) return 3;
  return 4;
}

/**
 * Nightly altitude chart.
 * o = { curve (ground.nightCurve), usable (ground.curveUsable), tz, tzLabel, amLimit, label, clockNight, nightLabel }
 */
export function drawNight(host, o) {
  host.replaceChildren();
  const W = width(host);
  const H = 330;
  const m = { l: 46, r: 16, t: 34, b: o.clockNight ? 72 : 64 };
  const S = o.curve.samples;
  const U = o.usable;
  const t0 = S[0].t.getTime();
  const t1 = S[S.length - 1].t.getTime();
  const stepMs = (o.curve.stepMin || 5) * 60e3;
  const x = lin(t0, t1, m.l, W - m.r);
  const y = lin(0, 90, H - m.b, m.t);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': o.label }, host);
  const plotB = H - m.b;

  // Sky: day -> twilights -> night, from the Sun altitude at each sample.
  let a = 0;
  for (let i = 1; i <= S.length; i++) {
    if (i === S.length || skyLevel(S[i].sunAlt) !== skyLevel(S[a].sunAlt)) {
      const xa = a === 0 ? x(t0) : x((S[a - 1].t.getTime() + S[a].t.getTime()) / 2);
      const xb = i === S.length ? x(t1) : x((S[i - 1].t.getTime() + S[i].t.getTime()) / 2);
      svg('rect', { x: r1(xa), y: m.t, width: r1(Math.max(0, xb - xa)), height: plotB - m.t, fill: SKY[skyLevel(S[a].sunAlt)] }, root);
      a = i;
    }
  }

  // Grid and y axis (altitude only; airmass is a reference line and in the tooltip, never a second axis).
  for (let v = 0; v <= 90; v += 15) {
    svg('line', { class: v === 0 ? 'axis' : 'grid', x1: m.l, x2: W - m.r, y1: r1(y(v)), y2: r1(y(v)) }, root);
    svg('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end' }, root, `${v}°`);
  }

  // Unreachable region below the pointing limit (azimuth-dependent along the target's track).
  const limPts = S.map((s, i) => [x(s.t.getTime()), y(Math.max(0, U.limits[i]))]);
  svg('path', {
    d: `${pathOf(limPts)}L${r1(x(t1))},${r1(y(0))}L${r1(x(t0))},${r1(y(0))}Z`, fill: 'var(--ink)', 'fill-opacity': 0.06,
  }, root);
  svg('path', { class: 'limit', d: pathOf(limPts) }, root);
  const limLabelAt = limPts[Math.floor(limPts.length * 0.02)];
  svg('text', { x: m.l + 4, y: limLabelAt[1] - 4 }, root, `pointing limit ${deg(Math.min(...U.limits), 1)}${Math.max(...U.limits) > Math.min(...U.limits) ? `–${deg(Math.max(...U.limits), 1)}` : ''}`);

  // Airmass limit and zenith blind spot.
  const yAm = y(U.airmassAlt);
  svg('line', { class: 'limit', x1: m.l, x2: W - m.r, y1: r1(yAm), y2: r1(yAm), 'stroke-opacity': 0.8 }, root);
  svg('text', { x: W - m.r - 4, y: yAm - 4, 'text-anchor': 'end' }, root, `airmass ${o.amLimit} (${deg(U.airmassAlt, 1)})`);
  const maxAlt = Math.max(...S.map((s) => s.alt));
  if (U.maxAlt < 90 && maxAlt > U.maxAlt - 4) {
    svg('line', { class: 'limit', x1: m.l, x2: W - m.r, y1: r1(y(U.maxAlt)), y2: r1(y(U.maxAlt)) }, root);
    svg('text', { x: W - m.r - 4, y: y(U.maxAlt) + 12, 'text-anchor': 'end' }, root, `zenith limit ${deg(U.maxAlt, 1)}`);
  }

  // Moon, then the target (dim outside the limits, bright where usable).
  const above = (v) => v >= 0;
  svg('path', { class: 'moon', d: pathOf(S.map((s) => (above(s.moonAlt) ? [x(s.t.getTime()), y(s.moonAlt)] : null))) }, root);
  svg('path', { class: 'target dim', d: pathOf(S.map((s) => (above(s.alt) ? [x(s.t.getTime()), y(s.alt)] : null))) }, root);
  svg('path', { class: 'target', d: pathOf(S.map((s, i) => (U.flags[i] && above(s.alt) ? [x(s.t.getTime()), y(s.alt)] : null))) }, root);

  // Usable time (and ALMA's clock night) as bars under the plot.
  const barY = plotB + 6;
  for (const r of U.runs) {
    const xa = x(r.start.getTime());
    const xb = Math.min(x(t1), x(r.end.getTime() + stepMs));
    svg('rect', { x: r1(xa), y: barY, width: r1(Math.max(3, xb - xa)), height: 6, rx: 3, fill: COLORS.accent }, root);
  }
  if (o.clockNight) {
    let s0 = -1;
    U.nightFlags.forEach((f, i) => {
      const end = i === U.nightFlags.length - 1;
      if (f && s0 < 0) s0 = i;
      if (s0 >= 0 && (!f || end)) {
        const j = f && end ? i : i - 1;
        const xa = x(S[s0].t.getTime());
        const xb = Math.min(x(t1), x(S[j].t.getTime() + stepMs));
        svg('rect', { x: r1(xa), y: barY + 9, width: r1(Math.max(2, xb - xa)), height: 4, rx: 2, fill: COLORS.ink2 }, root);
        s0 = -1;
      }
    });
  }

  // Time axes: local and UT under the plot, LST on top (same instants, three clocks).
  const span = (t1 - t0) / 3600e3;
  const every = W / span >= 52 ? 1 : W / span >= 28 ? 2 : 3;
  const rowLocal = plotB + (o.clockNight ? 34 : 28);
  const rowUT = rowLocal + 14;
  svg('text', { x: m.l - 6, y: rowLocal, 'text-anchor': 'end', class: 'ink' }, root, o.tzLabel);
  svg('text', { x: m.l - 6, y: rowUT, 'text-anchor': 'end' }, root, 'UT');
  for (let t = Math.ceil(t0 / 3600e3) * 3600e3; t <= t1; t += 3600e3) {
    const hr = new Date(t).getUTCHours();
    if (hr % every) continue;
    const xx = x(t);
    if (xx < m.l + 8 || xx > W - m.r - 8) continue;
    svg('line', { class: 'axis', x1: r1(xx), x2: r1(xx), y1: plotB, y2: plotB + 4 }, root);
    svg('text', { x: xx, y: rowLocal, 'text-anchor': 'middle', class: 'ink' }, root, hm(new Date(t), o.tz));
    svg('text', { x: xx, y: rowUT, 'text-anchor': 'middle' }, root, hm(new Date(t)));
  }
  svg('text', { x: m.l - 6, y: m.t - 6, 'text-anchor': 'end' }, root, 'LST');
  const lst0 = S[0].lst;
  const rate = 24 * SIDEREAL_RATE / DAY;
  for (let L = Math.ceil(lst0); ; L++) {
    const t = t0 + (L - lst0) / rate;
    if (t > t1) break;
    if (((L % 24) + 24) % 24 % every) continue;
    const xx = x(t);
    if (xx < m.l + 8 || xx > W - m.r - 8) continue;
    svg('line', { class: 'axis', x1: r1(xx), x2: r1(xx), y1: m.t - 3, y2: m.t }, root);
    svg('text', { x: xx, y: m.t - 6, 'text-anchor': 'middle' }, root, lstHM(L));
  }

  // "Now", when the chart covers it.
  const now = Date.now();
  if (now > t0 && now < t1) {
    svg('line', { class: 'today', x1: r1(x(now)), x2: r1(x(now)), y1: m.t, y2: plotB }, root);
    svg('text', { x: x(now) + 4, y: m.t + 12, class: 'ink' }, root, 'now');
  }

  const idx = (px) => Math.round((x.invert(px) - t0) / stepMs);
  crosshair({
    host, root, plot: { l: m.l, r: W - m.r, t: m.t, b: plotB }, n: S.length,
    xOf: (i) => x(S[i].t.getTime()), indexAt: idx,
    markers: (i) => [
      { y: S[i].alt >= 0 ? y(S[i].alt) : NaN, color: COLORS.accent },
      { y: S[i].moonAlt >= 0 ? y(S[i].moonAlt) : NaN, color: COLORS.ink2 },
    ],
    tooltip: (i) => {
      const s = S[i];
      const rows = [
        { value: s.alt >= 0 ? `${deg(s.alt)} · airmass ${am(s.airmass)}` : 'below horizon', label: `target, az ${deg(s.az, 0)}`, color: COLORS.accent },
        { value: s.moonAlt >= 0 ? deg(s.moonAlt) : 'set', label: `Moon, ${deg(s.moonSep, 0)} from target`, color: COLORS.ink2 },
        { value: deg(U.limits[i]), label: 'pointing limit here' },
        { value: SKY_NAMES[skyLevel(s.sunAlt)], label: `Sun ${deg(s.sunAlt, 0)}` },
        { value: U.flags[i] ? 'usable' : 'not usable', label: o.clockNight ? (U.nightFlags[i] ? 'night (local clock)' : 'day (local clock)') : '' },
      ];
      return { head: `${hm(s.t, o.tz)} ${o.tzLabel} · ${hm(s.t)} UT · LST ${lstHM(s.lst)}`, rows };
    },
  });
  return { W, H };
}

/** Day index of 'YYYY-MM-DD' relative to the strip start. */
function dayIndex(start, d) {
  return Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY);
}

function textFits(px, label) {
  return px > label.length * 6.4 + 10;
}

/**
 * Usable-hours strip, one small multiple per facility on a shared date axis.
 * o = { start, rows: [{ id, name, strip, periods, totals, shutdowns, configs, yMax, kind, nightLine, darkLine }],
 *       label, nightLabel }
 */
export function drawStrip(host, o) {
  host.replaceChildren();
  const W = width(host);
  const N = o.rows[0].strip.length;
  const m = { l: 48, r: 16 };
  const TITLE = 18, PLOT = 60, CONF = 20, GAP = 16, MOON = 26, AXIS = 30;
  let H = TITLE + MOON + GAP;
  for (const r of o.rows) H += TITLE + PLOT + (r.configs ? CONF : 0) + GAP;
  H += AXIS;
  const x = lin(0, N, m.l, W - m.r);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': o.label }, host);
  const cx = (i) => x(i + 0.5);

  // Month gridlines across every row.
  const startMs = Date.parse(`${o.start}T00:00:00Z`);
  const months = [];
  const d0 = new Date(startMs);
  for (let k = 0; ; k++) {
    const t = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + k, 1);
    const i = Math.round((t - startMs) / DAY);
    if (i > N) break;
    if (i >= 0) months.push({ i, y: new Date(t).getUTCFullYear(), m: new Date(t).getUTCMonth() });
  }
  for (const mo of months) svg('line', { class: 'grid', x1: r1(x(mo.i)), x2: r1(x(mo.i)), y1: TITLE, y2: H - AXIS }, root);

  // Moon illumination (context for optical/IR darkness).
  let top = 0;
  svg('text', { x: m.l, y: top + 12, class: 'ink' }, root, 'Moon illuminated fraction');
  const moonTop = top + TITLE;
  const ym = lin(0, 1, moonTop + MOON, moonTop);
  const moonPts = o.rows[0].strip.map((n, i) => [cx(i), ym(n.moon_illum)]);
  svg('path', { d: `${pathOf(moonPts)}L${r1(cx(N - 1))},${r1(ym(0))}L${r1(cx(0))},${r1(ym(0))}Z`, fill: COLORS.ink2, 'fill-opacity': 0.25 }, root);
  svg('path', { class: 'line2', d: pathOf(moonPts) }, root);
  svg('text', { x: m.l - 6, y: moonTop + 8, 'text-anchor': 'end' }, root, '100%');
  svg('text', { x: m.l - 6, y: moonTop + MOON, 'text-anchor': 'end' }, root, '0');
  top = moonTop + MOON + GAP;

  const layout = [];
  for (const row of o.rows) {
    const yTop = top + TITLE;
    const yBot = yTop + PLOT;
    const y = lin(0, row.yMax, yBot, yTop);
    layout.push({ row, y, yTop, yBot });
    svg('text', { x: m.l, y: top + 12, class: 'ink', 'font-weight': 600 }, root, row.name);
    if (row.subtitle) svg('text', { x: W - m.r, y: top + 12, 'text-anchor': 'end' }, root, row.subtitle);

    // Semesters or cycles: alternate bands, labelled with their usable hours.
    (row.periods || []).forEach((p, k) => {
      const ia = Math.max(0, dayIndex(o.start, p.start));
      const ib = Math.min(N, p.end ? dayIndex(o.start, p.end) + 1 : N);
      if (ib <= 0 || ia >= N || ib <= ia) return;
      const xa = x(ia);
      const xb = x(ib);
      if (k % 2 === 1) svg('rect', { class: 'band-alt', x: r1(xa), y: yTop, width: r1(xb - xa), height: PLOT }, root);
      svg('line', { class: 'grid', x1: r1(xa), x2: r1(xa), y1: yTop, y2: yBot }, root);
      const tot = (row.totals || []).find((t) => t.label === p.label);
      const label = tot ? `${p.label} · ${hoursInt(tot.usable_h)}${tot.complete ? '' : '*'}` : p.label;
      if (textFits(xb - xa, label)) svg('text', { x: xa + 4, y: yTop + 11 }, root, label);
      else if (textFits(xb - xa, p.label)) svg('text', { x: xa + 4, y: yTop + 11 }, root, p.label);
    });

    for (const s of row.shutdowns || []) {
      const ia = Math.max(0, dayIndex(o.start, s.start));
      const ib = Math.min(N, dayIndex(o.start, s.end) + 1);
      if (ib <= ia) continue;
      svg('rect', { class: 'band-shutdown', x: r1(x(ia)), y: yTop, width: r1(x(ib) - x(ia)), height: PLOT }, root);
      if (textFits(x(ib) - x(ia), 'shutdown')) svg('text', { x: x(ia) + 4, y: yBot - 6 }, root, 'shutdown');
    }

    svg('line', { class: 'axis', x1: m.l, x2: W - m.r, y1: yBot, y2: yBot }, root);
    svg('line', { class: 'grid', x1: m.l, x2: W - m.r, y1: yTop, y2: yTop }, root);
    svg('text', { x: m.l - 6, y: yTop + 8, 'text-anchor': 'end' }, root, `${row.yMax} h`);
    svg('text', { x: m.l - 6, y: yBot, 'text-anchor': 'end' }, root, '0');

    if (row.darkLine) svg('path', { class: 'line2', d: pathOf(row.strip.map((n, i) => [cx(i), y(Math.min(row.yMax, n.dark_h))])) }, root);
    const pts = row.strip.map((n, i) => [cx(i), y(Math.min(row.yMax, n.usable_h))]);
    svg('path', { class: 'area', d: `${pathOf(pts)}L${r1(cx(N - 1))},${r1(yBot)}L${r1(cx(0))},${r1(yBot)}Z` }, root);
    svg('path', { class: 'line', d: pathOf(pts), 'stroke-width': 2 }, root);
    if (row.nightLine) {
      svg('path', { d: pathOf(row.strip.map((n, i) => [cx(i), y(Math.min(row.yMax, n.night_h))])), stroke: COLORS.series2, 'stroke-width': 1.5, fill: 'none', 'stroke-linejoin': 'round' }, root);
    }

    top = yBot;
    if (row.configs) {
      const cy = yBot + 4;
      for (const c of row.configs) {
        const ia = Math.max(0, dayIndex(o.start, c.start));
        const ib = Math.min(N, dayIndex(o.start, c.end) + 1);
        if (ib <= ia) continue;
        const n = Number(String(c.config).replace(/\D+/g, '')) || 1;
        const k = Math.min(4, Math.floor((n - 1) / 2));
        const xa = x(ia) + 1;
        const w = Math.max(1, x(ib) - x(ia) - 2);
        svg('rect', { x: r1(xa), y: cy, width: r1(w), height: 14, rx: 3, fill: CONFIG_RAMP[k] }, root);
        if (w > 26) svg('text', { x: xa + w / 2, y: cy + 11, 'text-anchor': 'middle', style: `fill:${CONFIG_INK[k]}` }, root, c.config);
      }
      top += CONF;
    }
    top += GAP;
  }

  // Month labels.
  const axisY = H - AXIS + 16;
  let lastX = -1e9;
  months.forEach((mo, k) => {
    const xx = x(mo.i);
    const label = monthLabel(mo.y, mo.m, mo.m === 0 || k === 0);
    if (xx - lastX < label.length * 6.4 + 8 || xx > W - m.r - 12) return;
    svg('line', { class: 'axis', x1: r1(xx), x2: r1(xx), y1: H - AXIS, y2: H - AXIS + 4 }, root);
    svg('text', { x: xx + 2, y: axisY }, root, label);
    lastX = xx;
  });

  crosshair({
    host, root, plot: { l: m.l, r: W - m.r, t: TITLE, b: H - AXIS }, n: N,
    xOf: cx, indexAt: (px) => Math.floor(x.invert(px)),
    markers: (i) => layout.map((l) => ({ y: l.y(Math.min(l.row.yMax, l.row.strip[i].usable_h)), color: COLORS.accent })),
    tooltip: (i) => {
      const date = o.rows[0].strip[i].date;
      const rows = [];
      for (const l of layout) {
        const n = l.row.strip[i];
        const extra = n.shutdown ? 'shutdown' : l.row.nightLine ? `${hours(n.night_h)} at night` : `of ${hours(n.dark_h)} dark`;
        rows.push({ value: hours(n.usable_h), label: `${l.row.name} (${extra})`, color: COLORS.accent });
        if (l.row.configs) {
          const c = l.row.configs.find((cc) => cc.start <= date && cc.end >= date);
          if (c) rows.push({ value: c.config, label: `ALMA configuration${c.verified === false ? ' (tentative)' : ''}` });
        }
      }
      rows.push({ value: `${Math.round(o.rows[0].strip[i].moon_illum * 100)}%`, label: 'Moon illuminated', color: COLORS.ink2 });
      return { head: `Night of ${niceDate(date)}`, rows };
    },
  });
  return { W, H };
}

/**
 * Space windows over ~3 years: cycles, JWST field-of-regard windows, HST Sun-angle windows, and the Sun angle.
 * o = { start (Date), days, jwst, hst, vis: { jwst, hst }, periods: { jwst, hst }, label }
 */
export function drawSpace(host, o) {
  host.replaceChildren();
  const W = width(host);
  const m = { l: 48, r: 16 };
  const TITLE = 18, CYC = 16, BAR = 18, GAP = 14, PLOT = 150, AXIS = 30;
  const H = 2 * (TITLE + CYC + 4 + BAR + GAP) + TITLE + PLOT + AXIS;
  const N = o.days;
  const x = lin(0, N, m.l, W - m.r);
  const t0 = o.start.getTime();
  const di = (d) => Math.round((Date.parse(`${d}T00:00:00Z`) - t0) / DAY);
  const wi = (dt) => Math.round((dt.getTime() - t0) / DAY);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': o.label }, host);

  // Month gridlines.
  const months = [];
  for (let k = 0; ; k++) {
    const t = Date.UTC(o.start.getUTCFullYear(), o.start.getUTCMonth() + k, 1);
    const i = Math.round((t - t0) / DAY);
    if (i > N) break;
    if (i >= 0) months.push({ i, y: new Date(t).getUTCFullYear(), m: new Date(t).getUTCMonth() });
  }
  for (const mo of months) if (mo.m % 3 === 0) svg('line', { class: 'grid', x1: r1(x(mo.i)), x2: r1(x(mo.i)), y1: TITLE, y2: H - AXIS }, root);

  let top = 0;
  const rowsY = {};
  const cycles = (periods, y0) => {
    for (const p of periods || []) {
      const ia = Math.max(0, di(p.start));
      const ib = Math.min(N, p.end ? di(p.end) + 1 : N);
      if (ib <= ia) continue;
      const xa = x(ia) + 1;
      const w = Math.max(1, x(ib) - x(ia) - 2);
      svg('rect', { x: r1(xa), y: y0, width: r1(w), height: CYC - 2, rx: 3, fill: 'var(--ink)', 'fill-opacity': 0.05 }, root);
      const label = p.end ? p.label : `${p.label} (end not published)`;
      if (textFits(w, label)) svg('text', { x: xa + 6, y: y0 + 11 }, root, label);
      else if (textFits(w, p.label)) svg('text', { x: xa + 6, y: y0 + 11 }, root, p.label);
    }
  };
  const bars = (wins, y0, fill) => {
    for (const w of wins) {
      const ia = Math.max(0, wi(w.start));
      const ib = Math.min(N, wi(w.end) + 1);
      const xa = x(ia);
      const wpx = Math.max(2, x(ib) - x(ia));
      svg('rect', { x: r1(xa), y: y0, width: r1(wpx), height: BAR, rx: 4, fill }, root);
    }
  };
  const barLabels = (wins, y0) => {
    for (const w of wins) {
      const xa = x(Math.max(0, wi(w.start)));
      const wpx = x(Math.min(N, wi(w.end) + 1)) - xa;
      const label = `${w.days} d`;
      if (textFits(wpx, label)) svg('text', { x: xa + wpx / 2, y: y0 + 13, 'text-anchor': 'middle', style: 'fill:var(--ink)' }, root, label);
    }
  };

  // JWST.
  const vj = o.vis.jwst;
  svg('text', { x: m.l, y: top + 12, class: 'ink', 'font-weight': 600 }, root, `JWST: solar elongation ${vj.elong_min_deg}–${vj.elong_max_deg}°`);
  svg('text', { x: W - m.r, y: top + 12, 'text-anchor': 'end' }, root, o.jwst.cvz ? 'Continuous viewing zone: observable all year' : `${o.jwst.windows.length} windows, ${o.jwst.days_in_for} days in ${Math.round(N / 365.25)} years`);
  top += TITLE;
  cycles(o.periods.jwst, top);
  top += CYC + 4;
  rowsY.jwst = top;
  bars(o.jwst.windows, top, COLORS.accent);
  barLabels(o.jwst.windows, top);
  top += BAR + GAP;

  // HST.
  const vh = o.vis.hst;
  svg('text', { x: m.l, y: top + 12, class: 'ink', 'font-weight': 600 }, root, `HST: Sun angle ≥ ${vh.sun_min_deg}° (≥ ${vh.sun_min_conservative_deg}° conservative)`);
  svg('text', { x: W - m.r, y: top + 12, 'text-anchor': 'end' }, root, 'necessary, not sufficient: confirm with APT');
  top += TITLE;
  cycles(o.periods.hst, top);
  top += CYC + 4;
  rowsY.hst = top;
  bars(o.hst.windows, top, COLORS.marginal);
  bars(o.hst.windows_conservative, top, COLORS.accent);
  barLabels(o.hst.windows_conservative, top);
  top += BAR + GAP;

  // Sun angle.
  svg('text', { x: m.l, y: top + 12, class: 'ink', 'font-weight': 600 }, root, 'Sun angle (solar elongation of the target)');
  top += TITLE;
  const y = lin(0, 180, top + PLOT, top);
  svg('rect', { x: m.l, y: r1(y(vj.elong_max_deg)), width: W - m.r - m.l, height: r1(y(vj.elong_min_deg) - y(vj.elong_max_deg)), fill: 'var(--ink)', 'fill-opacity': 0.05 }, root);
  svg('text', { x: W - m.r - 4, y: y(vj.elong_max_deg) + 12, 'text-anchor': 'end' }, root, 'JWST field of regard');
  for (const v of [0, 45, 90, 135, 180]) {
    svg('line', { class: v === 0 ? 'axis' : 'grid', x1: m.l, x2: W - m.r, y1: r1(y(v)), y2: r1(y(v)) }, root);
    svg('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end' }, root, `${v}°`);
  }
  for (const v of [vh.sun_min_deg, vh.sun_min_conservative_deg]) {
    svg('line', { class: 'limit', x1: m.l, x2: W - m.r, y1: r1(y(v)), y2: r1(y(v)) }, root);
  }
  svg('text', { x: W - m.r - 4, y: y(vh.sun_min_deg) + 12, 'text-anchor': 'end' }, root, `HST Sun limit ${vh.sun_min_deg}–${vh.sun_min_conservative_deg}°`);
  const e = o.jwst.elongation;
  svg('path', { class: 'line', 'stroke-width': 2, d: pathOf(e.map((v, i) => [x(i + 0.5), y(v)])) }, root);
  const plotBot = top + PLOT;

  // Axis: quarters, with the year at January.
  let lastX = -1e9;
  months.forEach((mo, k) => {
    if (mo.m % 3 !== 0 && k !== 0) return;
    const xx = x(mo.i);
    const label = monthLabel(mo.y, mo.m, mo.m === 0 || k === 0);
    if (xx - lastX < label.length * 6.4 + 8 || xx > W - m.r - 12) return;
    svg('line', { class: 'axis', x1: r1(xx), x2: r1(xx), y1: plotBot, y2: plotBot + 4 }, root);
    svg('text', { x: xx + 2, y: plotBot + 16 }, root, label);
    lastX = xx;
  });

  const inWin = (wins, i) => wins.find((w) => wi(w.start) <= i && wi(w.end) >= i);
  crosshair({
    host, root, plot: { l: m.l, r: W - m.r, t: TITLE, b: plotBot }, n: N,
    xOf: (i) => x(i + 0.5), indexAt: (px) => Math.floor(x.invert(px)),
    markers: (i) => [{ y: y(e[i]), color: COLORS.accent }],
    tooltip: (i) => {
      const date = new Date(t0 + i * DAY).toISOString().slice(0, 10);
      const jw = inWin(o.jwst.windows, i);
      const hc = inWin(o.hst.windows_conservative, i);
      const hw = inWin(o.hst.windows, i);
      const iso = (d) => d.toISOString().slice(0, 10);
      return {
        head: niceDate(date),
        rows: [
          { value: deg(e[i]), label: 'Sun angle', color: COLORS.accent },
          { value: jw ? 'in field of regard' : 'outside', label: jw ? `JWST window ${niceDate(iso(jw.start))} – ${niceDate(iso(jw.end))}` : 'JWST' },
          { value: hc ? 'clear of both limits' : hw ? 'marginal (60.3–62.5°)' : 'too close to the Sun', label: 'HST' },
        ],
      };
    },
  });
  return { W, H };
}
