// Existing observations panel: the precomputed matrix (hive targets: MAST, KOA, GOA, ALMA), live ESASky searches
// (the only archive service a web page may read) and links that run each archive's own search.
import { html } from './charts.js';
import * as F from './fmt.js';
import {
  FACILITIES, LABELS, ESASKY_COVERAGE, MAX_ROWS, esaskyQueries, esaskyUrl, collectEsasky, findPrecomputed, unpackEntry,
  verdicts, archiveLinks, archiveDates, answeredArchives, fetchWithin, errorText, countUnit,
} from './archive-data.js';

const MATRIX_URL = new URL('../data/followup.json', import.meta.url);
const TIMEOUT_MS = 30000;
const SHOW_ROWS = 40;
const FOOTPRINT = new Set(['jwst', 'hst', 'alma', 'euclid']);

let matrixPromise = null;
const liveCache = new Map();

// ---------------------------------------------------------------- fetching

const errText = (e) => errorText(e, TIMEOUT_MS);

function loadMatrix() {
  if (!matrixPromise) {
    matrixPromise = fetchWithin(MATRIX_URL, 30000)
      .then((m) => (m && m.targets && m.facilities ? m : { error: 'not a follow-up matrix' }))
      .catch((e) => ({ error: errText(e) }));
  }
  return matrixPromise;
}

async function runEsasky(t) {
  const today = new Date().toISOString().slice(0, 10);
  const qs = esaskyQueries(t.ra, t.dec);
  const settled = await Promise.allSettled(qs.map((q) => fetchWithin(esaskyUrl(q.adql), TIMEOUT_MS)));
  return { byFac: collectEsasky(qs, settled, t, today, archiveLinks(t), TIMEOUT_MS), at: new Date() };
}

function searchEsasky(t, retry = false) {
  const key = `${t.ra.toFixed(6)},${t.dec.toFixed(6)}`;
  if (retry || !liveCache.has(key)) liveCache.set(key, runEsasky(t));
  return liveCache.get(key);
}

// ---------------------------------------------------------------- small DOM pieces

function link(parent, href, text, title) {
  return html('a', { href, target: '_blank', rel: 'noopener', title }, parent, text);
}

function stateTag(parent, state) {
  const [cls, text, ico] = {
    yes: ['accent', 'data exist', null],
    none: ['', 'none found', null],
    partial: ['warn', 'none in a partial copy', '!'],
    unknown: ['warn', 'not searched', '?'],
    error: ['bad', 'search failed', '!'],
  }[state] || ['warn', state, '?'];
  const s = html('span', { class: `tag ${cls}`.trim() }, parent);
  if (ico) html('span', { class: `ico ${cls === 'bad' ? 'bad' : 'warn'}`, 'aria-hidden': 'true' }, s, ico);
  s.append(text);
  return s;
}

const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
const listText = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
// Archive names in running text, and a sentence that starts with one.
const prose = (names) => listText(names.map((n) => (n === 'ALMA archive' ? 'the ALMA archive' : n)));
const sentence = (t) => t.charAt(0).toUpperCase() + t.slice(1);

function lineText(l, facility) {
  const unit = countUnit(l, facility);
  if (l.state === 'yes' && l.note && l.n === undefined) return l.note;
  if (l.state === 'yes') {
    const parts = [plural(l.n, unit)];
    if (l.n_public !== undefined && l.n_public < l.n) parts.push(`${(l.n - l.n_public).toLocaleString('en-US')} not yet public`);
    if (l.planned) parts.push('includes planned observations');
    return parts.join(', ') + (l.note ? ` (${l.note})` : '');
  }
  if (l.state === 'none') return 'none';
  if (l.state === 'partial') return 'none in this copy';
  return l.note || l.state;
}

function fmtTime(s) {
  if (!s) return '–';
  if (s >= 3600) return `${(s / 3600).toFixed(1)} h`;
  if (s >= 60) return `${Math.round(s / 60)} min`;
  return `${Math.round(s)} s`;
}

function accessText(g) {
  if (g.planned) return 'planned';
  if (g.n_public === g.n) return 'public';
  const until = g.release ? ` until ${F.niceDate(g.release)}` : '';
  if (!g.n_public) return `proprietary${until}`;
  return `${g.n_public} of ${g.n} public; the rest${until}`;
}

function positionText(g, sourceId) {
  const known = g.sep_arcsec !== null && g.sep_arcsec !== undefined && !(g.facility === 'euclid' && !g.sep_arcsec);
  const sep = known ? `${g.sep_arcsec}″ from the pointing centre` : '';
  // ESASky's NIRSpec MSA footprint is the whole MSA field; MAST's footprints are the shutters themselves.
  if (sourceId === 'live' && g.contained === true && /MultiObject|MSA/i.test(g.mode || '')) return ['inside the MSA field (a shutter on the target is not known)', sep];
  if (g.contained === true) return [FOOTPRINT.has(g.facility) ? 'inside the footprint' : 'in the field', sep];
  if (g.contained === false) return ['near: inside the outer field radius only', sep];
  return [FOOTPRINT.has(g.facility) ? 'footprint not parsed' : 'unknown', sep];
}

// ---------------------------------------------------------------- rendering

export function renderArchives(host, state) {
  const t = state.target;
  const key = `${t.ra.toFixed(6)},${t.dec.toFixed(6)},${t.id || ''}`;
  if (host.dataset.key === key) return; // nothing here depends on the date or the limits
  host.dataset.key = key;
  load(host, t, key, false);
}

function load(host, t, key, retry) {
  host.replaceChildren();
  host.setAttribute('aria-busy', 'true');
  html('p', { class: 'muted', role: 'status' }, host, 'Searching ESASky and the precomputed matrix…');
  Promise.all([loadMatrix(), searchEsasky(t, retry)]).then(([matrix, live]) => {
    if (host.dataset.key !== key) return;
    host.replaceChildren();
    host.removeAttribute('aria-busy');
    draw(host, t, key, matrix, live);
  }).catch((e) => {
    if (host.dataset.key !== key) return;
    host.replaceChildren();
    host.removeAttribute('aria-busy');
    html('p', { class: 'notice error', role: 'alert' }, host, `Archive search failed: ${errText(e)}`);
  });
}

function draw(host, t, key, matrix, live) {
  const entry = matrix && !matrix.error ? findPrecomputed(matrix, t) : null;
  let pre = null;
  if (entry) {
    pre = unpackEntry(matrix, entry);
    pre.meta = (matrix.sets && matrix.sets[entry.set]) || {};
  }
  const v = verdicts(pre, live.byFac);
  const links = archiveLinks(t);

  // What was searched.
  const intro = html('p', { class: 'caveat' }, host);
  if (pre) {
    const matched = entry.sep > 0.05 ? ` (matched within ${entry.sep.toFixed(1)}″)` : '';
    const { answered, failed } = answeredArchives(pre);
    const named = answered.map((n) => (n === 'MAST' ? 'MAST (HST and JWST, including planned JWST observations)' : n));
    const d = archiveDates(pre.meta);
    const asOf = !d.oldest ? [] : [`archive data as of ${d.oldest === d.newest ? F.niceDate(d.oldest) : F.dateRange(d.oldest, d.newest)}`];
    if (d.built && d.built !== d.newest) asOf.push(`matrix built ${F.niceDate(d.built)}`);
    let text = `This target is in the precomputed matrix: ${entry.set} set, id ${entry.id}${matched}. `;
    if (named.length) text += `${sentence(prose(named))} answered for it${asOf.length ? ` (${asOf.join('; ')})` : ''}. `;
    if (failed.length) text += `${sentence(prose(failed))} could not be searched for it. `;
    intro.textContent = `${text}ESASky was searched just now (${F.hm(live.at)} UTC).`;
  } else {
    const why = matrix && matrix.error ? `No precomputed matrix is available here (${matrix.error}). `
      : 'This position is not in the precomputed matrix (the hive’s sparkly and UMAP targets). ';
    intro.textContent = `${why}A web page can only search ESASky (searched just now, ${F.hm(live.at)} UTC): MAST, KOA, GOA and the ALMA archive do not allow it, `
      + 'so open their searches with the links below. Keck and Gemini stay unknown here.';
  }
  const allFailed = Object.values(live.byFac).every((f) => !f.ok);
  if (allFailed) {
    const n = html('div', { class: 'notice warn', role: 'status' }, host);
    html('span', { class: 'ico warn', 'aria-hidden': 'true' }, n, '!');
    n.append(`ESASky could not be searched: ${Object.values(live.byFac)[0].errors[0] || 'unavailable'}. The archive links below still work. `);
    const b = html('button', { type: 'button', class: 'ghost' }, n, 'Try again');
    b.addEventListener('click', () => load(host, t, key, true));
  }

  // Per facility: is there data already?
  const wrap = html('div', { class: 'table-scroll' }, host);
  const tbl = html('table', { class: 'data summary', id: 'data-verdicts' }, wrap);
  html('caption', {}, tbl, 'Existing data per facility at this position');
  const hr = html('tr', {}, html('thead', {}, tbl));
  for (const h of ['Facility', 'Existing data', 'Found by', 'Search the archive']) html('th', { scope: 'col' }, hr, h);
  const tb = html('tbody', {}, tbl);
  for (const f of FACILITIES) {
    const tr = html('tr', { 'data-facility': f }, tb);
    const c0 = html('td', {}, tr, LABELS[f]);
    if (pre && pre.fac[f] && pre.fac[f].needs_followup) {
      const s = html('span', { class: 'sub', title: 'Observable and without data from this facility (see “How the follow-up flag is set” below)' }, c0);
      html('span', { class: 'tag accent' }, s, 'follow-up candidate');
    }
    stateTag(html('td', {}, tr), v[f].state);
    const c2 = html('td', {}, tr);
    if (!v[f].lines.length) html('span', { class: 'muted' }, c2, 'no browser access: use the link');
    for (const l of v[f].lines) {
      const d = html('div', {}, c2);
      html('span', { class: 'muted' }, d, `${l.source}: `);
      d.append(lineText(l, f));
    }
    const c3 = html('td', {}, tr);
    const ls = html('span', { class: 'links' }, c3);
    for (const x of links[f]) link(ls, x.url, x.label, x.title);
  }

  // The observations themselves.
  const sources = [];
  if (pre) {
    const { failed } = answeredArchives(pre);
    const warnings = failed.length ? [`${sentence(prose(failed))} could not be searched for this target, so ${failed.length === 1 ? 'its' : 'their'} observations are missing from this list.`] : [];
    sources.push({ id: 'pre', label: 'Official archives (precomputed)', from: 'the official archives (precomputed)', groups: pre.rows, warnings });
  }
  const liveGroups = FACILITIES.flatMap((f) => (live.byFac[f] ? live.byFac[f].groups : []));
  if (!allFailed) sources.push({ id: 'live', label: 'ESASky (live)', from: 'ESASky (live)', groups: liveGroups, warnings: liveWarnings(live.byFac) });
  if (sources.length) {
    const box = html('div', { class: 'data-detail' }, host);
    const head = html('div', { class: 'controls' }, box);
    let seg = null;
    if (sources.length > 1) {
      seg = html('div', { class: 'seg', role: 'group', 'aria-label': 'Source of the observation list' }, head);
      for (const s of sources) html('button', { type: 'button', 'data-src': s.id, 'aria-pressed': String(s === sources[0]) }, seg, s.label);
    }
    const body = html('div', {}, box);
    const show = (s) => drawGroups(body, s);
    show(sources[0]);
    if (seg) {
      seg.addEventListener('click', (ev) => {
        const b = ev.target.closest('button[data-src]');
        if (!b) return;
        for (const x of seg.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
        show(sources.find((s) => s.id === b.dataset.src));
      });
    }
  }

  // Caveats, on the panel itself.
  const notes = html('div', {}, host);
  const note = (text) => html('p', { class: 'caveat' }, notes, text);
  note('JWST, HST, ALMA and Euclid: the position lies inside the observation’s footprint. Keck and Gemini: a frame counts when the position lies inside the instrument’s field at any position angle; frames that only reach it at some angles are listed as “near” and not counted. Whether a slit, mask or fibre was on the target is not recorded in the archives.');
  if (pre) note('For a target in the precomputed matrix, the verdict is the official archive’s answer; ESASky’s live answer is listed beside it but does not change the verdict. MAST’s HST and JWST counts are observations as MAST lists them, often combined products of several exposures, not single exposures.');
  for (const f of ['jwst', 'hst', 'alma', 'euclid']) if (live.byFac[f]) note(ESASKY_COVERAGE[f].text);
  note('The Gemini archive may ask you to log in: it refused anonymous access from the network this page was tested on (11 Dec 2026). KOA searches can take a minute or two.');
  if (matrix && matrix.flag_logic) {
    const d = html('details', { class: 'access' }, notes);
    html('summary', {}, d, 'How the follow-up flag is set');
    html('p', { class: 'caveat', style: 'white-space: pre-line' }, d, matrix.flag_logic.replace(/``/g, ''));
  }
}

/** What the live list is missing: tables that failed, and tables cut at the row limit. */
function liveWarnings(byFac) {
  const out = [];
  const fs = FACILITIES.filter((f) => byFac[f]);
  const failed = fs.filter((f) => byFac[f].failed);
  if (failed.length) {
    const what = failed.map((f) => `${LABELS[f]} ${byFac[f].failed} of ${byFac[f].ok + byFac[f].failed}`);
    out.push(`Some ESASky tables could not be searched (${listText(what)}), so observations can be missing from this list.`);
  }
  const capped = fs.filter((f) => byFac[f].capped);
  if (capped.length) {
    out.push(`Some ESASky tables returned the ${MAX_ROWS.toLocaleString('en-US')}-row limit (${listText(capped.map((f) => LABELS[f]))}), so this list is incomplete.`);
  }
  return out;
}

function drawGroups(host, source) {
  host.replaceChildren();
  const groups = source.groups;
  const warnings = source.warnings || [];
  for (const w of warnings) {
    const n = html('div', { class: 'notice warn', role: 'status', 'data-warning': source.id }, host);
    html('span', { class: 'ico warn', 'aria-hidden': 'true' }, n, '!');
    n.append(w);
  }
  if (!groups.length) {
    html('p', { class: 'muted' }, host, `No observations at this position in ${source.from}${warnings.length ? ' among the searches that answered' : ''}.`);
    return;
  }
  const wrap = html('div', { class: 'table-scroll' }, host);
  const tbl = html('table', { class: 'data', id: 'data-groups' }, wrap);
  html('caption', {}, tbl, `${plural(groups.length, 'group')} of observations at this position in ${source.from}, by facility, instrument, mode, filter and programme`);
  const hr = html('tr', {}, html('thead', {}, tbl));
  const cols = [['Facility'], ['Instrument · mode'], ['Filter / band'], ['N', true], ['Time', true], ['Dates'], ['Programme · PI'], ['Access'], ['Position']];
  for (const [h, num] of cols) html('th', { scope: 'col', class: num ? 'num' : '' }, hr, h);
  const tb = html('tbody', {}, tbl);
  const addRows = (list) => {
    for (const g of list) {
      const tr = html('tr', { 'data-facility': g.facility }, tb);
      html('td', {}, tr, LABELS[g.facility] || g.facility);
      const ci = html('td', {}, tr, g.instrument || '–');
      if (g.mode) html('span', { class: 'sub' }, ci, g.mode);
      html('td', {}, tr, g.filter || '–');
      html('td', { class: 'num' }, tr, g.n.toLocaleString('en-US'));
      html('td', { class: 'num' }, tr, fmtTime(g.exptime_s));
      html('td', {}, tr, g.date ? F.dateRange(g.date, g.date_last || g.date) : (g.planned ? 'not yet observed' : '–'));
      const cp = html('td', {}, tr);
      if (g.program && g.url) link(cp, g.url, g.program);
      else cp.append(g.program || '–');
      if (g.pi) html('span', { class: 'sub' }, cp, g.pi);
      html('td', {}, tr, accessText(g));
      const [pos, sep] = positionText(g, source.id);
      const cpos = html('td', {}, tr, pos);
      if (sep) html('span', { class: 'sub' }, cpos, sep);
    }
  };
  addRows(groups.slice(0, SHOW_ROWS));
  if (groups.length > SHOW_ROWS) {
    const b = html('button', { type: 'button', class: 'ghost' }, host, `Show all ${groups.length} groups`);
    b.addEventListener('click', () => { addRows(groups.slice(SHOW_ROWS)); b.remove(); });
  }
}
