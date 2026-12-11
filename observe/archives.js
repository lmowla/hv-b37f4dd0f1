// Existing observations: the precomputed matrix (hive targets: MAST, KOA, GOA, ALMA), live ESASky searches (the only
// archive service a web page may read) and links that run each archive's own search. archiveModel() loads both once
// per target; archiveSummary() gives the main view its one fact per facility; renderArchiveDetail() draws a
// facility's verdict, its observation list and the caveats on its detail page.
import { html } from './charts.js';
import * as F from './fmt.js';
import {
  FACILITIES, LABELS, ARCHIVE_OF, ARCHIVE_NAMES, ESASKY_COVERAGE, MAX_ROWS, esaskyQueries, esaskyUrl, collectEsasky,
  findPrecomputed, unpackEntry, verdicts, archiveLinks, archiveDates, answeredArchives, fetchWithin, errorText, countUnit,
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

export const archiveKey = (t) => `${t.ra.toFixed(6)},${t.dec.toFixed(6)},${t.id || ''}`;

/** Everything the page shows about existing data for a target: the matrix entry (if any), ESASky, the verdicts. */
export async function archiveModel(t, retry = false) {
  const [matrix, live] = await Promise.all([loadMatrix(), searchEsasky(t, retry)]);
  const entry = matrix && !matrix.error ? findPrecomputed(matrix, t) : null;
  let pre = null;
  if (entry) {
    pre = unpackEntry(matrix, entry);
    pre.meta = (matrix.sets && matrix.sets[entry.set]) || {};
  }
  return {
    key: archiveKey(t), t, matrix, live, entry, pre, v: verdicts(pre, live.byFac), links: archiveLinks(t),
    allFailed: Object.values(live.byFac).every((f) => !f.ok),
  };
}

// ---------------------------------------------------------------- words

const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
const listText = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
// Archive names in running text, and a sentence that starts with one.
const prose = (names) => listText(names.map((n) => (n === 'ALMA archive' ? 'the ALMA archive' : n)));
const sentence = (t) => t.charAt(0).toUpperCase() + t.slice(1);

export const STATE_WORDS = {
  yes: 'data exist', none: 'none found', partial: 'none in a partial copy', unknown: 'not searched', error: 'search failed',
};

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

/** The groups behind a verdict line: the matrix's rows for a precomputed line, ESASky's otherwise. */
function groupsOf(model, f, line) {
  if (line && line.precomputed && model.pre) return model.pre.rows.filter((g) => g.facility === f);
  const l = model.live.byFac[f];
  return l ? l.groups : [];
}

/**
 * The main view's fact for a facility: { state, text } where state is the verdict ('yes', 'none', 'partial',
 * 'unknown', 'error') and text names the count and the newest observation when data exist.
 */
export function archiveSummary(model, f) {
  const v = model.v[f];
  if (!v) return { state: 'unknown', text: 'no archive search' };
  if (v.state === 'yes') {
    const line = v.lines.find((l) => l.precomputed && l.state === 'yes') || v.lines.find((l) => l.state === 'yes');
    const count = line.n === undefined ? (line.note ? sentence(line.note) : 'Data exist') : plural(line.n, countUnit(line, f));
    let newest = null;
    for (const g of groupsOf(model, f, line)) {
      const d = g.date_last || g.date;
      if (d && (!newest || d > newest)) newest = d;
    }
    const planned = groupsOf(model, f, line).some((g) => g.planned);
    const tail = newest ? ` · newest ${F.niceDate(String(newest).slice(0, 10))}` : (planned ? ' · planned' : '');
    return { state: 'yes', text: `${count}${tail}`, n: line.n, newest };
  }
  const text = {
    none: 'no data found', partial: 'none in a partial archive copy', unknown: 'archive not searched', error: 'archive search failed',
  }[v.state] || v.state;
  return { state: v.state, text };
}

// ---------------------------------------------------------------- small DOM pieces

function link(parent, href, text, title) {
  return html('a', { href, target: '_blank', rel: 'noopener', title }, parent, text);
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

function notice(host, kind, text) {
  const n = html('div', { class: `notice ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, host);
  html('span', { class: `ico ${kind === 'error' ? 'bad' : 'warn'}`, 'aria-hidden': 'true' }, n, '!');
  n.append(text);
  return n;
}

// ---------------------------------------------------------------- rendering

/** What was searched for this target: the matrix entry and its dates, or why only ESASky could be searched. */
function introText(model) {
  const { pre, entry, matrix, live } = model;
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
    return `${text}ESASky was searched just now (${F.hm(live.at)} UTC).`;
  }
  const why = matrix && matrix.error ? `No precomputed matrix is available here (${matrix.error}). `
    : 'This position is not in the precomputed matrix (the hive’s sparkly and UMAP targets). ';
  return `${why}A web page can only search ESASky (searched just now, ${F.hm(live.at)} UTC): MAST, KOA, GOA and the ALMA archive do not allow it, `
    + 'so open their searches with the links below. Keck and Gemini stay unknown here.';
}

/** A facility's existing data: verdict, sources, archive links, the observation list and the caveats. */
export function renderArchiveDetail(host, model, f, onRetry) {
  host.replaceChildren();
  const { pre, live, v, links } = model;
  const verdict = v[f];

  const head = html('div', { class: 'verdict', id: 'data-verdict', 'data-facility': f, 'data-state': verdict.state }, host);
  const st = html('p', { class: 'verdict-state' }, head);
  html('span', { class: `dot s-${verdict.state === 'yes' ? 'data' : verdict.state === 'none' ? 'none' : 'unknown'}`, 'aria-hidden': 'true' }, st);
  html('span', { class: 'verdict-word' }, st, sentence(STATE_WORDS[verdict.state] || verdict.state));
  if (pre && pre.fac[f] && pre.fac[f].needs_followup) {
    html('span', { class: 'flag', title: 'Observable and without data from this facility (see “How the follow-up flag is set” below)' }, st, 'Follow-up candidate in the precomputed matrix');
  }
  const found = html('dl', { class: 'kv found-by' }, head);
  html('dt', {}, found, 'Found by');
  const dd = html('dd', {}, found);
  if (!verdict.lines.length) html('span', { class: 'muted' }, dd, 'no browser access: use the link');
  for (const l of verdict.lines) {
    const d = html('div', {}, dd);
    html('span', { class: 'muted' }, d, `${l.source}: `);
    d.append(lineText(l, f));
  }
  html('dt', {}, found, 'Search the archive');
  const ls = html('dd', { class: 'links' }, found);
  for (const x of links[f]) link(ls, x.url, x.label, x.title);

  if (model.allFailed) {
    const n = notice(host, 'warn', `ESASky could not be searched: ${Object.values(live.byFac)[0].errors[0] || 'unavailable'}. The archive links above still work. `);
    const b = html('button', { type: 'button', class: 'ghost' }, n, 'Try again');
    b.addEventListener('click', onRetry);
  }

  // The observations themselves.
  const sources = [];
  if (pre) {
    const failed = answeredArchives(pre).failed.filter((n) => ARCHIVE_NAMES[ARCHIVE_OF[f]] === n);
    const warnings = failed.length ? [`${sentence(prose(failed))} could not be searched for this target, so its observations are missing from this list.`] : [];
    sources.push({ id: 'pre', label: 'Official archive (precomputed)', from: 'the official archives (precomputed)', groups: pre.rows.filter((g) => g.facility === f), warnings });
  }
  if (!model.allFailed && live.byFac[f]) {
    sources.push({ id: 'live', label: 'ESASky (live)', from: 'ESASky (live)', groups: live.byFac[f].groups, warnings: liveWarnings(live.byFac, f) });
  }
  if (sources.length) {
    const box = html('div', { class: 'data-detail' }, host);
    let seg = null;
    if (sources.length > 1) {
      seg = html('div', { class: 'seg', role: 'group', 'aria-label': 'Source of the observation list' }, html('div', { class: 'controls' }, box));
      for (const s of sources) html('button', { type: 'button', 'data-src': s.id, 'aria-pressed': String(s === sources[0]) }, seg, s.label);
    }
    const body = html('div', {}, box);
    drawGroups(body, sources[0]);
    if (seg) {
      seg.addEventListener('click', (ev) => {
        const b = ev.target.closest('button[data-src]');
        if (!b) return;
        for (const x of seg.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
        drawGroups(body, sources.find((s) => s.id === b.dataset.src));
      });
    }
  } else if (!links[f].length) {
    html('p', { class: 'muted' }, host, 'No archive search for this facility.');
  }

  // What was searched, and the caveats.
  const notes = html('div', { class: 'notes' }, host);
  const note = (text, attrs = {}) => html('p', { class: 'caveat', ...attrs }, notes, text);
  note(introText(model), { id: 'data-intro' });
  if (FOOTPRINT.has(f)) note('The position lies inside the observation’s footprint.');
  else note('A frame counts when the position lies inside the instrument’s field at any position angle; frames that only reach it at some angles are listed as “near” and not counted. Whether a slit, mask or fibre was on the target is not recorded in the archives.');
  if (pre) note('For a target in the precomputed matrix, the verdict is the official archive’s answer; ESASky’s live answer is listed beside it but does not change the verdict.'
    + (f === 'jwst' || f === 'hst' ? ' MAST’s HST and JWST counts are observations as MAST lists them, often combined products of several exposures, not single exposures.' : ''));
  if (live.byFac[f] && ESASKY_COVERAGE[f]) note(ESASKY_COVERAGE[f].text);
  if (f === 'gemini_north' || f === 'gemini_south') note('The Gemini archive may ask you to log in: it refused anonymous access from the network this page was tested on (11 Dec 2026).');
  if (f === 'keck1' || f === 'keck2') note('KOA searches can take a minute or two.');
  if (model.matrix && model.matrix.flag_logic) {
    const d = html('details', { class: 'table-view' }, notes);
    html('summary', {}, d, 'How the follow-up flag is set');
    html('p', { class: 'caveat', style: 'white-space: pre-line' }, d, model.matrix.flag_logic.replace(/``/g, ''));
  }
}

/** What a facility's live list is missing: tables that failed, and tables cut at the row limit. */
function liveWarnings(byFac, f) {
  const out = [];
  const l = byFac[f];
  if (l.failed) out.push(`Some ESASky tables could not be searched (${LABELS[f]} ${l.failed} of ${l.ok + l.failed}), so observations can be missing from this list.`);
  if (l.capped) out.push(`Some ESASky tables returned the ${MAX_ROWS.toLocaleString('en-US')}-row limit (${LABELS[f]}), so this list is incomplete.`);
  return out;
}

function drawGroups(host, source) {
  host.replaceChildren();
  const groups = source.groups;
  const warnings = source.warnings || [];
  for (const w of warnings) notice(host, 'warn', w).dataset.warning = source.id;
  if (!groups.length) {
    html('p', { class: 'muted' }, host, `No observations at this position in ${source.from}${warnings.length ? ' among the searches that answered' : ''}.`);
    return;
  }
  const wrap = html('div', { class: 'table-scroll' }, host);
  const tbl = html('table', { class: 'data', id: 'data-groups' }, wrap);
  html('caption', {}, tbl, `${plural(groups.length, 'group')} of observations at this position in ${source.from}, by instrument, mode, filter and programme`);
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
    const b = html('button', { type: 'button', class: 'ghost more' }, host, `Show all ${groups.length} groups`);
    b.addEventListener('click', () => { addRows(groups.slice(SHOW_ROWS)); b.remove(); });
  }
}

export { FACILITIES, LABELS };
