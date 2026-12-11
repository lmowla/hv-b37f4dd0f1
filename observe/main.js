// Observe window: wires the URL contract, the lookup box and every panel to the tested modules.
import { parseParams, buildUrl, validDate, parseZsrc, DEFAULT_AIRMASS } from './params.js';
import { parseCoords, resolveName, formatRa, formatDec } from './resolver.js';
import { nightCurve, curveUsable, usableStrip, periodTotals, stripWindows, currentNightDate } from './ground.js';
import { jwstWindows, hstWindows } from './space.js';
import { checkRegistry, instrumentRows, filterRows, upcomingDeadlines, nextDeadline, periodAt } from './registry.js';
import { eclipticLatitude } from './astro.js';
import { drawNight, drawStrip, drawSpace, legend, html, COLORS } from './charts.js';
import * as F from './fmt.js';
import { renderArchives } from './archives.js';
import { renderCoverage } from './coverage.js';
import { renderGuideStars } from './guidestars.js';
import { aoSummary } from './ao.js';

const REG_URL = new URL('./facilities.json', import.meta.url);
const CORE = ['keck1', 'keck2', 'gemini_north', 'gemini_south', 'alma'];
const EXTRA = ['subaru', 'cfht', 'irtf', 'ukirt', 'jcmt', 'sma'];
const AIRMASS_CHOICES = [1.2, 1.5, 2, 2.5, 3];
const NIGHTS = 548;          // 18 months
const SPACE_DAYS = 1096;     // 3 years

const $ = (id) => document.getElementById(id);
const state = {
  reg: null, rows: null, target: null, am: DEFAULT_AIRMASS, sunAlt: -18, date: null, dateFromUrl: false,
  nightFac: 'keck1', extras: false, strips: new Map(), space: null, gen: 0, widths: new Map(),
};

// ---------------------------------------------------------------- notices

function notice(kind, text, host = $('status')) {
  const n = html('div', { class: `notice ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, host);
  const icon = { error: ['bad', '!'], warn: ['warn', '!'], info: ['ok', 'i'] }[kind] || ['warn', '!'];
  html('span', { class: `ico ${icon[0]}`, 'aria-hidden': 'true' }, n, icon[1]);
  html('span', {}, n, text);
  return n;
}
const clearNotices = () => $('status').replaceChildren();

// ---------------------------------------------------------------- small DOM helpers

function link(parent, href, text, title) {
  const a = html('a', { href, target: '_blank', rel: 'noopener', title }, parent, text);
  return a;
}

function tag(parent, text, kind = '') {
  return html('span', { class: `tag ${kind}`.trim() }, parent, text);
}

function statusTag(parent, status) {
  const s = String(status || '').toLowerCase();
  if (s === 'offered' || s === 'confirmed') return tag(parent, s, 'ok');
  if (s === 'not offered' || s === 'passed' || s === 'not open') return tag(parent, s, 'bad');
  return tag(parent, s || 'unknown', 'warn');
}

/** A data table: columns [{ label, num, cell(row, td) | key }]. */
function table(host, columns, rows, caption) {
  const wrap = html('div', { class: 'table-scroll' }, host);
  const t = html('table', { class: 'data' }, wrap);
  if (caption) html('caption', {}, t, caption);
  const hr = html('tr', {}, html('thead', {}, t));
  for (const c of columns) html('th', { class: c.num ? 'num' : '', scope: 'col' }, hr, c.label);
  const tb = html('tbody', {}, t);
  for (const r of rows) {
    const tr = html('tr', {}, tb);
    for (const c of columns) {
      const td = html('td', { class: c.num ? 'num' : '' }, tr);
      if (c.cell) c.cell(r, td);
      else td.textContent = r[c.key] ?? '';
    }
  }
  return t;
}

function tableView(host, label) {
  const d = html('details', { class: 'table-view' }, host);
  html('summary', {}, d, label || 'Table view');
  return d;
}

const idle = () => new Promise((r) => setTimeout(r, 0));

// ---------------------------------------------------------------- tabs

function route() {
  const tab = location.hash === '#instruments' ? 'instruments' : 'plan';
  for (const [id, view] of [['tab-plan', 'view-plan'], ['tab-instruments', 'view-instruments']]) {
    const on = id === `tab-${tab}`;
    $(id).setAttribute('aria-selected', String(on));
    $(id).tabIndex = on ? 0 : -1;
    $(view).hidden = !on;
  }
  if (tab === 'plan') redrawCharts(true);
}

function wireTabs() {
  $('tab-plan').addEventListener('click', () => { history.replaceState(null, '', location.pathname + location.search); route(); });
  $('tab-instruments').addEventListener('click', () => { history.replaceState(null, '', `${location.pathname}${location.search}#instruments`); route(); });
  document.querySelector('.tabs').addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
    const next = document.activeElement === $('tab-plan') ? $('tab-instruments') : $('tab-plan');
    next.focus();
    next.click();
  });
  window.addEventListener('hashchange', route);
}

// ---------------------------------------------------------------- lookup

function wireLookup() {
  $('lookup').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const q = $('q').value.trim();
    if (!q) return;
    clearNotices();
    const c = parseCoords(q);
    if (c) {
      setTarget({ ra: c.ra, dec: c.dec, name: null, id: null, z: null, zkind: 'none', zsrc: null, mags: [], src: null });
      return;
    }
    const btn = $('lookup').querySelector('button');
    btn.disabled = true;
    const pending = notice('info', `Resolving “${q}” with CDS Sesame…`);
    const r = await resolveName(q);
    pending.remove();
    btn.disabled = false;
    if (!r) {
      notice('warn', `Could not resolve “${q}”: the name is unknown to Sesame (SIMBAD, NED, VizieR) or the service is unreachable. Enter coordinates instead, for example 150.1 2.2 or 10:00:28.6 +02:12:21.`);
      return;
    }
    setTarget({ ra: r.ra, dec: r.dec, name: q, id: null, z: null, zkind: 'none', zsrc: null, mags: [], src: null });
    notice('info', `“${q}” resolved by ${r.resolver} (via CDS Sesame) to ${formatRa(r.ra)} ${formatDec(r.dec)}.`);
  });
}

// ---------------------------------------------------------------- controls

function wireControls() {
  const amSel = $('am');
  $('date').addEventListener('change', () => {
    const v = $('date').value;
    // Partial or early years ('0002-01-05' while "2027" is being typed) are skipped, not computed.
    if (!validDate(v) || v === state.date) return;
    state.date = v;
    state.dateFromUrl = true;
    invalidate();
  });
  amSel.addEventListener('change', () => { state.am = Number(amSel.value); invalidate(); });
  $('dark').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-sun]');
    if (!b) return;
    state.sunAlt = Number(b.dataset.sun);
    for (const x of $('dark').querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
    invalidate();
  });
  $('extras').addEventListener('change', () => {
    state.extras = $('extras').checked;
    const shown = state.nightFac;
    renderNightPicker();
    if (state.target && state.nightFac !== shown) renderNight(); // the shown telescope was one of those removed
    renderSummary();
    computeStrips(state.gen);
    renderProposals();
  });
  $('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      $('copy').textContent = 'Link copied';
    } catch {
      $('copy').textContent = 'Copy failed: use the address bar';
    }
    setTimeout(() => { $('copy').textContent = 'Copy link'; }, 2000);
  });
}

function syncControls() {
  const amSel = $('am');
  const choices = [...new Set([...AIRMASS_CHOICES, state.am])].sort((a, b) => a - b);
  amSel.replaceChildren(...choices.map((v) => {
    const o = html('option', { value: String(v) }, null, `≤ ${v}`);
    if (v === state.am) o.selected = true;
    return o;
  }));
  $('date').value = state.date;
  for (const x of $('dark').querySelectorAll('button')) x.setAttribute('aria-pressed', String(Number(x.dataset.sun) === state.sunAlt));
}

function updateUrl() {
  const t = state.target;
  if (!t) return;
  const url = buildUrl(location.pathname, { ...t, am: state.am, date: state.dateFromUrl ? state.date : null });
  history.replaceState(null, '', url + location.hash);
}

/** Recompute everything that depends on the date, airmass or darkness settings. */
function invalidate() {
  state.gen += 1;
  state.strips.clear();
  state.space = null; // spaceFor also checks the date; this keeps a stale window from ever being drawn
  updateUrl();
  renderAll();
}

// ---------------------------------------------------------------- target

function zLabel(kind) {
  return { spec: 'z (spectroscopic)', phot: 'z (photometric)', lens: 'Deflector z', none: 'z' }[kind] || 'z';
}

function setTarget(t) {
  state.target = t;
  state.gen += 1;
  state.strips.clear();
  state.space = null;
  if (!state.dateFromUrl) state.date = currentNightDate(state.reg.sites.keck1);
  $('empty').hidden = true;
  $('plan').hidden = false;
  syncControls();
  updateUrl();
  renderTarget();
  renderAll();
}

function renderTarget() {
  const t = state.target;
  const box = $('target');
  box.replaceChildren();
  const title = html('div', {}, box);
  html('h1', {}, title, t.name || `${formatRa(t.ra)} ${formatDec(t.dec)}`);
  const facts = html('div', { class: 'facts' }, box);
  const fact = (k, v) => { const s = html('span', {}, facts, `${k} `); html('b', {}, s, v); };
  fact('RA', `${formatRa(t.ra)} (${t.ra.toFixed(5)}°)`);
  fact('Dec', `${formatDec(t.dec)} (${t.dec.toFixed(5)}°)`);
  fact('Ecliptic latitude', F.deg(eclipticLatitude(t.ra, t.dec)));
  if (t.id) fact('id', t.id);
  if (t.z !== null && t.z !== undefined) fact(zLabel(t.zkind), String(t.z));
  // From the hive's sparkly tab the magnitudes are the arc's (the lensed source's light), not the deflector's.
  const arcMags = /^hive-sparkly$/i.test(t.src || '');
  if (t.mags && t.mags.length) {
    fact(arcMags ? 'Arc mag (lensed source, not the deflector)' : 'mag', t.mags.map((m) => `${m.band} ${m.mag}`).join(' · '));
  }
  if (t.src) {
    const s = html('span', {}, facts, 'from ');
    const hive = /^hive(-([a-z0-9]+))?$/i.exec(t.src); // "hive", or "hive-sparkly", "hive-umap", ... from the visualizer
    if (hive) link(s, 'index.html', hive[2] ? `the hive (${hive[2]})` : 'the hive').removeAttribute('target');
    else html('b', {}, s, t.src);
  }
  const zrow = html('div', { class: 'facts' }, box);
  if (t.zkind === 'lens') {
    html('span', {}, zrow, 'This is the lens (deflector) redshift from the lens catalogue; the lensed source lies behind it at higher z.');
  }
  const lab = html('label', { class: 'field' }, zrow, 'Source z');
  const inp = html('input', { type: 'number', id: 'zsrc', min: '0', max: '30', step: 'any', value: t.zsrc ?? '', placeholder: t.zkind === 'lens' ? 'unknown' : (t.z ?? ''), 'aria-describedby': 'zsrc-msg' }, lab);
  html('span', { class: 'muted small' }, zrow, 'used for the redshifted-line coverage below');
  const msg = html('span', { class: 'small', id: 'zsrc-msg', role: 'status' }, zrow);
  inp.addEventListener('change', () => {
    // A number box gives '' for text it cannot read (validity.badInput): that is reported too, not dropped.
    const r = inp.validity && inp.validity.badInput
      ? { value: null, error: 'That is not a number: the line coverage uses no source z' }
      : parseZsrc(inp.value);
    t.zsrc = r.value;
    msg.replaceChildren();
    if (r.error) {
      html('span', { class: 'ico warn', 'aria-hidden': 'true' }, msg, '!');
      msg.append(r.error);
    }
    updateUrl();
    renderCoverageSafe();
  });
}

// ---------------------------------------------------------------- computations

function facilityIds() {
  return [...CORE, ...(state.extras ? EXTRA : [])];
}

function stripFor(id) {
  if (!state.strips.has(id)) {
    const reg = state.reg;
    const f = reg.facilities[id];
    const site = reg.sites[f.site];
    const sunAltDeg = f.night && f.night.type === 'local_clock' ? undefined : state.sunAlt;
    state.strips.set(id, usableStrip(state.target, f, site, { start: state.date, nights: NIGHTS, airmassLimit: state.am, sunAltDeg }));
  }
  return state.strips.get(id);
}

/** JWST and HST windows from the chosen date, recomputed whenever the target or the date changes. */
function spaceFor() {
  const key = `${state.target.ra},${state.target.dec},${state.date}`;
  if (!state.space || state.space.key !== key) {
    const start = new Date(`${state.date}T00:00:00Z`);
    const F_ = state.reg.facilities;
    state.space = {
      key,
      start,
      jwst: jwstWindows(state.target, F_.jwst.visibility, { start, days: SPACE_DAYS }),
      hst: hstWindows(state.target, F_.hst.visibility, { start, days: SPACE_DAYS }),
    };
  }
  return state.space;
}

const iso = (d) => d.toISOString().slice(0, 10);

function daysInPeriod(windows, p) {
  let n = 0;
  for (const w of windows) {
    const a = Math.max(Date.parse(`${p.start}T00:00:00Z`), w.start.getTime());
    const b = Math.min(p.end ? Date.parse(`${p.end}T00:00:00Z`) : Infinity, w.end.getTime());
    if (b >= a) n += Math.round((b - a) / 86400e3) + 1;
  }
  return n;
}

function transitAlt(site, dec) {
  return 90 - Math.abs(site.lat_deg - dec);
}

// ---------------------------------------------------------------- render all

function renderAll() {
  if (!state.target) return;
  const gen = state.gen;
  renderSummary();
  renderNightPicker();
  renderNight();
  renderSpace();
  renderProposals();
  renderArchivesSafe();
  renderCoverageSafe();
  renderGuideStarsSafe();
  computeStrips(gen);
}

function safe(fn, host, what) {
  try {
    fn();
  } catch (e) {
    host.replaceChildren();
    notice('error', `${what} failed: ${e.message}`, host);
    // Keep a trace for debugging without failing the page.
    console.warn(e);
  }
}

function renderArchivesSafe() { safe(() => renderArchives($('data-body'), state), $('data-body'), 'Archive search'); }
function renderCoverageSafe() { safe(() => renderCoverage($('coverage-body'), state), $('coverage-body'), 'Line coverage'); }
function renderGuideStarsSafe() { safe(() => renderGuideStars($('ao-body'), state), $('ao-body'), 'Guide-star search'); }

async function computeStrips(gen) {
  const ids = facilityIds();
  $('strip-status').textContent = 'Computing…';
  for (const id of ids) {
    if (gen !== state.gen) return;
    if (!state.strips.has(id)) {
      await idle();
      if (gen !== state.gen) return;
      stripFor(id);
    }
    renderSummaryRow(id);
  }
  if (gen !== state.gen) return;
  $('strip-status').textContent = '';
  renderStrip();
}

// ---------------------------------------------------------------- summary

function renderSummary() {
  const host = $('summary-body');
  host.replaceChildren();
  const t = html('table', { class: 'data summary' }, html('div', { class: 'table-scroll' }, host));
  const hr = html('tr', {}, html('thead', {}, t));
  const night = F.niceDate(state.date);
  for (const [label, num] of [['Facility', false], [`Night of ${night}`, true], ['Next usable window', false], ['This semester or cycle', true], ['Next semester or cycle', true], ['Next deadline', false], ['Notes', false]]) {
    html('th', { scope: 'col', class: num ? 'num' : '' }, hr, label);
  }
  const tb = html('tbody', { id: 'summary-rows' }, t);
  for (const id of ['jwst', 'hst', ...facilityIds()]) {
    const tr = html('tr', { 'data-fac': id }, tb);
    const f = state.reg.facilities[id];
    const name = html('td', {}, tr, f.name);
    const siteName = f.kind === 'space' ? 'space' : state.reg.sites[f.site].name;
    html('span', { class: 'sub' }, name, (siteName.match(/\(([^)]+)\)/) || [null, siteName])[1]);
    for (let i = 0; i < 6; i++) html('td', { class: i === 0 || i === 2 || i === 3 ? 'num' : '' }, tr, i === 0 ? '…' : '');
  }
  renderSummaryRow('jwst');
  renderSummaryRow('hst');
}

function whenText(d) {
  if (d.date) return `${F.niceDate(d.date)}${d.time ? `, ${d.time}` : ''}`;
  return d.when || 'date not announced';
}

function deadlineCell(td, f) {
  const d = nextDeadline(f, iso(new Date()));
  if (!d) { td.textContent = 'none announced'; td.className = 'muted'; return; }
  html('div', {}, td, d.label);
  const line = html('div', { class: 'small' }, td);
  html('span', {}, line, `${whenText(d)} `);
  statusTag(line, d.status);
  const chk = html('div', { class: 'small' }, td);
  link(chk, d.source_url, 'check the official page');
}

function renderSummaryRow(id) {
  const tr = document.querySelector(`#summary-rows tr[data-fac="${id}"]`);
  if (!tr) return;
  const f = state.reg.facilities[id];
  const cells = [...tr.children].slice(1);
  cells.forEach((c) => c.replaceChildren());
  const today = state.date;
  const t = state.target;
  if (f.kind === 'space') {
    const sp = spaceFor();
    const w = id === 'jwst' ? sp.jwst.windows : sp.hst.windows;
    const day0 = w.find((x) => iso(x.start) <= today && iso(x.end) >= today);
    cells[0].textContent = day0 ? 'in window' : 'not in window';
    const next = w.find((x) => iso(x.end) >= today);
    if (id === 'jwst' && sp.jwst.cvz) cells[1].textContent = 'all year (continuous viewing zone)';
    else if (next) {
      html('div', {}, cells[1], F.dateRange(iso(next.start) < today ? today : iso(next.start), iso(next.end)));
      html('div', { class: 'small muted' }, cells[1], `${next.days} days${iso(next.start) <= today ? ', open now' : ''}`);
    } else cells[1].textContent = 'none in 3 years';
    const cur = periodAt(f, today);
    const nxt = (f.periods || []).find((p) => p.start > today);
    if (cur) cells[2].textContent = `${cur.label}: ${daysInPeriod(w, { start: today, end: cur.end })} d left`;
    if (nxt) {
      // A cycle without a published end is counted over 12 months and labelled so.
      const end = nxt.end || iso(new Date(Date.UTC(+nxt.start.slice(0, 4) + 1, +nxt.start.slice(5, 7) - 1, +nxt.start.slice(8, 10) - 1)));
      cells[3].textContent = `${nxt.label}: ${daysInPeriod(w, { start: nxt.start, end })} d${nxt.end ? '' : ' (12 months assumed)'}`;
    }
    deadlineCell(cells[4], f);
    if (id === 'hst') cells[5].textContent = 'Sun angle ≥ 60.3° (62.5° conservative); reduced gyro mode limits the rest: confirm with APT';
    else cells[5].textContent = `Ecliptic latitude ${F.deg(sp.jwst.ecl_lat)}${sp.jwst.cvz ? ', in the CVZ' : ''}`;
    return;
  }
  const site = state.reg.sites[f.site];
  const notes = [];
  const ta = transitAlt(site, t.dec);
  if (f.pointing && f.pointing.dec_max_deg !== undefined && t.dec > f.pointing.dec_max_deg) notes.push(`north of the +${f.pointing.dec_max_deg}° limit`);
  else if (ta < (f.pointing ? f.pointing.min_alt_deg : 0)) notes.push(`transits at ${F.deg(ta)}, below the ${F.deg(f.pointing.min_alt_deg, 0)} limit`);
  else notes.push(`transits at ${F.deg(ta)} (airmass ${F.am(1 / Math.sin(ta * Math.PI / 180))})`);
  if (f.status) notes.push(f.status);
  cells[5].textContent = notes.join('; ');
  deadlineCell(cells[4], f);
  if (!state.strips.has(id)) { cells[0].textContent = '…'; return; }
  const strip = state.strips.get(id);
  const n0 = strip[0];
  cells[0].textContent = f.night && f.night.count_daytime ? `${F.hours(n0.usable_h)} (${F.hours(n0.night_h)} night)` : F.hours(n0.usable_h);
  const wins = stripWindows(strip, 1);
  const w = wins[0];
  if (w) {
    html('div', {}, cells[1], F.dateRange(w.start, w.end) + (w.end === strip[strip.length - 1].date ? ' (or later)' : ''));
    html('div', { class: 'small muted' }, cells[1], `${w.nights} nights ≥ 1 h, up to ${F.hours(w.peak_h)}${w.start === today ? ', open now' : ''}`);
  } else {
    cells[1].textContent = 'none in 18 months';
  }
  const tot = periodTotals(strip, f.periods);
  const cur = tot.find((p) => p.start <= today && (!p.end || p.end >= today));
  const nxt = tot.find((p) => p.start > today);
  if (cur) cells[2].textContent = `${cur.label} (rest): ${F.hoursInt(cur.usable_h)}`;
  if (nxt) cells[3].textContent = `${nxt.label}: ${F.hoursInt(nxt.usable_h)}${nxt.complete ? '' : '*'}`;
}

// ---------------------------------------------------------------- nightly chart

function renderNightPicker() {
  const host = $('night-pick');
  host.replaceChildren();
  const ids = facilityIds();
  if (!ids.includes(state.nightFac)) state.nightFac = 'keck1';
  for (const id of ids) {
    const b = html('button', { type: 'button', 'aria-pressed': String(id === state.nightFac), 'data-fac': id }, host, state.reg.facilities[id].name);
    b.addEventListener('click', () => {
      state.nightFac = id;
      for (const x of host.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
      renderNight();
    });
  }
}

function renderNight() {
  const f = state.reg.facilities[state.nightFac];
  const site = state.reg.sites[f.site];
  const fullDay = !!(f.night && f.night.count_daytime);
  const curve = nightCurve(state.target, site, state.date, 5, { fullDay });
  const clock = f.night && f.night.type === 'local_clock';
  const usable = curveUsable(curve, f, { airmassLimit: state.am, sunAltDeg: clock ? undefined : state.sunAlt });
  const ev = curve.events;
  const tzl = F.tzName(site.tz, curve.mid);
  state.night = { curve, usable, f, site, tzl, clock };

  const info = $('night-info');
  info.replaceChildren();
  const tl = (d) => (d ? `${F.hm(d, site.tz)}` : '–');
  const p1 = html('p', {}, info);
  html('b', {}, p1, `${F.hours(usable.hours)} usable`);
  const rule = fullDay
    ? ` at ${f.name} on the night of ${F.niceDate(state.date)} (day and night count; ${F.hours(usable.nightHours)} at night, ${f.night.night_start}–${f.night.night_end} local), airmass ≤ ${state.am}, above the pointing limit.`
    : ` at ${f.name} on the night of ${F.niceDate(state.date)}: Sun below ${state.sunAlt}°, airmass ≤ ${state.am}, above the pointing limit.`;
  html('span', {}, p1, rule);
  const p2 = html('p', { class: 'muted small' }, info);
  p2.textContent = `${site.name}: sunset ${tl(ev.sunset)}, astronomical dusk ${tl(ev.astro_dusk)}, dawn ${tl(ev.astro_dawn)}, sunrise ${tl(ev.sunrise)} ${tzl}. `
    + `Moon ${Math.round(curve.moon.illum * 100)}% illuminated, ${F.deg(curve.moon.sep, 0)} from the target at mid-night.`;

  const leg = $('night-legend');
  leg.replaceChildren();
  const items = [
    { label: 'Target, usable', kind: 'line', color: COLORS.accent },
    { label: 'Target, outside limits', kind: 'line', color: COLORS.dim },
    { label: 'Moon', kind: 'line', color: COLORS.ink2 },
    { label: 'Pointing and airmass limits', kind: 'line', color: COLORS.ink2 },
    { label: 'Usable time', kind: 'bar', color: COLORS.accent },
  ];
  if (clock) items.push({ label: `ALMA night (${f.night.night_start}–${f.night.night_end} local)`, kind: 'bar', color: COLORS.ink2 });
  items.push({ label: 'Sky: day, twilights, night (lighter to darker)', kind: 'swatch', color: '#222222', border: 'rgba(255,255,255,0.25)' });
  legend(leg, items);
  drawNightNow();

  const notes = $('night-notes');
  notes.replaceChildren();
  if (f.pointing && f.pointing.notes) {
    const p = html('p', { class: 'caveat' }, notes, `Pointing (${f.name}): ${f.pointing.notes} `);
    link(p, f.pointing.source_url, 'source');
  }
  for (const r of (f.pointing && f.pointing.restrictions) || []) {
    const p = html('p', { class: 'caveat' }, notes, `${r.period}: ${r.text} `);
    link(p, r.source_url, 'source');
  }
  if (f.night && f.night.text) {
    const p = html('p', { class: 'caveat' }, notes, `Night definition: ${f.night.text} `);
    link(p, f.night.source_url, 'source');
  }
  html('p', { class: 'caveat' }, notes, 'Altitudes are geometric (no refraction), from Astronomy Engine; checked against astropy to 0.01°. The usable time and the strip below use the same rules.');

  const tv = $('night-table');
  tv.replaceChildren();
  const d = tableView(tv, 'Table view: events and altitude every 30 minutes');
  const evRows = [
    ['Sunset', ev.sunset], ['Civil dusk (−6°)', ev.civil_dusk], ['Nautical dusk (−12°)', ev.nautical_dusk],
    ['Astronomical dusk (−18°)', ev.astro_dusk], ['Astronomical dawn (−18°)', ev.astro_dawn], ['Nautical dawn (−12°)', ev.nautical_dawn],
    ['Civil dawn (−6°)', ev.civil_dawn], ['Sunrise', ev.sunrise], ['Moonrise', ev.moonrise], ['Moonset', ev.moonset],
  ].map(([k, v]) => ({ k, local: v ? F.hm(v, site.tz) : '–', ut: v ? F.hm(v) : '–' }));
  table(d, [{ label: 'Event', key: 'k' }, { label: `Local (${tzl})`, key: 'local' }, { label: 'UT', key: 'ut' }], evRows, `Sun and Moon events, ${site.name}`);
  const S = curve.samples;
  const rows = S.map((s, i) => ({ s, i })).filter(({ i }) => i % 6 === 0);
  table(d, [
    { label: `Local (${tzl})`, cell: (r, td) => { td.textContent = F.hm(r.s.t, site.tz); } },
    { label: 'UT', cell: (r, td) => { td.textContent = F.hm(r.s.t); } },
    { label: 'LST', cell: (r, td) => { td.textContent = F.lstHM(r.s.lst); } },
    { label: 'Altitude', num: true, cell: (r, td) => { td.textContent = F.deg(r.s.alt); } },
    { label: 'Airmass', num: true, cell: (r, td) => { td.textContent = F.am(r.s.airmass); } },
    { label: 'Azimuth', num: true, cell: (r, td) => { td.textContent = F.deg(r.s.az, 0); } },
    { label: 'Limit', num: true, cell: (r, td) => { td.textContent = F.deg(usable.limits[r.i]); } },
    { label: 'Sun', num: true, cell: (r, td) => { td.textContent = F.deg(r.s.sunAlt, 0); } },
    { label: 'Moon alt.', num: true, cell: (r, td) => { td.textContent = F.deg(r.s.moonAlt, 0); } },
    { label: 'Moon sep.', num: true, cell: (r, td) => { td.textContent = F.deg(r.s.moonSep, 0); } },
    { label: 'Usable', cell: (r, td) => { td.textContent = usable.flags[r.i] ? 'yes' : 'no'; } },
  ], rows, 'Target altitude');
}

function drawNightNow() {
  const n = state.night;
  if (!n) return;
  drawNight($('night-chart'), {
    curve: n.curve, usable: n.usable, tz: n.site.tz, tzLabel: n.tzl, amLimit: state.am, clockNight: n.clock,
    label: `Altitude of the target through the night of ${state.date} at ${n.f.name}, with the Moon and the pointing limits.`,
  });
}

// ---------------------------------------------------------------- strip

function renderStrip() {
  const reg = state.reg;
  const ids = facilityIds().filter((id) => state.strips.has(id));
  if (!ids.length) return;
  const rows = ids.map((id) => {
    const f = reg.facilities[id];
    const strip = state.strips.get(id);
    const mm = f.kind === 'ground-mm' || (f.night && f.night.count_daytime);
    return {
      id, name: f.name, strip, periods: f.periods, totals: periodTotals(strip, f.periods), shutdowns: f.shutdowns,
      configs: id === 'alma' ? f.configurations : null, yMax: mm ? 24 : 12, nightLine: mm, darkLine: !mm,
      subtitle: mm ? 'day and night' : `Sun below ${state.sunAlt}°`,
    };
  });
  state.stripRows = rows;
  const leg = $('strip-legend');
  leg.replaceChildren();
  legend(leg, [
    { label: 'Usable hours per night', kind: 'line', color: COLORS.accent },
    { label: 'Hours of darkness (the most possible)', kind: 'line', color: COLORS.ink2 },
    { label: 'ALMA and sub-mm: usable at night', kind: 'line', color: COLORS.series2 },
    { label: 'Shutdown', kind: 'swatch', color: 'rgba(156,156,156,0.35)' },
    { label: 'ALMA configuration, compact to extended', kind: 'swatch', color: 'linear-gradient(90deg,#1757ac,#b6d5f8)' },
  ]);
  drawStripNow();
  const tv = $('strip-table');
  tv.replaceChildren();
  const d = tableView(tv, 'Table view: hours per semester or cycle, and windows');
  const pr = [];
  for (const r of rows) for (const p of r.totals) pr.push({ fac: r.name, ...p });
  table(d, [
    { label: 'Facility', key: 'fac' },
    { label: 'Semester or cycle', cell: (r, td) => { td.textContent = `${r.label}${r.complete ? '' : ' (partial)'}`; } },
    { label: 'Dates', cell: (r, td) => { td.textContent = `${r.start} to ${r.end || 'open'}`; } },
    { label: 'Usable hours', num: true, cell: (r, td) => { td.textContent = F.hoursInt(r.usable_h); } },
    { label: 'Of which at night', num: true, cell: (r, td) => { td.textContent = F.hoursInt(r.night_h); } },
    { label: 'Nights ≥ 0.5 h', num: true, key: 'nights' },
  ], pr, `Usable hours from ${state.date} (airmass ≤ ${state.am})`);
  const wr = [];
  for (const r of rows) for (const w of stripWindows(r.strip, 1)) wr.push({ fac: r.name, ...w });
  table(d, [
    { label: 'Facility', key: 'fac' },
    { label: 'Window (nights with ≥ 1 h)', cell: (r, td) => { td.textContent = `${r.start} to ${r.end}`; } },
    { label: 'Nights', num: true, key: 'nights' },
    { label: 'Total', num: true, cell: (r, td) => { td.textContent = F.hoursInt(r.total_h); } },
    { label: 'Best night', num: true, cell: (r, td) => { td.textContent = F.hours(r.peak_h); } },
  ], wr, 'Windows');
}

function drawStripNow() {
  if (!state.stripRows) return;
  drawStrip($('strip-chart'), {
    start: state.date, rows: state.stripRows,
    label: `Usable hours per night for ${NIGHTS} nights from ${state.date} at each ground facility, with semesters, the ALMA shutdown and configurations.`,
  });
}

// ---------------------------------------------------------------- space

function renderSpace() {
  const sp = spaceFor();
  const F_ = state.reg.facilities;
  const leg = $('space-legend');
  leg.replaceChildren();
  legend(leg, [
    { label: 'Schedulable window', kind: 'swatch', color: COLORS.accent },
    { label: `HST marginal: Sun angle ${F_.hst.visibility.sun_min_deg}–${F_.hst.visibility.sun_min_conservative_deg}°`, kind: 'swatch', color: COLORS.marginal },
    { label: 'Sun angle of the target', kind: 'line', color: COLORS.accent },
    { label: 'JWST field of regard', kind: 'swatch', color: 'rgba(255,255,255,0.12)' },
  ]);
  drawSpaceNow();
  const notes = $('space-notes');
  notes.replaceChildren();
  const vj = F_.jwst.visibility;
  const pj = html('p', { class: 'caveat' }, notes, `JWST: ${vj.elong_note} Windows here ignore position-angle constraints, which narrow the usable dates for a given aperture orientation: check with `);
  link(pj, F_.jwst.links.gtvt, 'jwst_gtvt');
  pj.append(' or APT. ');
  link(pj, vj.rules[0].source_url, 'Field of regard (JDox)');
  const vh = F_.hst.visibility;
  const ph = html('p', { class: 'caveat' }, notes, `HST: in reduced gyro mode since ${F_.hst.gyro_mode.since}. The Sun limit is ${vh.sun_min_deg}° on the `);
  link(ph, vh.sun_min_source.source_url, 'RGM tips page');
  ph.append(`; the Cycle 34 Primer and the RGM Primer say ${vh.sun_min_conservative_deg}°, so the darker bars are marginal. Only about 40–50% of the sky is accessible on a given day, set by the star trackers' view and the 56-day orbit precession, so these windows are necessary but not sufficient. `);
  link(ph, vh.how_to_check.source_url, 'Confirm with the APT Visit Planner');
  ph.append('.');
  const tv = $('space-table');
  tv.replaceChildren();
  const d = tableView(tv, 'Table view: windows');
  const rows = [
    ...sp.jwst.windows.map((w) => ({ fac: 'JWST', kind: `field of regard (${vj.elong_min_deg}–${vj.elong_max_deg}°)`, ...w })),
    ...sp.hst.windows.map((w) => ({ fac: 'HST', kind: `Sun angle ≥ ${vh.sun_min_deg}°`, ...w })),
    ...sp.hst.windows_conservative.map((w) => ({ fac: 'HST', kind: `Sun angle ≥ ${vh.sun_min_conservative_deg}° (conservative)`, ...w })),
  ];
  table(d, [
    { label: 'Telescope', key: 'fac' }, { label: 'Constraint', key: 'kind' },
    { label: 'Start', cell: (r, td) => { td.textContent = iso(r.start); } },
    { label: 'End', cell: (r, td) => { td.textContent = iso(r.end); } },
    { label: 'Days', num: true, key: 'days' },
  ], rows, `Windows from ${state.date} for ${SPACE_DAYS} days (daily resolution, 00:00 UT)`);
}

function drawSpaceNow() {
  const sp = spaceFor();
  const F_ = state.reg.facilities;
  drawSpace($('space-chart'), {
    start: sp.start, days: SPACE_DAYS, jwst: sp.jwst, hst: sp.hst,
    vis: { jwst: F_.jwst.visibility, hst: F_.hst.visibility }, periods: { jwst: F_.jwst.periods, hst: F_.hst.periods },
    label: `JWST and HST windows for ${SPACE_DAYS} days from ${state.date}, with the target's Sun angle.`,
  });
}

// ---------------------------------------------------------------- proposals

const LINK_KEYS = [
  ['proposals', 'Proposals'], ['cfp_cycle6', 'Cycle 6 call'], ['key_dates', 'Key dates'], ['instrument_status', 'Instrument availability'],
  ['etc', 'ETC'], ['etc_gui', 'ETC'], ['apt', 'APT'], ['archive', 'Archive'], ['planning', 'Planning'], ['home', 'Home'],
];

function renderProposals() {
  const host = $('proposals-body');
  host.replaceChildren();
  const today = iso(new Date());
  const cards = html('div', { class: 'cards' }, host);
  for (const id of ['jwst', 'hst', ...facilityIds()]) {
    const f = state.reg.facilities[id];
    const card = html('article', { class: 'card' }, cards);
    html('h4', {}, card, f.name);
    const dl = html('dl', { class: 'kv' }, card);
    const cur = periodAt(f, state.date);
    const nxt = (f.periods || []).find((p) => p.start > state.date);
    if (cur || nxt) {
      html('dt', {}, dl, 'Periods');
      html('dd', {}, dl, [cur && `${cur.label} now (to ${cur.end || 'open'})`, nxt && `${nxt.label} from ${nxt.start}`].filter(Boolean).join('; '));
    }
    if (f.status) { html('dt', {}, dl, 'Status'); html('dd', {}, dl, f.status); }
    const next = nextDeadline(f, today);
    html('dt', {}, dl, 'Next deadline');
    const nd = html('dd', {}, dl);
    if (!next) nd.textContent = 'none announced';
    else {
      html('b', {}, nd, `${next.label}: ${whenText(next)} `);
      statusTag(nd, next.status);
      nd.append(' ');
      link(nd, next.source_url, 'check the official page', `Read ${next.verified_on}`);
      if (next.notes) html('div', { class: 'small muted' }, nd, next.notes);
    }
    const others = upcomingDeadlines(f, today).filter((d) => d !== next);
    if (others.length) {
      html('dt', {}, dl, 'Other dates');
      const dd = html('dd', {}, dl);
      const ul = html('ul', {}, dd);
      for (const d of others.slice(0, 4)) {
        const li = html('li', {}, ul);
        html('span', {}, li, `${d.label}: ${whenText(d)} `);
        statusTag(li, d.status);
        li.append(' ');
        link(li, d.source_url, 'source', `Read ${d.verified_on}`);
      }
    }
    if (f.access && f.access.length) {
      const det = html('details', { class: 'access' }, card);
      html('summary', { class: 'small' }, det, `How to get time: ${f.access.length} route${f.access.length > 1 ? 's' : ''}`);
      const ul2 = html('ul', {}, det);
      for (const a of f.access) {
        const li = html('li', {}, ul2);
        link(li, a.url || a.source_url, a.route);
        if (a.who) html('div', { class: 'small muted' }, li, a.who);
      }
    }
    const links = html('div', { class: 'links small' }, card);
    const seen = new Set();
    for (const [k, label] of LINK_KEYS) {
      const u = f.links && f.links[k];
      if (!u || seen.has(u)) continue;
      seen.add(u);
      link(links, u, label);
    }
    html('p', { class: 'small muted' }, card, `Read from official pages on ${f.verified_on}.`);
  }
}

// ---------------------------------------------------------------- instruments (D11)

const UNIT_TO_UM = { um: 1, nm: 1e-3, A: 1e-4, mm: 1e3, GHz: null };

function renderInstrumentsFilters() {
  const tags = [...new Set(state.rows.flatMap((r) => r.tags))].sort();
  const sel = $('ins-mode');
  sel.replaceChildren(html('option', { value: '' }, null, 'Any mode'), ...tags.map((t) => html('option', { value: t }, null, t)));
  const fsel = $('ins-fac');
  const facs = [...new Map(state.rows.map((r) => [r.facility, r.facilityName])).entries()];
  fsel.replaceChildren(html('option', { value: '' }, null, 'Any facility'), ...facs.map(([id, n]) => html('option', { value: id }, null, n)));
  for (const id of ['ins-wl', 'ins-unit', 'ins-mode', 'ins-fac', 'ins-offered', 'ins-text']) {
    $(id).addEventListener('input', renderInstruments);
    $(id).addEventListener('change', renderInstruments);
  }
  $('ins-reset').addEventListener('click', () => {
    $('ins-wl').value = '';
    $('ins-mode').value = '';
    $('ins-fac').value = '';
    $('ins-offered').checked = false;
    $('ins-text').value = '';
    renderInstruments();
  });
}

function wavelengthUm() {
  const v = Number($('ins-wl').value);
  if (!$('ins-wl').value || !Number.isFinite(v) || v <= 0) return NaN;
  const u = $('ins-unit').value;
  if (u === 'GHz') return 299792.458 / v;  // c / nu in microns
  return v * UNIT_TO_UM[u];
}

function coverageText(r) {
  const ok = Number.isFinite(r.wl_min_um) && Number.isFinite(r.wl_max_um);
  if (r.freq_ghz) return `${r.freq_ghz[0]}–${r.freq_ghz[1]} GHz${ok ? ` (${(r.wl_min_um / 1000).toFixed(2)}–${(r.wl_max_um / 1000).toFixed(2)} mm)` : ''}`;
  if (!ok) return 'see notes';
  const f = (v) => (v >= 10 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(3).replace(/0$/, ''));
  return `${f(r.wl_min_um)}–${f(r.wl_max_um)} µm`;
}

function renderInstruments() {
  const rows = filterRows(state.rows, {
    wl_um: wavelengthUm(), mode: $('ins-mode').value || null, facility: $('ins-fac').value || null,
    offeredOnly: $('ins-offered').checked, text: $('ins-text').value,
  });
  $('ins-count').textContent = `${rows.length} of ${state.rows.length} modes`;
  const host = $('ins-table');
  host.replaceChildren();
  table(host, [
    { label: 'Facility', cell: (r, td) => { td.textContent = r.facilityName; } },
    { label: 'Instrument', cell: (r, td) => { td.textContent = r.instrument; } },
    { label: 'Mode', cell: (r, td) => { html('div', {}, td, r.mode); if (r.tags.length) html('div', { class: 'small muted' }, td, r.tags.join(', ')); } },
    { label: 'Coverage', cell: (r, td) => { td.textContent = coverageText(r); } },
    { label: 'R', num: true, cell: (r, td) => { td.textContent = r.R_min || r.R_max ? (r.R_min && r.R_max && r.R_min !== r.R_max ? `${r.R_min.toLocaleString('en-US')}–${r.R_max.toLocaleString('en-US')}` : (r.R_max || r.R_min).toLocaleString('en-US')) : '–'; } },
    { label: 'Field', cell: (r, td) => { td.textContent = r.fov || '–'; td.classList.add('small'); } },
    { label: 'AO / notes', cell: (r, td) => {
      td.classList.add('small');
      td.textContent = [aoSummary(r.ao), r.notes].filter(Boolean).join(' · ') || '–';
      if (r.ao && r.ao.guide_star_requirement) td.title = r.ao.guide_star_requirement;
    } },
    { label: 'Offered', cell: (r, td) => {
      const o = r.offered || {};
      statusTag(td, o.status);
      if (o.period) html('div', { class: 'small muted' }, td, o.period);
      if (o.quote) td.title = o.quote;
      if (r.verified === false) { td.append(' '); tag(td, 'unverified', 'warn'); }
    } },
    { label: 'Links', cell: (r, td) => {
      const box = html('div', { class: 'links small' }, td);
      if (r.manual_url) link(box, r.manual_url, 'manual');
      if (r.etc_url) link(box, r.etc_url, 'ETC');
      if (r.source_url && r.source_url !== r.manual_url) link(box, r.source_url, 'source', `Read ${r.verified_on}`);
      if (r.offered && r.offered.source_url) link(box, r.offered.source_url, 'availability');
    } },
  ], rows, 'Instrument modes (check availability on the official page before proposing)');
}

function renderExtrasSummary() {
  const host = $('ins-extras');
  host.replaceChildren();
  html('h3', {}, host, 'Other Maunakea telescopes (summary only)');
  const ul = html('ul', { class: 'small' }, host);
  for (const id of EXTRA) {
    const f = state.reg.facilities[id];
    const li = html('li', {}, ul);
    html('b', {}, li, `${f.name}: `);
    li.append(`${f.instruments_summary || ''} `);
    const u = (f.links && (f.links.instruments || f.links.home)) || f.source_url;
    if (u) link(li, u, 'official page');
  }
}

// ---------------------------------------------------------------- resize

let resizeTimer = null;
function redrawCharts(force = false) {
  if (!state.target || $('view-plan').hidden) return;
  const w = $('plan').clientWidth;
  if (!force && state.widths.get('plan') === w) return;
  state.widths.set('plan', w);
  drawNightNow();
  drawStripNow();
  drawSpaceNow();
  renderCoverageSafe();
}

// ---------------------------------------------------------------- init

async function init() {
  wireTabs();
  wireLookup();
  wireControls();
  try {
    const r = await fetch(REG_URL);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    state.reg = await r.json();
  } catch (e) {
    notice('error', `Could not load the facility registry (${e.message}). Serve the viz folder over http (for example python -m http.server) rather than opening the file directly.`);
    return;
  }
  const problems = checkRegistry(state.reg);
  if (problems.length) notice('warn', `Facility registry problems: ${problems.slice(0, 5).join('; ')}`);
  $('verified').textContent = state.reg.verified_on;
  state.rows = instrumentRows(state.reg);
  renderInstrumentsFilters();
  renderInstruments();
  renderExtrasSummary();

  const p = parseParams(location.search);
  for (const e of p.errors) notice('error', `URL: ${e}`);
  for (const w of p.warnings) notice('warn', `URL: ${w}`);
  state.am = p.am;
  if (p.date) { state.date = p.date; state.dateFromUrl = true; }
  if (p.ra !== null && p.dec !== null) {
    setTarget({ ra: p.ra, dec: p.dec, name: p.name, id: p.id, z: p.z, zkind: p.zkind, zsrc: p.zsrc, mags: p.mags, src: p.src });
    if (p.name) $('q').value = p.name;
  } else {
    $('empty').hidden = false;
    $('plan').hidden = true;
  }
  route();
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => redrawCharts(false), 150);
  }).observe($('plan'));
  document.body.dataset.ready = 'true';
}

init();
