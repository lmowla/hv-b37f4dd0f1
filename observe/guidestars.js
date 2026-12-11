// Adaptive-optics panel: Gaia DR3 stars around the target (GAVO TAP), each AO mode's guide-star requirement from
// the registry, and whether a star meets it. A small finder chart shows the stars and the search radii.
import { html, svg, Tip } from './charts.js';
import {
  GAIA_TAP, gaiaQuery, parseGaiaCsv, placeStars, assessMode, describe, gaiaToBand, maxRadius, CONVERSION_SOURCE, MARGIN,
} from './ao.js';
import { fetchWithin, errorText } from './archive-data.js';

const TIMEOUT_MS = 30000;
const SHORT = { keck1: 'Keck I', keck2: 'Keck II', gemini_north: 'Gemini North', gemini_south: 'Gemini South' };
const cache = new Map();

async function fetchStars(t, radius) {
  const key = `${t.ra.toFixed(6)},${t.dec.toFixed(6)},${radius}`;
  if (!cache.has(key)) {
    const body = new URLSearchParams({ REQUEST: 'doQuery', LANG: 'ADQL', FORMAT: 'csv', QUERY: gaiaQuery(t, radius) });
    const p = fetchWithin(GAIA_TAP, TIMEOUT_MS, { init: { method: 'POST', body }, read: (r) => r.text() })
      .then((text) => ({ stars: placeStars(parseGaiaCsv(text), t), at: new Date() }));
    cache.set(key, p);
    p.catch(() => cache.delete(key)); // allow a retry
  }
  return cache.get(key);
}

const errText = (e) => errorText(e, TIMEOUT_MS);

/** Facilities with adaptive-optics modes in the registry. */
export const aoFacilities = (rows) => [...new Set(rows.filter((r) => r.ao).map((r) => r.facility))];

/** Guide stars for one facility's AO modes. The Gaia search covers every mode's radius, so it runs once per target. */
export function renderGuideStars(host, state, facility) {
  const t = state.target;
  const all = state.rows.filter((r) => r.ao);
  const aoRows = all.filter((r) => !facility || r.facility === facility);
  const radius = Math.ceil(maxRadius(all) * 1.15);
  const key = `${t.ra.toFixed(6)},${t.dec.toFixed(6)},${facility || ''}`;
  if (host.dataset.key === key) return; // independent of the date and limits
  host.dataset.key = key;
  host.replaceChildren();
  host.setAttribute('aria-busy', 'true');
  html('p', { class: 'muted', role: 'status' }, host, `Searching Gaia DR3 within ${radius}″…`);
  fetchStars(t, radius).then((res) => {
    if (host.dataset.key !== key) return;
    host.removeAttribute('aria-busy');
    host.replaceChildren();
    draw(host, state, aoRows, res, radius);
  }).catch((e) => {
    if (host.dataset.key !== key) return;
    host.removeAttribute('aria-busy');
    host.replaceChildren();
    const n = html('div', { class: 'notice warn', role: 'status' }, host);
    html('span', { class: 'ico warn', 'aria-hidden': 'true' }, n, '!');
    n.append(`Gaia DR3 could not be searched: ${errText(e)}. `);
    const b = html('button', { type: 'button', class: 'ghost' }, n, 'Try again');
    b.addEventListener('click', () => { delete host.dataset.key; renderGuideStars(host, state, facility); });
    drawRequirementsOnly(host, aoRows, state);
  });
}

function verdictTag(parent, v) {
  const [cls, ico, text] = {
    ok: ['ok', '✓', 'guide star available'],
    marginal: ['warn', '!', `marginal (within ${MARGIN} mag of the limit)`],
    none: ['bad', '×', 'no suitable star'],
    low: ['bad', '×', 'target never reaches the elevation limit'],
    unknown: ['', '?', 'no complete limit in the registry'],
  }[v];
  const s = html('span', { class: 'verdict-tag' }, parent);
  html('span', { class: `ico ${cls || 'none'}`, 'aria-hidden': 'true' }, s, ico);
  s.append(text);
}

const fmtMag = (b) => `${b.mag.toFixed(1)}${b.approx ? ' (approx.)' : ''}`;

function draw(host, state, aoRows, res, radius) {
  const { stars } = res;
  const t = state.target;
  html('p', { class: 'caveat' }, host, `${stars.length} Gaia DR3 source${stars.length === 1 ? '' : 's'} within ${radius}″ (GAVO data centre, searched just now). Requirements are the observatories’ stated limits from the facility registry; R, V and K are converted from Gaia G and BP−RP.`);
  const layout = html('div', { class: 'ao-layout' }, host);
  finder(html('div', { class: 'chart ao-finder' }, layout), stars, aoRows, t);
  const right = html('div', { class: 'ao-table' }, layout);
  const wrap = html('div', { class: 'table-scroll' }, right);
  const tbl = html('table', { class: 'data summary', id: 'ao-modes' }, wrap);
  html('caption', {}, tbl, 'Adaptive-optics modes and their guide stars');
  const hr = html('tr', {}, html('thead', {}, tbl));
  for (const h of ['Facility', 'Instrument · mode', 'Needs', 'Best star', 'Verdict']) html('th', { scope: 'col' }, hr, h);
  const tb = html('tbody', {}, tbl);
  for (const r of aoRows) {
    const a = assessMode(r.ao, stars);
    const tr = html('tr', { 'data-verdict': a.verdict, 'data-facility': r.facility }, tb);
    html('td', {}, tr, SHORT[r.facility] || r.facilityName);
    const ci = html('td', {}, tr, r.instrument);
    html('span', { class: 'sub' }, ci, r.mode);
    const status = r.offered && r.offered.status;
    if (status && status !== 'offered') html('span', { class: 'sub' }, ci, `${status}${r.offered.period ? ` in ${r.offered.period}` : ''}`);
    const cn = html('td', {}, tr);
    if (!a.alts.length) cn.append(r.ao.guide_star_requirement ? 'see the instrument page' : 'not stated');
    a.alts.forEach((x, k) => html('div', {}, cn, `${k ? 'or ' : ''}${describe(x.req)}`));
    const site = state.reg.sites[state.reg.facilities[r.facility].site];
    const transit = 90 - Math.abs(site.lat_deg - t.dec);
    if (Number.isFinite(r.ao.min_elevation_deg)) {
      html('span', { class: 'sub' }, cn, `elevation ≥ ${r.ao.min_elevation_deg}° (transit here ${transit.toFixed(0)}°)`);
    }
    if (r.ao.verified !== true) html('span', { class: 'sub' }, cn, 'registry value unverified');
    const cb = html('td', {}, tr);
    const shown = a.alts.find((x) => x.ok) || a.alts.find((x) => x.best) || null;
    if (shown && shown.best) {
      const s = shown.found[0] || shown.best;
      cb.append(`${shown.req.band} ≈ ${fmtMag(s.band)} at ${s.sep.toFixed(0)}″`);
      html('span', { class: 'sub' }, cb, `Gaia DR3 ${s.id}${shown.req.n > 1 ? ` · ${shown.found.length} found, ${shown.req.n} needed` : ''}`);
    } else cb.append(a.alts.length ? 'no Gaia source in range' : '–');
    const low = Number.isFinite(r.ao.min_elevation_deg) && transit < r.ao.min_elevation_deg;
    tr.dataset.verdict = low ? 'low' : a.verdict;
    verdictTag(html('td', {}, tr), low ? 'low' : a.verdict);
  }
  starTable(host, stars, radius);
  const notes = html('div', {}, host);
  const note = (s) => html('p', { class: 'caveat' }, notes, s);
  const c = html('p', { class: 'caveat' }, notes, 'Conversions: Gaia EDR3 documentation, section 5.5.1 (');
  html('a', { href: CONVERSION_SOURCE, target: '_blank', rel: 'noopener' }, c, 'photometric relations');
  c.append('): σ ≈ 0.03 mag for V and R, 0.09 mag for Ks; outside their colour ranges or without a colour the value is marked approximate.');
  note('Gaia positions are at epoch 2016.0 (proper motions are ignored here), Gaia misses the brightest stars (G < 3) and is incomplete near G ≈ 21, and some sources are galaxies: check that a guide star is point-like and confirm with the observatory’s own tools before proposing.');
}

/** Table twin of the finder chart: every source, nearest first. */
function starTable(host, stars, radius) {
  const d = html('details', { class: 'table-view' }, host);
  html('summary', {}, d, `Table view: the ${stars.length} Gaia DR3 source${stars.length === 1 ? '' : 's'} within ${radius}″`);
  if (!stars.length) return;
  const wrap = html('div', { class: 'table-scroll' }, d);
  const tbl = html('table', { class: 'data', id: 'ao-stars' }, wrap);
  const hr = html('tr', {}, html('thead', {}, tbl));
  for (const [h, num] of [['Gaia DR3 source'], ['Separation', true], ['East', true], ['North', true], ['G', true], ['R (converted)', true], ['Ks (converted)', true]]) {
    html('th', { scope: 'col', class: num ? 'num' : '' }, hr, h);
  }
  const tb = html('tbody', {}, tbl);
  for (const s of [...stars].sort((a, b) => a.sep - b.sep)) {
    const tr = html('tr', {}, tb);
    const rr = gaiaToBand('R', s.g, s.bp, s.rp);
    const kk = gaiaToBand('K', s.g, s.bp, s.rp);
    html('td', {}, tr, s.id);
    html('td', { class: 'num' }, tr, `${s.sep.toFixed(1)}″`);
    html('td', { class: 'num' }, tr, `${s.east.toFixed(1)}″`);
    html('td', { class: 'num' }, tr, `${s.north.toFixed(1)}″`);
    html('td', { class: 'num' }, tr, Number.isFinite(s.g) ? s.g.toFixed(2) : '–');
    html('td', { class: 'num' }, tr, rr.mag !== null ? fmtMag(rr) : '–');
    html('td', { class: 'num' }, tr, kk.mag !== null ? fmtMag(kk) : '–');
  }
}

function drawRequirementsOnly(host, aoRows) {
  const ul = html('ul', { class: 'caveat' }, host);
  for (const r of aoRows) {
    const a = assessMode(r.ao, []);
    html('li', {}, ul, `${SHORT[r.facility] || r.facilityName} ${r.instrument}, ${r.mode}: ${a.alts.length ? a.alts.map((x) => describe(x.req)).join(' or ') : 'no complete limit in the registry'}`);
  }
}

/** Finder chart: target at the centre, east to the left, rings at the modes' radii, stars sized by brightness. */
function finder(host, stars, aoRows, t) {
  const S = 240;
  const pad = 22;
  const radii = [...new Set(aoRows.flatMap((r) => assessMode(r.ao, []).alts.map((x) => x.req.radius)))].sort((a, b) => a - b);
  const R = Math.max(...radii, 30);
  const k = (S / 2 - pad) / R;
  const root = svg('svg', { width: S, height: S, viewBox: `0 0 ${S} ${S}`, role: 'img', 'aria-label': `Gaia DR3 sources within ${R}″ of the target; rings at ${radii.join(', ')}″` }, host);
  const cx = S / 2;
  const cy = S / 2;
  for (const r of radii) {
    svg('circle', { cx, cy, r: r * k, fill: 'none', stroke: 'var(--axis)' }, root);
    svg('text', { x: cx + r * k * 0.71 + 2, y: cy - r * k * 0.71 - 2 }, root, `${r}″`);
  }
  svg('line', { x1: cx - 6, x2: cx + 6, y1: cy, y2: cy, stroke: 'var(--accent)', 'stroke-width': 2 }, root);
  svg('line', { x1: cx, x2: cx, y1: cy - 6, y2: cy + 6, stroke: 'var(--accent)', 'stroke-width': 2 }, root);
  svg('text', { x: 6, y: cy + 4 }, root, 'E');
  svg('text', { x: cx - 3, y: 12 }, root, 'N');
  const tip = new Tip(host);
  for (const s of stars.filter((x) => x.sep <= R)) {
    const r = Math.max(2.5, Math.min(9, (21 - (s.g ?? 21)) * 0.7 + 2.5));
    const x = cx - s.east * k;
    const y = cy - s.north * k;
    const dot = svg('circle', { cx: x, cy: y, r, fill: 'var(--ink)', 'fill-opacity': 0.85, stroke: 'var(--surface)', 'stroke-width': 1.5, tabindex: 0 }, root);
    const show = () => {
      const rr = gaiaToBand('R', s.g, s.bp, s.rp);
      const kk = gaiaToBand('K', s.g, s.bp, s.rp);
      tip.show(x, y, `Gaia DR3 ${s.id}`, [
        { value: `${s.sep.toFixed(1)}″`, label: 'from the target' },
        { value: Number.isFinite(s.g) ? s.g.toFixed(2) : '–', label: 'G' },
        { value: rr.mag !== null ? fmtMag(rr) : '–', label: 'R (converted)' },
        { value: kk.mag !== null ? fmtMag(kk) : '–', label: 'Ks (converted)' },
      ]);
    };
    dot.addEventListener('pointerenter', show);
    dot.addEventListener('focus', show);
    dot.addEventListener('pointerleave', () => tip.hide());
    dot.addEventListener('blur', () => tip.hide());
  }
  html('p', { class: 'muted small' }, host, 'Target at the cross; dot size grows with brightness (Gaia G).');
}
