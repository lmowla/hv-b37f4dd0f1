// Observe window: wires the URL contract, the lookup box, the main view (one headline, one timeline lane per
// facility, tonight's altitude) and the detail views (#detail=<facility> or #detail=target) to the tested modules.
import { parseParams, buildUrl, validDate, parseZsrc, DEFAULT_AIRMASS } from './params.js';
import { parseCoords, resolveName, formatRa, formatDec } from './resolver.js';
import { nightCurve, curveUsable, usableStrip, periodTotals, stripWindows, currentNightDate } from './ground.js';
import { jwstWindows, hstWindows } from './space.js';
import { checkRegistry, instrumentRows, filterRows, upcomingDeadlines, nextDeadline, periodAt } from './registry.js';
import { eclipticLatitude } from './astro.js';
import { drawNight, drawStrip, drawSpace, legend, html, svg, COLORS } from './charts.js';
import * as F from './fmt.js';
import { archiveModel, archiveKey, archiveSummary, renderArchiveDetail, FACILITIES, LABELS } from './archives.js';
import { renderCoverage } from './coverage.js';
import { renderGuideStars, aoFacilities } from './guidestars.js';
import { aoSummary } from './ao.js';
import { icon, facilityIcon } from './icons.js';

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
  archive: null, detail: null, lastDetail: null,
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
  return html('a', { href, target: '_blank', rel: 'noopener', title }, parent, text);
}

/** A status word with a dot in its colour: offered, confirmed, expected, passed, ... */
function statusTag(parent, status) {
  const s = String(status || '').toLowerCase() || 'unknown';
  const cls = s === 'offered' || s === 'confirmed' ? 'ok' : s === 'not offered' || s === 'passed' || s === 'not open' ? 'bad' : 'warn';
  const t = html('span', { class: `word ${cls}` }, parent);
  html('span', { class: `ico ${cls}`, 'aria-hidden': 'true' }, t);
  t.append(s);
  return t;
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
const listText = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const iso = (d) => d.toISOString().slice(0, 10);

// ---------------------------------------------------------------- routes

/** '#instruments', '#detail=keck1', '#detail=target' or nothing. */
function hashParams() {
  return new URLSearchParams(location.hash.replace(/^#/, ''));
}

function detailIds() {
  return ['target', 'jwst', 'hst', ...CORE, 'euclid', ...EXTRA];
}

function route() {
  const hp = hashParams();
  const tab = hp.has('instruments') ? 'instruments' : 'plan';
  for (const [id, view] of [['tab-plan', 'view-plan'], ['tab-instruments', 'view-instruments']]) {
    const on = id === `tab-${tab}`;
    $(id).setAttribute('aria-selected', String(on));
    $(id).tabIndex = on ? 0 : -1;
    $(view).hidden = !on;
  }
  const d = hp.get('detail');
  const want = tab === 'plan' && state.target && detailIds().includes(d) ? d : null;
  const was = state.detail;
  state.detail = want;
  if (!state.target) return;
  $('overview').hidden = !!want;
  $('detail').hidden = !want;
  document.title = want ? `${detailName(want)} · ${targetName()} · e-hive Observe` : `${targetName()} · e-hive Observe`;
  if (want) {
    if (want !== was || !$('detail').childElementCount) {
      renderDetail();
      window.scrollTo(0, 0);
      const h = $('detail-title');
      if (h && was !== undefined) h.focus({ preventScroll: true });
    }
    state.lastDetail = want;
  } else if (tab === 'plan') {
    $('detail').replaceChildren();
    redrawCharts(true);
    if (was && state.lastDetail) {
      const a = document.querySelector(`#fac-list a[data-fac="${state.lastDetail}"]`) || document.querySelector('#target a.more');
      if (a) a.focus({ preventScroll: false });
    }
  }
}

function openList() {
  history.pushState(null, '', location.pathname + location.search);
  route();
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
  window.addEventListener('popstate', route);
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

// ---------------------------------------------------------------- settings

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
    if (!state.target) return;
    // A detail of a telescope that was just hidden goes back to the list.
    if (!state.extras && EXTRA.includes(state.detail)) openList();
    renderOverview();
    computeStrips(state.gen);
    if (state.detail === 'target') renderDetail();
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
  $('settings-summary').textContent = `Night of ${F.niceDate(state.date)} · airmass ≤ ${state.am} · Sun below ${state.sunAlt}°`;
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
  syncControls();
  updateUrl();
  renderAll();
}

// ---------------------------------------------------------------- target

function zLabel(kind) {
  return { spec: 'z (spectroscopic)', phot: 'z (photometric)', lens: 'Deflector z', none: 'z' }[kind] || 'z';
}

const targetName = () => (state.target ? state.target.name || `${formatRa(state.target.ra)} ${formatDec(state.target.dec)}` : '');
const detailName = (id) => (id === 'target' ? 'Target' : (state.reg.facilities[id] || { name: LABELS[id] || id }).name);

function setTarget(t) {
  state.target = t;
  state.gen += 1;
  state.strips.clear();
  state.space = null;
  state.archive = null;
  if (!state.dateFromUrl) state.date = currentNightDate(state.reg.sites.keck1);
  $('empty').hidden = true;
  $('plan').hidden = false;
  syncControls();
  updateUrl();
  renderTarget();
  loadArchive(false);
  if (state.detail) renderDetail();
  renderAll();
}

/** The compact header: name, coordinates, redshift and id, and the way to the target's own detail. */
function renderTarget() {
  const t = state.target;
  const box = $('target');
  box.replaceChildren();
  html('h1', {}, box, targetName());
  const facts = html('p', { class: 'facts' }, box);
  const fact = (k, v) => { const s = html('span', {}, facts, `${k} `); html('b', {}, s, v); };
  fact('RA', `${formatRa(t.ra)} (${t.ra.toFixed(5)}°)`);
  fact('Dec', `${formatDec(t.dec)} (${t.dec.toFixed(5)}°)`);
  if (t.z !== null && t.z !== undefined) fact(zLabel(t.zkind), String(t.z));
  if (t.id) fact('id', t.id);
  html('a', { class: 'more', href: '#detail=target' }, facts, 'Target details and lines');
}

/** The target's own detail: every fact about it, the source z, line coverage and the all-telescope charts. */
function renderTargetDetail(host) {
  const t = state.target;
  const sec = section(host, 'd-target', 'Target');
  const dl = html('dl', { class: 'kv', id: 'target-facts' }, sec);
  const row = (k, v) => { html('dt', {}, dl, k); return html('dd', {}, dl, v); };
  row('RA', `${formatRa(t.ra)} (${t.ra.toFixed(5)}°)`);
  row('Dec', `${formatDec(t.dec)} (${t.dec.toFixed(5)}°)`);
  row('Ecliptic latitude', F.deg(eclipticLatitude(t.ra, t.dec)));
  if (t.id) row('id', t.id);
  if (t.z !== null && t.z !== undefined) row(zLabel(t.zkind), String(t.z));
  // From the hive's sparkly tab the magnitudes are the arc's (the lensed source's light), not the deflector's.
  const arcMags = /^hive-sparkly$/i.test(t.src || '');
  if (t.mags && t.mags.length) {
    row(arcMags ? 'Arc mag (lensed source, not the deflector)' : 'mag', t.mags.map((m) => `${m.band} ${m.mag}`).join(' · '));
  }
  if (t.src) {
    const dd = row('Opened from', '');
    const hive = /^hive(-([a-z0-9]+))?$/i.exec(t.src); // "hive", or "hive-sparkly", "hive-umap", ... from the visualizer
    if (hive) html('a', { href: 'index.html' }, dd, hive[2] ? `the hive (${hive[2]})` : 'the hive');
    else dd.textContent = t.src;
  }
  if (t.zkind === 'lens') {
    html('p', { class: 'caveat' }, sec, 'This is the lens (deflector) redshift from the lens catalogue; the lensed source lies behind it at higher z.');
  }
  const zrow = html('div', { class: 'controls' }, sec);
  const lab = html('label', { class: 'field' }, zrow, 'Source z');
  const inp = html('input', { type: 'number', id: 'zsrc', min: '0', max: '30', step: 'any', value: t.zsrc ?? '', placeholder: t.zkind === 'lens' ? 'unknown' : (t.z ?? ''), 'aria-describedby': 'zsrc-msg' }, lab);
  html('span', { class: 'muted small' }, zrow, 'used for the redshifted lines below');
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

  const cov = section(host, 'p-coverage', 'Wavelength coverage and redshifted lines');
  html('div', { id: 'coverage-body' }, cov);
  renderCoverageSafe();

  const all = section(host, 'p-strip', 'All ground telescopes, next 18 months');
  stripBlock(all, facilityIds());
  const sp = section(host, 'p-space', 'JWST and HST windows, next 3 years');
  spaceBlock(sp, null);
}

// ---------------------------------------------------------------- computations

function facilityIds() {
  return [...CORE, ...(state.extras ? EXTRA : [])];
}

/** Rows of the main view, in order. */
function laneIds() {
  return ['jwst', 'hst', ...CORE, 'euclid', ...(state.extras ? EXTRA : [])];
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

/** '12 Mar', with the year when it is not the year of the planning date. */
function shortDate(d) {
  const s = F.niceDate(d);
  return d.slice(0, 4) === state.date.slice(0, 4) ? s.replace(/ \d{4}$/, '') : s;
}

/**
 * When the facility can observe the target: { obs, now, text, short } or null while the 18-month strip is computed.
 * text is the main view's fact; short goes into the headline's subline.
 */
function visInfo(id) {
  const today = state.date;
  if (id === 'euclid') return { obs: false, survey: true, text: 'Survey mission: not open to proposals' };
  const f = state.reg.facilities[id];
  if (f.kind === 'space') {
    const sp = spaceFor();
    if (id === 'jwst' && sp.jwst.cvz) return { obs: true, now: true, text: 'All year: continuous viewing zone', short: 'all year' };
    const w = id === 'jwst' ? sp.jwst.windows : sp.hst.windows;
    const next = w.find((x) => iso(x.end) >= today);
    if (!next) return { obs: false, text: 'No window in the next 3 years' };
    const a = iso(next.start);
    const b = iso(next.end);
    if (a <= today) return { obs: true, now: true, text: `In a window now, until ${F.niceDate(b)}`, short: 'now' };
    return { obs: true, text: `Next window ${F.dateRange(a, b)}`, short: `from ${shortDate(a)}` };
  }
  if (!state.strips.has(id)) return null;
  const strip = state.strips.get(id);
  const w = stripWindows(strip, 1)[0];
  if (!w) {
    const site = state.reg.sites[f.site];
    const ta = transitAlt(site, state.target.dec);
    if (f.pointing && f.pointing.dec_max_deg !== undefined && state.target.dec > f.pointing.dec_max_deg) return { obs: false, text: `North of its +${f.pointing.dec_max_deg}° pointing limit` };
    if (f.pointing && ta < f.pointing.min_alt_deg) return { obs: false, text: `Transits at ${F.deg(ta)}, below its ${F.deg(f.pointing.min_alt_deg, 0)} limit` };
    return { obs: false, text: 'No night with an hour of usable time in 18 months' };
  }
  const day = !!(f.night && f.night.count_daytime);
  const until = w.end === strip[strip.length - 1].date ? 'for 18 months or more' : `until ${F.niceDate(w.end)}`;
  if (w.start === today) {
    const h = F.hours(strip[0].usable_h);
    return { obs: true, now: true, text: `${day ? 'Today' : 'Tonight'} ${h}, ${until}`, short: `${day ? 'today' : 'tonight'}, ${h}` };
  }
  return { obs: true, text: `${F.dateRange(w.start, w.end)}, up to ${F.hours(w.peak_h)} a night`, short: `from ${shortDate(w.start)}` };
}

/** The archive's answer for a facility, or null while the search runs. Telescopes without an archive search say so. */
function archInfo(id) {
  if (!FACILITIES.includes(id)) return { state: 'unknown', text: 'no archive search here' };
  if (!state.archive) return null;
  return archiveSummary(state.archive, id);
}

/**
 * One status per facility: data exist (with the count and newest date), observable (no data found; the next
 * window), not observable, or unknown (observable, but the archive could not be searched or holds a partial copy).
 */
function laneStatus(id) {
  const v = visInfo(id);
  const a = archInfo(id);
  if (a && a.state === 'yes') return { status: 'data', word: 'Data exist', fact: a.text, v, a };
  if (!v || !a) return { status: 'pending', word: 'Checking', fact: v ? v.text : 'Computing windows…', v, a };
  if (v.survey) {
    return a.state === 'none' ? { status: 'off', word: 'No data', fact: v.text, v, a } : { status: 'unknown', word: 'Unknown', fact: cap(a.text), v, a };
  }
  if (!v.obs) return { status: 'off', word: 'Not observable', fact: v.text, v, a };
  if (a.state === 'none') return { status: 'open', word: 'Observable', fact: v.text, v, a };
  return { status: 'unknown', word: 'Unknown', fact: `${v.text} · ${a.text}`, v, a };
}

// ---------------------------------------------------------------- render all

function renderAll() {
  if (!state.target) return;
  const gen = state.gen;
  renderOverview();
  if (state.detail) renderDetail();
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

function renderCoverageSafe() { if ($('coverage-body')) safe(() => renderCoverage($('coverage-body'), state), $('coverage-body'), 'Line coverage'); }

async function computeStrips(gen) {
  for (const id of facilityIds()) {
    if (gen !== state.gen) return;
    if (!state.strips.has(id)) {
      await idle();
      if (gen !== state.gen) return;
      stripFor(id);
    }
    renderLane(id);
  }
  if (gen !== state.gen) return;
  renderHeadline();
  renderTonight();
  if ($('strip-chart')) renderStrip();
  if (state.detail && $('vis-facts')) renderVisFacts($('vis-facts'), state.detail);
  renderDetailStatus();
}

function loadArchive(retry) {
  const t = state.target;
  const key = archiveKey(t);
  state.archive = null;
  if (retry && $('data-body')) {
    $('data-body').replaceChildren(html('p', { class: 'muted', role: 'status' }, null, 'Searching ESASky and the precomputed matrix…'));
  }
  archiveModel(t, retry).then((m) => {
    if (!state.target || archiveKey(state.target) !== key) return;
    state.archive = m;
    for (const id of laneIds()) renderLane(id);
    renderHeadline();
    renderDetailStatus();
    if (state.detail && $('data-body')) renderDataSafe(state.detail);
  }).catch((e) => {
    if (!state.target || archiveKey(state.target) !== key) return;
    console.warn(e);
    if ($('data-body')) {
      $('data-body').replaceChildren();
      notice('error', `Archive search failed: ${e.message}`, $('data-body'));
    }
  });
}

// ---------------------------------------------------------------- main view

const STATUS_HELP = {
  open: 'Observable, and no data were found from it at this position',
  data: 'Data from this facility already exist at this position',
  off: 'Cannot observe the target in the planning horizon',
  unknown: 'Observable, but whether data exist could not be checked from here',
  pending: 'Still computing',
};

function renderOverview() {
  renderAxis();
  const list = $('fac-list');
  list.replaceChildren();
  for (const id of laneIds()) {
    if (!laneHidden(id)) createLane(id, null);
    renderLane(id);
  }
  renderHiddenLine();
  renderHeadline();
  renderTonight();
}

/** True for a lane the main view leaves out: the telescope cannot observe the target in the 18 months. */
function laneHidden(id) {
  return F.isHiddenLane(laneStatus(id));
}

/** Build one lane (list item) in the list, before the lane `before` (or last). */
function createLane(id, before) {
  const list = $('fac-list');
  const li = html('li', { 'data-fac': id });
  list.insertBefore(li, before || null);
  const a = html('a', { class: 'lane', href: `#detail=${id}`, 'data-fac': id }, li);
  const label = html('span', { class: 'lane-label' }, a);
  label.append(icon(facilityIcon(id, (state.reg.facilities[id] || {}).kind), 'lane-icon'));
  const lt = html('span', { class: 'lane-text' }, label);
  html('span', { class: 'lane-name' }, lt, detailName(id));
  const st = html('span', { class: 'lane-status' }, lt);
  html('span', { class: 'dot', 'aria-hidden': 'true' }, st);
  html('span', { class: 'lane-word' }, st);
  const body = html('span', { class: 'lane-body' }, a);
  html('span', { class: 'lane-fact' }, body);
  html('span', { class: 'lane-track', 'aria-hidden': 'true' }, body);
  html('span', { class: 'chev', 'aria-hidden': 'true' }, a, '›');
  return li;
}

/** Keep the list in step with the statuses: a lane is present exactly when its telescope is not "not observable". */
function syncLane(id) {
  const li = document.querySelector(`#fac-list li[data-fac="${id}"]`);
  const hide = laneHidden(id);
  if (hide && li) li.remove();
  if (!hide && !li) {
    const ids = laneIds();
    let before = null;
    for (const next of ids.slice(ids.indexOf(id) + 1)) {
      before = document.querySelector(`#fac-list li[data-fac="${next}"]`);
      if (before) break;
    }
    createLane(id, before);
  }
}

/** The quiet line under the lanes: the telescopes left out, each linking to its detail page. */
function renderHiddenLine() {
  const host = $('hidden-line');
  const ids = laneIds().filter(laneHidden);
  host.replaceChildren();
  host.hidden = !ids.length;
  const any = laneIds().some((id) => !laneHidden(id));
  $('lanes-block').hidden = !any;
  if (!ids.length) return;
  host.append('Not observable from: ');
  ids.forEach((id, k) => {
    if (k) host.append(', ');
    html('a', { href: `#detail=${id}`, 'data-fac': id }, host, detailName(id));
  });
}

/** Month labels over the lanes: the planning date, then each quarter. */
function renderAxis() {
  const host = $('axis');
  host.replaceChildren();
  const t0 = Date.parse(`${state.date}T00:00:00Z`);
  const s = new Date(t0);
  const span = NIGHTS * 86400e3;
  html('span', { class: 'tick now', style: 'left:0%' }, host, 'Now');
  for (let k = 1; ; k++) {
    const t = Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + k, 1);
    if (t - t0 >= span) break;
    const m = new Date(t).getUTCMonth();
    if (m % 3 !== 0) continue;
    const pct = ((t - t0) / span) * 100;
    if (pct < 6 || pct > 94) continue;
    html('span', { class: `tick${m === 0 ? ' year' : m === 6 ? '' : ' minor'}`, style: `left:${pct.toFixed(2)}%` }, host, F.monthLabel(new Date(t).getUTCFullYear(), m, m === 0));
  }
}

/** Where the next window starts, as a fraction of the 18-month timeline (0 when open now or unknown). */
function leaderAt(id) {
  const f = state.reg.facilities[id];
  if (!f) return 0;
  const t0 = Date.parse(`${state.date}T00:00:00Z`);
  let start = null;
  if (f.kind === 'space') {
    const sp = spaceFor();
    const w = (id === 'jwst' ? sp.jwst.windows : sp.hst.windows).find((x) => iso(x.end) >= state.date);
    if (w && !(id === 'jwst' && sp.jwst.cvz)) start = w.start.getTime();
  } else if (state.strips.has(id)) {
    const w = stripWindows(state.strips.get(id), 1)[0];
    if (w) start = Date.parse(`${w.start}T00:00:00Z`);
  }
  return start === null ? 0 : Math.max(0, Math.min(1, (start - t0) / (NIGHTS * 86400e3)));
}

/** A lane: name and status on the left; the key fact and the observable time over the next 18 months on the right. */
function renderLane(id) {
  syncLane(id);
  const li = document.querySelector(`#fac-list li[data-fac="${id}"]`);
  if (!li) return;
  const s = laneStatus(id);
  li.dataset.status = s.status;
  const a = li.querySelector('a');
  a.title = STATUS_HELP[s.status];
  li.querySelector('.lane-word').textContent = s.word;
  li.querySelector('.lane-fact').textContent = s.fact;
  const track = li.querySelector('.lane-track');
  track.replaceChildren();
  // The fact sits over the window it describes, with a thin leader line down to it (0 when it is about data).
  const fact = li.querySelector('.lane-fact');
  fact.style.setProperty('--at', `${(s.status === 'data' || s.status === 'off' ? 0 : leaderAt(id)) * 100}%`);
  fact.classList.toggle('lead', (s.status === 'open' || s.status === 'unknown') && id !== 'euclid');
  const N = NIGHTS;
  const H = 28;
  const root = svg('svg', { viewBox: `0 0 ${N} ${H}`, preserveAspectRatio: 'none', focusable: 'false' }, track);
  svg('line', { class: 'base', x1: 0, x2: N, y1: H - 0.5, y2: H - 0.5, 'vector-effect': 'non-scaling-stroke' }, root);
  if (id === 'euclid') return;
  const f = state.reg.facilities[id];
  const bar = (a0, b0) => { if (b0 > a0) svg('rect', { class: 'win', x: a0, y: 4, width: b0 - a0, height: H - 4.5, 'vector-effect': 'non-scaling-stroke' }, root); };
  if (f.kind === 'space') {
    const sp = spaceFor();
    const t0 = sp.start.getTime();
    const wins = id === 'jwst' ? (sp.jwst.cvz ? [{ start: sp.start, end: new Date(t0 + N * 86400e3) }] : sp.jwst.windows) : sp.hst.windows;
    for (const w of wins) bar(Math.max(0, Math.round((w.start.getTime() - t0) / 86400e3)), Math.min(N, Math.round((w.end.getTime() - t0) / 86400e3) + 1));
    return;
  }
  if (!state.strips.has(id)) return;
  // Ground: the windows of nights with at least an hour of usable time (the hours per night are in the detail).
  const strip = state.strips.get(id);
  const day = (d) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${strip[0].date}T00:00:00Z`)) / 86400e3);
  for (const w of stripWindows(strip, 1)) bar(day(w.start), Math.min(N, day(w.end) + 1));
}

const countWord = (n) => ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen'][n] || String(n);

/** The answer in words: which facilities without data can observe the target, and when. */
function renderHeadline() {
  renderHiddenLine();
  const ids = laneIds();
  const st = ids.map((id) => [id, laneStatus(id)]);
  const name = (id) => detailName(id);
  const by = (k) => st.filter(([, s]) => s.status === k);
  const open = by('open');
  const unknown = by('unknown').filter(([, s]) => s.v && s.v.obs);
  const data = by('data');
  const pending = by('pending');
  const head = $('headline');
  const sub = $('summary-line');
  const note = $('summary-note');
  sub.replaceChildren();
  note.textContent = '';
  for (const m of document.querySelectorAll('#fac-list .num-marker')) m.remove();
  if (pending.length && !open.length) {
    head.textContent = 'Checking windows and archives…';
    return;
  }
  // The next steps, numbered in the order their windows open; the same ochre numbers mark the lanes.
  const steps = [...open, ...unknown].sort((a, b) => leaderAt(a[0]) - leaderAt(b[0]));
  // At most three, so the list stays short; the lanes carry the rest.
  steps.slice(0, 3).forEach(([id, s], k) => {
    const li = html('li', {}, sub);
    html('span', { class: 'num', 'aria-hidden': 'true' }, li, String(k + 1));
    li.append(`${name(id)} ${s.v.short}`);
    const fact = document.querySelector(`#fac-list li[data-fac="${id}"] .lane-fact`);
    if (fact) fact.prepend(html('span', { class: 'num-marker', 'aria-hidden': 'true' }, null, String(k + 1)));
  });
  if (steps.length > 3) html('li', { class: 'more-steps' }, sub, `and ${countWord(steps.length - 3)} more below`);
  if (open.length) {
    head.textContent = open.length > 3
      ? `${cap(countWord(open.length))} telescopes can observe it, and none has data yet.`
      : `${listText(open.map(([id]) => name(id)))} can observe it, with no data yet.`;
    if (unknown.length) note.textContent = `Whether ${listText(unknown.map(([id]) => name(id)))} ${unknown.length > 1 ? 'have' : 'has'} data is unknown: open ${unknown.length > 1 ? 'each' : 'it'} to search the archive.`;
  } else if (unknown.length) {
    head.textContent = unknown.length > 3
      ? `${cap(countWord(unknown.length))} telescopes can observe it; whether they have data is unknown.`
      : `${listText(unknown.map(([id]) => name(id)))} can observe it; whether ${unknown.length > 1 ? 'they have' : 'it has'} data is unknown.`;
    note.textContent = 'Open each one to search its archive.';
  } else if (data.length) {
    head.textContent = 'Every telescope that can observe it already has data.';
    note.textContent = `Data exist from ${listText(data.map(([id]) => name(id)))}.`;
  } else {
    head.textContent = 'No telescope here can observe it soon.';
    note.textContent = 'Open a facility for its limits and windows.';
  }
  if (pending.length) note.textContent += ` Still checking ${listText(pending.map(([id]) => name(id)))}.`;
}

/** Tonight, one small altitude curve: the ground telescope with the most usable hours. */
function renderTonight() {
  const host = $('tonight');
  host.replaceChildren();
  const best = CORE.filter((id) => state.strips.has(id) && !(state.reg.facilities[id].night || {}).count_daytime)
    .map((id) => [id, state.strips.get(id)[0].usable_h]).sort((a, b) => b[1] - a[1])[0];
  if (!best) return;
  const [id, hrs] = best;
  const f = state.reg.facilities[id];
  const site = state.reg.sites[f.site];
  const lens = html('div', { class: 'lens' }, host);
  const head = html('p', { class: 'tonight-head' }, host);
  head.append(icon('tonight'));
  if (!(hrs > 0)) {
    lens.remove();
    head.textContent = `Tonight (${F.niceDate(state.date)}): no Keck or Gemini time within the limits.`;
    return;
  }
  const curve = nightCurve(state.target, site, state.date, 10);
  const usable = curveUsable(curve, f, { airmassLimit: state.am, sunAltDeg: state.sunAlt });
  const ev = curve.events;
  const tz = F.tzName(site.tz, curve.mid);
  const S = curve.samples;
  const t0 = (ev.sunset || S[0].t).getTime();
  const t1 = (ev.sunrise || S[S.length - 1].t).getTime();
  const pts = S.map((s, i) => ({ s, i })).filter(({ s }) => s.t.getTime() >= t0 && s.t.getTime() <= t1);
  const on = pts.filter(({ i }) => usable.flags[i]);
  const peak = pts.reduce((m, p) => (p.s.alt > m.s.alt ? p : m), pts[0]);
  head.append(' Tonight at ');
  html('a', { href: `#detail=${id}` }, head, f.name);
  head.append(`: ${F.hours(usable.hours)} within the limits${on.length ? `, ${F.hm(on[0].s.t, site.tz)}–${F.hm(on[on.length - 1].s.t, site.tz)} ${tz}` : ''}.`);
  // Drawn inside a soft circle, as a magnified detail of the night: 0 to 90 degrees, sunset to sunrise.
  const W = 240;
  const H = 240;
  const pad = 44;
  const x = (t) => pad + ((t - t0) / (t1 - t0)) * (W - 2 * pad);
  const y = (alt) => H - 64 - (Math.max(0, alt) / 90) * (H - 120);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'tonight-chart', role: 'img',
    'aria-label': `Altitude of the target tonight at ${f.name}, sunset to sunrise; peak ${F.deg(peak.s.alt, 0)} at ${F.hm(peak.s.t, site.tz)} ${tz}.` });
  svg('circle', { class: 'lens-bg', cx: W / 2, cy: H / 2, r: W / 2 - 1 }, root);
  svg('line', { class: 'base', x1: pad - 12, x2: W - pad + 12, y1: y(0), y2: y(0) }, root);
  const path = (list) => list.map(({ s }, k) => `${k ? 'L' : 'M'}${x(s.t.getTime()).toFixed(1)},${y(s.alt).toFixed(1)}`).join('');
  svg('path', { class: 'alt-all', d: path(pts) }, root);
  // Usable stretches drawn over it, one path per run.
  let run = [];
  const flush = () => { if (run.length > 1) svg('path', { class: 'alt-on', d: path(run) }, root); run = []; };
  for (const p of pts) { if (usable.flags[p.i]) run.push(p); else flush(); }
  flush();
  const px = x(peak.s.t.getTime());
  svg('circle', { class: 'peak', cx: px, cy: y(peak.s.alt), r: 3 }, root);
  svg('text', { x: Math.min(W - pad, Math.max(pad, px)), y: y(peak.s.alt) - 10, 'text-anchor': 'middle' }, root, `${F.deg(peak.s.alt, 0)} at ${F.hm(peak.s.t, site.tz)}`);
  svg('text', { x: pad - 12, y: y(0) + 18 }, root, `sunset ${F.hm(new Date(t0), site.tz)}`);
  svg('text', { x: W - pad + 12, y: y(0) + 18, 'text-anchor': 'end' }, root, `sunrise ${F.hm(new Date(t1), site.tz)}`);
  lens.append(root);
}

// ---------------------------------------------------------------- detail

const SECTION_ICON = {
  'd-visibility': 'visibility', 'd-data': 'data', 'd-instruments': 'instruments', 'd-ao': 'ao', 'd-proposals': 'proposals',
  'd-sources': 'sources', 'd-target': 'target', 'p-coverage': 'instruments', 'p-strip': 'overview', 'p-space': 'visibility',
};

function section(host, id, title) {
  const s = html('section', { class: 'dsec', id, 'aria-labelledby': `${id}-h` }, host);
  const h = html('h3', { id: `${id}-h`, class: 'section-label' }, s);
  if (SECTION_ICON[id]) h.append(icon(SECTION_ICON[id]));
  h.append(title);
  return s;
}

function renderDetail() {
  const host = $('detail');
  const id = state.detail;
  if (!id || !state.target) return;
  host.replaceChildren();
  const back = html('a', { class: 'back', href: location.pathname + location.search }, host, '← All telescopes');
  back.addEventListener('click', (ev) => { ev.preventDefault(); openList(); });
  // The facility's icon, enlarged in a soft circle beside its name, introduces the detail.
  const intro = html('div', { class: 'detail-head' }, host);
  const lensIcon = html('span', { class: 'lens small' }, intro);
  lensIcon.append(icon(id === 'target' ? 'target' : facilityIcon(id, (state.reg.facilities[id] || {}).kind), 'big'));
  const ht = html('div', {}, intro);
  html('h2', { id: 'detail-title', tabindex: '-1' }, ht, detailName(id));
  if (id !== 'target') html('p', { class: 'detail-status', id: 'detail-status' }, ht);
  if (id === 'target') {
    renderTargetDetail(host);
    return;
  }
  const f = state.reg.facilities[id];
  renderDetailStatus();
  const toc = html('nav', { class: 'toc', 'aria-label': 'On this page' }, host);
  const add = (sid, title, short) => {
    const a = html('a', { href: `#detail=${id}`, 'data-to': sid }, toc);
    a.append(icon(SECTION_ICON[sid]), short || title);
    return section(host, sid, title);
  };
  toc.addEventListener('click', (ev) => {
    const a = ev.target.closest('a[data-to]');
    if (!a) return;
    ev.preventDefault();
    $(a.dataset.to).scrollIntoView({ block: 'start' });
  });

  if (f) {
    const vis = add('d-visibility', 'Visibility');
    html('dl', { class: 'stats', id: 'vis-facts' }, vis);
    renderVisFacts($('vis-facts'), id);
    if (f.kind === 'space') spaceBlock(vis, id);
    else {
      nightBlock(vis, id);
      html('h4', {}, vis, 'Usable hours per night, next 18 months');
      stripBlock(vis, [id]);
    }
  }
  if (FACILITIES.includes(id)) {
    const data = add('d-data', 'Existing data', 'Data');
    html('div', { id: 'data-body' }, data);
    renderDataSafe(id);
  }
  if (f) {
    const ins = add('d-instruments', 'Instruments and modes', 'Instruments');
    renderFacilityInstruments(ins, id);
  }
  if (state.rows && aoFacilities(state.rows).includes(id)) {
    const ao = add('d-ao', 'Adaptive optics: guide stars', 'Adaptive optics');
    const body = html('div', { id: 'ao-body' }, ao);
    safe(() => renderGuideStars(body, state, id), body, 'Guide-star search');
  }
  if (f) {
    const pr = add('d-proposals', 'Proposals: periods, deadlines and access', 'Proposals');
    html('p', { class: 'caveat' }, pr, 'Deadlines and availability change: check the official page before proposing.');
    renderProposal(html('div', { id: 'proposals-body' }, pr), id);
  }
  const src = add('d-sources', 'Sources');
  renderSources(src, id);
}

/** The detail's status line: the same status and fact as the facility's lane on the main view. */
function renderDetailStatus() {
  const sub = $('detail-status');
  if (!sub || !state.detail || state.detail === 'target') return;
  const s = laneStatus(state.detail);
  sub.dataset.status = s.status;
  sub.replaceChildren();
  html('span', { class: 'dot', 'aria-hidden': 'true' }, sub);
  html('b', {}, sub, s.word);
  sub.append(` · ${s.fact}`);
}

function renderDataSafe(id) {
  const host = $('data-body');
  if (!host) return;
  if (!state.archive) {
    if (!host.childElementCount) html('p', { class: 'muted', role: 'status' }, host, 'Searching ESASky and the precomputed matrix…');
    return;
  }
  safe(() => renderArchiveDetail(host, state.archive, id, () => loadArchive(true)), host, 'Archive search');
}

/** The facility's key numbers: tonight, the next window, this and the next semester or cycle, and a note. */
function renderVisFacts(dl, id) {
  dl.replaceChildren();
  const f = state.reg.facilities[id];
  if (!f) return;
  const today = state.date;
  const item = (k, label) => {
    const d = html('div', { 'data-k': k }, dl);
    html('dt', {}, d, label);
    return html('dd', {}, d);
  };
  const night = F.niceDate(today);
  if (f.kind === 'space') {
    const sp = spaceFor();
    const w = id === 'jwst' ? sp.jwst.windows : sp.hst.windows;
    const day0 = w.find((x) => iso(x.start) <= today && iso(x.end) >= today);
    item('now', `On ${night}`).textContent = day0 ? 'in window' : 'not in window';
    const next = w.find((x) => iso(x.end) >= today);
    const c = item('window', 'Next window');
    if (id === 'jwst' && sp.jwst.cvz) c.textContent = 'all year (continuous viewing zone)';
    else if (next) {
      html('span', {}, c, F.dateRange(iso(next.start) < today ? today : iso(next.start), iso(next.end)));
      html('span', { class: 'sub' }, c, `${next.days} days${iso(next.start) <= today ? ', open now' : ''}`);
    } else c.textContent = 'none in 3 years';
    const cur = periodAt(f, today);
    const nxt = (f.periods || []).find((p) => p.start > today);
    if (cur) item('cur', 'This cycle').textContent = `${cur.label}: ${daysInPeriod(w, { start: today, end: cur.end })} d left`;
    if (nxt) {
      // A cycle without a published end is counted over 12 months and labelled so.
      const end = nxt.end || iso(new Date(Date.UTC(+nxt.start.slice(0, 4) + 1, +nxt.start.slice(5, 7) - 1, +nxt.start.slice(8, 10) - 1)));
      item('next', 'Next cycle').textContent = `${nxt.label}: ${daysInPeriod(w, { start: nxt.start, end })} d${nxt.end ? '' : ' (12 months assumed)'}`;
    }
    item('note', 'Note').textContent = id === 'hst'
      ? 'Sun angle ≥ 60.3° (62.5° conservative); reduced gyro mode limits the rest: confirm with APT'
      : `Ecliptic latitude ${F.deg(sp.jwst.ecl_lat)}${sp.jwst.cvz ? ', in the CVZ' : ''}`;
    return;
  }
  const site = state.reg.sites[f.site];
  const notes = [];
  const ta = transitAlt(site, state.target.dec);
  if (f.pointing && f.pointing.dec_max_deg !== undefined && state.target.dec > f.pointing.dec_max_deg) notes.push(`north of the +${f.pointing.dec_max_deg}° limit`);
  else if (ta < (f.pointing ? f.pointing.min_alt_deg : 0)) notes.push(`transits at ${F.deg(ta)}, below the ${F.deg(f.pointing.min_alt_deg, 0)} limit`);
  else notes.push(`transits at ${F.deg(ta)} (airmass ${F.am(1 / Math.sin(ta * Math.PI / 180))})`);
  if (f.status) notes.push(f.status);
  const tonight = item('now', `Night of ${night}`);
  const w0 = item('window', 'Next usable window');
  const cur0 = item('cur', 'This semester or cycle');
  const nxt0 = item('next', 'Next semester or cycle');
  item('note', 'Note').textContent = cap(notes.join('; '));
  if (!state.strips.has(id)) { tonight.textContent = '…'; return; }
  const strip = state.strips.get(id);
  const n0 = strip[0];
  tonight.textContent = f.night && f.night.count_daytime ? `${F.hours(n0.usable_h)} (${F.hours(n0.night_h)} night)` : F.hours(n0.usable_h);
  const w = stripWindows(strip, 1)[0];
  if (w) {
    html('span', {}, w0, F.dateRange(w.start, w.end) + (w.end === strip[strip.length - 1].date ? ' (or later)' : ''));
    html('span', { class: 'sub' }, w0, `${w.nights} nights ≥ 1 h, up to ${F.hours(w.peak_h)}${w.start === today ? ', open now' : ''}`);
  } else w0.textContent = 'none in 18 months';
  const tot = periodTotals(strip, f.periods);
  const cur = tot.find((p) => p.start <= today && (!p.end || p.end >= today));
  const nxt = tot.find((p) => p.start > today);
  cur0.textContent = cur ? `${cur.label} (rest): ${F.hoursInt(cur.usable_h)}` : '–';
  nxt0.textContent = nxt ? `${nxt.label}: ${F.hoursInt(nxt.usable_h)}${nxt.complete ? '' : '*'}` : '–';
  if (nxt && !nxt.complete) html('span', { class: 'sub' }, nxt0, '* runs past the 18-month horizon');
}

// ---------------------------------------------------------------- nightly chart (ground details)

function nightBlock(host, id) {
  state.nightFac = id;
  html('h4', {}, host, `Altitude through the night of ${F.niceDate(state.date)}`);
  html('div', { id: 'night-info' }, host);
  html('div', { id: 'night-legend' }, host);
  html('div', { class: 'chart', id: 'night-chart' }, host);
  html('div', { id: 'night-notes', class: 'notes' }, host);
  html('div', { id: 'night-table' }, host);
  renderNight();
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
  items.push({ label: 'Sky: day, twilights, night (lighter to darker)', kind: 'swatch', color: '#d0c7b5', border: 'rgba(0,0,0,0.12)' });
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
  if (!n || !$('night-chart')) return;
  drawNight($('night-chart'), {
    curve: n.curve, usable: n.usable, tz: n.site.tz, tzLabel: n.tzl, amLimit: state.am, clockNight: n.clock,
    label: `Altitude of the target through the night of ${state.date} at ${n.f.name}, with the Moon and the pointing limits.`,
  });
}

// ---------------------------------------------------------------- 18-month strip

function stripBlock(host, ids) {
  state.stripIds = ids;
  state.stripRows = null;
  html('div', { id: 'strip-legend' }, host);
  html('div', { class: 'chart', id: 'strip-chart' }, host, '');
  html('p', { class: 'muted small', id: 'strip-status' }, host, 'Computing…');
  html('p', { class: 'caveat' }, host, 'Each night runs from local noon to local noon. Optical and infrared: hours with the Sun below the darkness limit and the target within the pointing and airmass limits. ALMA counts day and night (its night is 19:00–07:00 Chilean time); the February shutdown has no observing, and the configuration schedule is subject to change. Semester totals marked * are partial.');
  html('div', { id: 'strip-table' }, host);
  if (ids.every((id) => state.strips.has(id))) renderStrip();
}

function renderStrip() {
  const reg = state.reg;
  const ids = (state.stripIds || []).filter((id) => state.strips.has(id) && (CORE.includes(id) || state.extras || state.detail === id));
  if (!ids.length || !$('strip-chart')) return;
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
  $('strip-status').textContent = '';
  const leg = $('strip-legend');
  leg.replaceChildren();
  const items = [
    { label: 'Usable hours per night', kind: 'line', color: COLORS.accent },
    { label: 'Hours of darkness (the most possible)', kind: 'line', color: COLORS.ink2 },
  ];
  if (rows.some((r) => r.nightLine)) {
    items.push({ label: 'ALMA and sub-mm: usable at night', kind: 'line', color: COLORS.series2 });
    items.push({ label: 'Shutdown', kind: 'swatch', color: 'var(--off-window)' });
  }
  if (rows.some((r) => r.configs)) items.push({ label: 'ALMA configuration: darker sage is more compact', kind: 'swatch', color: '#5a9670' });
  legend(leg, items);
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
  if (!state.stripRows || !$('strip-chart')) return;
  drawStrip($('strip-chart'), {
    start: state.date, rows: state.stripRows,
    label: `Usable hours per night for ${NIGHTS} nights from ${state.date} at ${listText(state.stripRows.map((r) => r.name))}, with semesters${state.stripRows.some((r) => r.configs) ? ', the ALMA shutdown and configurations' : ''}.`,
  });
}

// ---------------------------------------------------------------- space windows (JWST and HST details)

function spaceBlock(host, only) {
  state.spaceOnly = only;
  html('h4', {}, host, 'JWST and HST windows, next 3 years');
  html('div', { id: 'space-legend' }, host);
  html('div', { class: 'chart', id: 'space-chart' }, host);
  html('div', { id: 'space-notes', class: 'notes' }, host);
  html('div', { id: 'space-table' }, host);
  renderSpace();
}

function renderSpace() {
  const sp = spaceFor();
  const F_ = state.reg.facilities;
  const only = state.spaceOnly;
  const leg = $('space-legend');
  leg.replaceChildren();
  legend(leg, [
    { label: 'Schedulable window', kind: 'swatch', color: COLORS.accent },
    { label: `HST marginal: Sun angle ${F_.hst.visibility.sun_min_deg}–${F_.hst.visibility.sun_min_conservative_deg}°`, kind: 'swatch', color: COLORS.marginal },
    { label: 'Sun angle of the target', kind: 'line', color: COLORS.accent },
    { label: 'JWST field of regard', kind: 'swatch', color: 'rgba(52,56,60,0.08)' },
  ]);
  drawSpaceNow();
  const notes = $('space-notes');
  notes.replaceChildren();
  const vj = F_.jwst.visibility;
  const vh = F_.hst.visibility;
  if (only !== 'hst') {
    const pj = html('p', { class: 'caveat' }, notes, `JWST: ${vj.elong_note} Windows here ignore position-angle constraints, which narrow the usable dates for a given aperture orientation: check with `);
    link(pj, F_.jwst.links.gtvt, 'jwst_gtvt');
    pj.append(' or APT. ');
    link(pj, vj.rules[0].source_url, 'Field of regard (JDox)');
  }
  if (only !== 'jwst') {
    const ph = html('p', { class: 'caveat' }, notes, `HST: in reduced gyro mode since ${F_.hst.gyro_mode.since}. The Sun limit is ${vh.sun_min_deg}° on the `);
    link(ph, vh.sun_min_source.source_url, 'RGM tips page');
    ph.append(`; the Cycle 34 Primer and the RGM Primer say ${vh.sun_min_conservative_deg}°, so the darker bars are marginal. Only about 40–50% of the sky is accessible on a given day, set by the star trackers' view and the 56-day orbit precession, so these windows are necessary but not sufficient. `);
    link(ph, vh.how_to_check.source_url, 'Confirm with the APT Visit Planner');
    ph.append('.');
  }
  const tv = $('space-table');
  tv.replaceChildren();
  const d = tableView(tv, 'Table view: windows');
  const rows = [
    ...(only === 'hst' ? [] : sp.jwst.windows.map((w) => ({ fac: 'JWST', kind: `field of regard (${vj.elong_min_deg}–${vj.elong_max_deg}°)`, ...w }))),
    ...(only === 'jwst' ? [] : sp.hst.windows.map((w) => ({ fac: 'HST', kind: `Sun angle ≥ ${vh.sun_min_deg}°`, ...w }))),
    ...(only === 'jwst' ? [] : sp.hst.windows_conservative.map((w) => ({ fac: 'HST', kind: `Sun angle ≥ ${vh.sun_min_conservative_deg}° (conservative)`, ...w }))),
  ];
  table(d, [
    { label: 'Telescope', key: 'fac' }, { label: 'Constraint', key: 'kind' },
    { label: 'Start', cell: (r, td) => { td.textContent = iso(r.start); } },
    { label: 'End', cell: (r, td) => { td.textContent = iso(r.end); } },
    { label: 'Days', num: true, key: 'days' },
  ], rows, `Windows from ${state.date} for ${SPACE_DAYS} days (daily resolution, 00:00 UT)`);
}

function drawSpaceNow() {
  if (!$('space-chart')) return;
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

function whenText(d) {
  if (d.date) return `${F.niceDate(d.date)}${d.time ? `, ${d.time}` : ''}`;
  return d.when || 'date not announced';
}

function renderProposal(host, id) {
  const today = iso(new Date());
  const f = state.reg.facilities[id];
  const dl = html('dl', { class: 'kv' }, host);
  const cur = periodAt(f, state.date);
  const nxt = (f.periods || []).find((p) => p.start > state.date);
  if (cur || nxt) {
    html('dt', {}, dl, 'Periods');
    html('dd', {}, dl, [cur && `${cur.label} now (to ${cur.end || 'open'})`, nxt && `${nxt.label} from ${nxt.start}`].filter(Boolean).join('; '));
  }
  if (f.status) { html('dt', {}, dl, 'Status'); html('dd', {}, dl, f.status); }
  const next = nextDeadline(f, today);
  html('dt', {}, dl, 'Next deadline');
  const nd = html('dd', { id: 'next-deadline' }, dl);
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
    const ul = html('ul', {}, html('dd', {}, dl));
    for (const d of others.slice(0, 4)) {
      const li = html('li', {}, ul);
      html('span', {}, li, `${d.label}: ${whenText(d)} `);
      statusTag(li, d.status);
      li.append(' ');
      link(li, d.source_url, 'source', `Read ${d.verified_on}`);
    }
  }
  if (f.access && f.access.length) {
    html('dt', {}, dl, 'How to get time');
    const ul2 = html('ul', {}, html('dd', {}, dl));
    for (const a of f.access) {
      const li = html('li', {}, ul2);
      link(li, a.url || a.source_url, a.route);
      if (a.who) html('div', { class: 'small muted' }, li, a.who);
    }
  }
  const links = html('dd', { class: 'links' });
  const seen = new Set();
  for (const [k, label] of LINK_KEYS) {
    const u = f.links && f.links[k];
    if (!u || seen.has(u)) continue;
    seen.add(u);
    link(links, u, label);
  }
  if (links.childElementCount) { html('dt', {}, dl, 'Links'); dl.append(links); }
}

function renderSources(host, id) {
  const f = state.reg.facilities[id];
  const ul = html('ul', { class: 'sources' }, host);
  if (f) {
    const li = html('li', {}, ul, `${f.name}: values read from official pages on ${f.verified_on}. `);
    if (f.source_url) link(li, f.source_url, 'Official page');
    if (f.site) {
      const site = state.reg.sites[f.site];
      html('li', {}, ul, `Site: ${site.name}, latitude ${F.deg(site.lat_deg, 3)}, longitude ${F.deg(site.lon_deg, 3)}, time zone ${site.tz}.`);
    }
  }
  if (FACILITIES.includes(id)) html('li', {}, ul, 'Existing data: as stated under Existing data above (archive, and the date of its answer).');
  if (id === 'euclid') html('li', {}, ul, 'Euclid is a survey mission without a proposal call, so this page computes no windows for it.');
  html('li', {}, ul, 'Ephemerides: Astronomy Engine 2.1.19 (MIT), checked against astropy, astroplan and jwst_gtvt.');
}

// ---------------------------------------------------------------- instruments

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

/** The instrument table, shared by the Instruments view and each facility's detail. */
function instrumentTable(host, rows, caption, withFacility = true) {
  return table(host, [
    ...(withFacility ? [{ label: 'Facility', cell: (r, td) => { td.textContent = r.facilityName; } }] : []),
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
      if (r.verified === false) { td.append(' '); html('span', { class: 'word warn' }, td, 'unverified'); }
    } },
    { label: 'Links', cell: (r, td) => {
      const box = html('div', { class: 'links small' }, td);
      if (r.manual_url) link(box, r.manual_url, 'manual');
      if (r.etc_url) link(box, r.etc_url, 'ETC');
      if (r.source_url && r.source_url !== r.manual_url) link(box, r.source_url, 'source', `Read ${r.verified_on}`);
      if (r.offered && r.offered.source_url) link(box, r.offered.source_url, 'availability');
    } },
  ], rows, caption);
}

function renderFacilityInstruments(host, id) {
  const f = state.reg.facilities[id];
  const rows = state.rows.filter((r) => r.facility === id);
  if (rows.length) {
    const t = instrumentTable(host, rows, `${rows.length} modes at ${f.name} (check availability on the official page before proposing)`, false);
    t.id = 'fac-instruments';
  } else {
    const p = html('p', {}, host, `${f.instruments_summary || 'No instrument list in the registry.'} `);
    const u = (f.links && (f.links.instruments || f.links.home)) || f.source_url;
    if (u) link(p, u, 'official page');
  }
}

function renderInstruments() {
  const rows = filterRows(state.rows, {
    wl_um: wavelengthUm(), mode: $('ins-mode').value || null, facility: $('ins-fac').value || null,
    offeredOnly: $('ins-offered').checked, text: $('ins-text').value,
  });
  $('ins-count').textContent = `${rows.length} of ${state.rows.length} modes`;
  const host = $('ins-table');
  host.replaceChildren();
  instrumentTable(host, rows, 'Instrument modes (check availability on the official page before proposing)');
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
  if (!state.detail) renderTonight();
  drawNightNow();
  drawStripNow();
  drawSpaceNow();
  if ($('coverage-body')) renderCoverageSafe();
}

// ---------------------------------------------------------------- init

async function init() {
  $('tab-plan').prepend(icon('overview'));
  $('tab-instruments').prepend(icon('instruments'));
  $('settings-summary').before(icon('settings'));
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
  state.detail = undefined; // the first route does not move the focus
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
