// Existing observations without the DOM: ESASky queries and their normalisation, grouping (the twin of
// group_records in src/ehive/followup/archives.py), the precomputed-matrix lookup, verdicts and archive links.

export const FACILITIES = ['jwst', 'hst', 'keck1', 'keck2', 'gemini_north', 'gemini_south', 'alma', 'euclid'];
export const LABELS = {
  jwst: 'JWST', hst: 'HST', keck1: 'Keck I', keck2: 'Keck II', gemini_north: 'Gemini North',
  gemini_south: 'Gemini South', alma: 'ALMA', euclid: 'Euclid',
};
/** The official archive behind each facility in the precomputed matrix. */
export const ARCHIVE_OF = {
  jwst: 'mast', hst: 'mast', keck1: 'koa', keck2: 'koa', gemini_north: 'goa', gemini_south: 'goa', alma: 'alma', euclid: null,
};
export const ARCHIVE_NAMES = { mast: 'MAST', koa: 'KOA', goa: 'GOA', alma: 'ALMA archive' };

// ESASky is the only archive service here that a web page may read (it sends CORS headers; MAST, KOA, GOA, the
// ALMA archive, IRSA and the ESA Euclid and Gaia archives do not: tested from Chrome on 2026-12-10). Its copies of
// some missions lag; the newest dates were measured on the day given.
export const ESASKY_TAP = 'https://sky.esa.int/esasky-tap/tap/sync';
export const ESASKY_COVERAGE = {
  jwst: { partial: true, source: 'ESASky, live', text: 'JWST in ESASky is nearly current (newest observation 2 Dec 2026 when checked on 11 Dec 2026) but can miss recent programmes: a public MIRI programme observed on 7 Nov 2026 was absent. It lists executed observations only (planned ones are in MAST), and its NIRSpec MSA footprints are the whole MSA field, so “inside” there does not mean a shutter was on the target (MAST lists the shutters).' },
  hst: { partial: true, source: 'ESASky copy to Dec 2022', text: 'HST in ESASky stops in December 2022 (newest observation 13 Dec 2022, checked 10 Dec 2026): later HST observations are missing. Counts mix exposures and combined products and are approximate.' },
  alma: { partial: true, source: 'ESASky copy to Apr 2025', text: 'ALMA in ESASky stops with data released in April 2025 (checked 10 Dec 2026): later ALMA observations are missing. Observations of Solar System bodies (the Sun, the Moon, planets, large moons and asteroids) are left out: their ESASky footprints follow the moving body and do not mark this position.' },
  euclid: { partial: true, source: 'ESASky, Q1 only', text: 'Euclid in ESASky holds the Quick Release 1 (Q1) mosaics only; every hive target is a Euclid detection in any case.' },
};
export const Q1_RELEASE = '2025-03-19';

const JWST_COLS = ['observation_id', 'instrument', 'observing_mode', 'template', 'filter', 'duration', 'start_time',
  'proposal_id', 'proposal_pi', 'data_release', 'calibrationlevel', 'intent', 'ra_deg', 'dec_deg'];
const HST_COLS = ['observation_id', 'instrument_name', 'filter', 'start_time', 'exposure_duration', 'ra_deg', 'dec_deg'];
const ALMA_COLS = ['obs_id', 'obs_publisher_did', 'band_list', 't_exptime', 't_min', 'obs_release_date', 's_ra', 's_dec'];
const EUCLID_COLS = ['tile_index', 'filter_name', 'instrument_name', 'ra', 'dec'];
const TABLES = [
  ['jwst', 'jwst', 'mv_v_v_esasky_jwst_images_fdw_fdw', JWST_COLS],
  ['jwst', 'jwst', 'mv_v_v_esasky_jwst_images_miri_fdw_fdw', JWST_COLS],
  ['jwst', 'jwst', 'mv_v_v_esasky_jwst_spectra_fdw_fdw', JWST_COLS],
  ['jwst', 'jwst', 'mv_v_v_esasky_jwst_spectra_miri_fdw_fdw', JWST_COLS],
  ['hst', 'hst', 'mv_v_v_hst_mmi_observation_fdw_fdw', HST_COLS],
  ['hst', 'hst_spec', 'mv_v_v_hst_mmi_spectra_uv_fdw_fdw', HST_COLS],
  ['hst', 'hst_spec', 'mv_v_v_hst_mmi_spectra_optical_fdw_fdw', HST_COLS],
  ['hst', 'hst_spec', 'mv_v_v_hst_mmi_spectra_infrared_fdw_fdw', HST_COLS],
  ['alma', 'alma', 'mv_v_v_alma_obs_fdw', ALMA_COLS],
  ['euclid', 'euclid', 'mv_euclid_mosaic_product_vis', EUCLID_COLS],
  ['euclid', 'euclid', 'mv_euclid_mosaic_product_nisp', EUCLID_COLS],
];
export const MAX_ROWS = 5000;

/** One ADQL query per ESASky table: rows whose footprint contains the position. */
export function esaskyQueries(ra, dec) {
  const pt = `POINT('ICRS', ${ra.toFixed(6)}, ${dec.toFixed(6)})`;
  return TABLES.map(([facility, kind, table, cols]) => ({
    facility, kind, table,
    adql: `SELECT TOP ${MAX_ROWS} ${cols.join(', ')} FROM observations.${table} AS o WHERE 1=CONTAINS(${pt}, o.fov)`,
  }));
}

export const esaskyUrl = (adql) => `${ESASKY_TAP}?REQUEST=doQuery&LANG=ADQL&FORMAT=json&QUERY=${encodeURIComponent(adql)}`;

/** TAP JSON ({metadata, data}) to an array of objects. */
export function parseTap(j) {
  if (!j || !Array.isArray(j.metadata) || !Array.isArray(j.data)) throw new Error('unexpected reply');
  const names = j.metadata.map((m) => m.name);
  return j.data.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i]])));
}

// ---------------------------------------------------------------- fetching and errors

/** A rejected fetch() (offline, DNS, CORS refusal): the only failure that reads as "unreachable". */
export function networkError(cause) {
  const e = new Error('unreachable (offline or blocked)');
  e.name = 'NetworkError';
  e.cause = cause;
  return e;
}

/** What went wrong, in words: a timeout, a network failure, or the error's own message. */
export function errorText(e, ms) {
  if (!e) return 'unavailable';
  if (e.name === 'AbortError') return `no answer within ${Math.round(ms / 1000)} s`;
  if (e.name === 'NetworkError') return 'unreachable (offline or blocked)';
  return e.message || String(e);
}

/**
 * fetch() with a time limit that also covers reading the reply. A rejected fetch becomes a NetworkError, an HTTP
 * error status an Error('HTTP nnn'); `read` turns the response into the result (JSON by default).
 */
export async function fetchWithin(url, ms, { init = {}, read = (r) => r.json() } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    let r;
    try {
      r = await fetch(url, { ...init, signal: ctl.signal });
    } catch (e) {
      throw e && e.name === 'AbortError' ? e : networkError(e);
    }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await read(r);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- helpers

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
const day = (v) => (v ? String(v).slice(0, 10) : null);

export function sepArcsec(ra1, dec1, ra2, dec2) {
  const r = Math.PI / 180;
  if (![ra1, dec1, ra2, dec2].every(Number.isFinite)) return null;
  const s = Math.sin(((dec2 - dec1) * r) / 2) ** 2
    + Math.cos(dec1 * r) * Math.cos(dec2 * r) * Math.sin(((ra2 - ra1) * r) / 2) ** 2;
  return (2 * Math.asin(Math.min(1, Math.sqrt(s))) * 3600) / r;
}

export function mjdToIso(m) {
  const x = num(m);
  return x === null ? null : new Date(Date.UTC(1858, 10, 17) + x * 86400e3).toISOString().slice(0, 10);
}

const round1 = (x) => (x === null ? null : Math.round(x * 10) / 10);

/** The exposure a JWST row belongs to (detector rows share it), as in archives.exposure_key. */
export function jwstExposureKey(obsId) {
  const m = /^(jw\d{11}_\d{5}_\d{5})_/.exec(String(obsId || ''));
  return m ? m[1] : (obsId || null);
}

export const programUrl = (facility, pid) => (pid ? `https://www.stsci.edu/${facility}-program-info/program/?program=${encodeURIComponent(pid)}` : null);

// ---------------------------------------------------------------- normalisation (records as in archives.RECORD_KEYS)

const JWST_SKIP = /TACQ|TACONFIRM|TARGACQ|FOCUS|DARK|FLAT|LAMP/i;

export function normJwst(r, ra, dec, today) {
  if (String(r.intent || 'science').toLowerCase() !== 'science') return null;
  if (JWST_SKIP.test(String(r.observing_mode || ''))) return null;
  const pid = r.proposal_id ? String(r.proposal_id) : null;
  const release = day(r.data_release);
  return {
    facility: 'jwst', instrument: String(r.instrument || '').split('/')[0] || null,
    mode: r.template || r.observing_mode || null, filter: r.filter || null, exptime_s: num(r.duration),
    date: day(r.start_time), program: pid, pi: r.proposal_pi || null, release,
    public: !!release && release <= today, planned: false, sep_arcsec: round1(sepArcsec(ra, dec, num(r.ra_deg), num(r.dec_deg))),
    contained: true, obs_id: r.observation_id || null, url: programUrl('jwst', pid),
    exp_key: jwstExposureKey(r.observation_id), level: num(r.calibrationlevel),
  };
}

const HAP = /^hst_(\d+)_[a-z0-9]+_([a-z0-9]+)_([a-z0-9]+)_/i;

export function normHst(r, ra, dec, spectra) {
  const id = String(r.observation_id || '');
  if (/^(detection|total)$/i.test(String(r.filter || ''))) return null; // combined detection images repeat exposures
  const hap = HAP.exec(id);
  let inst = String(r.instrument_name || '').toUpperCase();
  if (hap && !inst.includes('/')) inst = `${hap[2]}/${hap[3]}`.toUpperCase();
  const parts = String(r.filter || '').split(/[;,]/).map((s) => s.trim()).filter((s) => s && !/^CLEAR/i.test(s));
  const filter = parts.join(';') || r.filter || null;
  const pid = hap ? hap[1] : null;
  return {
    facility: 'hst', instrument: inst || null, mode: spectra ? 'spectroscopy' : 'imaging', filter,
    exptime_s: num(r.exposure_duration), date: day(r.start_time), program: pid, pi: null, release: null,
    public: true, planned: false, sep_arcsec: round1(sepArcsec(ra, dec, num(r.ra_deg), num(r.dec_deg))), contained: true,
    obs_id: id || null, url: programUrl('hst', pid),
    exp_key: `${inst}|${filter}|${String(r.start_time || '').slice(0, 16)}`, level: null,
  };
}

/** Product rows name their programme; pipeline rows of the same exposure inherit it so they group together. */
export function shareHstPrograms(records) {
  const prog = new Map();
  for (const r of records) if (r.program) prog.set(r.exp_key, r.program);
  return records.map((r) => (r.program || !prog.has(r.exp_key) ? r
    : { ...r, program: prog.get(r.exp_key), url: programUrl('hst', prog.get(r.exp_key)) }));
}

/**
 * ALMA rows that ESASky's footprint test returns but that hold no data at the position, dropped by normAlma.
 * Observations of Solar System bodies (ephemeris targets, named in the obs_id as `.source.Sun.`, `.source.Sun_10.`,
 * `.source.Venus.`, ...): their footprints follow the moving body, and ESASky returned Sun and Venus mosaics whose
 * pointings were 12-18° away at four near-ecliptic sparkly targets (checked 11 Dec 2026). And, for any other row, a
 * pointing centre more than ALMA_FIELD_ARCSEC (1°) from the position: no single ALMA observation's field is that
 * large (12-m mosaics are arcminutes across; the widest maps, total-power maps of the whole Sun, reach about 0.3°).
 */
export const ALMA_FIELD_ARCSEC = 3600;
const ALMA_SOLAR_SYSTEM = /\.source\.(Sun|Moon|Mercury|Venus|Mars|Jupiter|Saturn|Uranus|Neptune|Pluto|Ceres|Pallas|Vesta|Io|Europa|Ganymede|Callisto|Titan)(_\d+)?\./i;

export function normAlma(r, ra, dec, today, link) {
  if (ALMA_SOLAR_SYSTEM.test(String(r.obs_id || ''))) return null;
  const sep = sepArcsec(ra, dec, num(r.s_ra), num(r.s_dec));
  if (sep !== null && sep > ALMA_FIELD_ARCSEC) return null;
  const mous = String(r.obs_id || '').split('.source')[0] || null;
  const program = String(r.obs_publisher_did || '').split('#')[1] || null;
  const release = day(r.obs_release_date);
  return {
    facility: 'alma', instrument: 'ALMA', mode: null, filter: r.band_list ? `Band ${r.band_list}` : null,
    exptime_s: num(r.t_exptime), date: mjdToIso(r.t_min), program, pi: null, release,
    public: !!release && release <= today, planned: false,
    sep_arcsec: round1(sep), contained: true, obs_id: r.obs_id || null,
    url: program ? `https://almascience.org/aq/?projectCode=${encodeURIComponent(program)}` : link, exp_key: mous, level: null,
  };
}

export function normEuclid(r, ra, dec, link) {
  return {
    facility: 'euclid', instrument: r.instrument_name || null, mode: 'Q1 mosaic', filter: r.filter_name || null,
    exptime_s: null, date: null, program: r.tile_index ? `Q1 tile ${r.tile_index}` : 'Q1', pi: null, release: Q1_RELEASE,
    public: true, planned: false, sep_arcsec: round1(sepArcsec(ra, dec, num(r.ra), num(r.dec))), contained: true,
    obs_id: `${r.tile_index}-${r.filter_name}`, url: link, exp_key: null, level: null,
  };
}

/** Normalise one table's rows. */
export function normalise(kind, rows, t, today, links) {
  const out = [];
  for (const r of rows) {
    let x = null;
    if (kind === 'jwst') x = normJwst(r, t.ra, t.dec, today);
    else if (kind === 'hst' || kind === 'hst_spec') x = normHst(r, t.ra, t.dec, kind === 'hst_spec');
    else if (kind === 'alma') x = normAlma(r, t.ra, t.dec, today, links.alma[0].url);
    else if (kind === 'euclid') x = normEuclid(r, t.ra, t.dec, links.euclid[0].url);
    if (x) out.push(x);
  }
  return out;
}

// ---------------------------------------------------------------- grouping

const minOf = (a, b) => (a && b ? (a < b ? a : b) : a || b || null);
const maxOf = (a, b) => (a && b ? (a > b ? a : b) : a || b || null);

/**
 * One row per facility, instrument, mode, filter, programme and planned flag. `n` counts distinct exposures
 * (`exp_key`), each exposure's time is counted once, and level-3 rows are skipped in groups that have level-1/2
 * rows: the same rules as group_records in src/ehive/followup/archives.py.
 */
const gkey = (r) => JSON.stringify([r.facility, r.instrument, r.mode, r.filter, r.program, r.planned]);

/** The skip rule shared by groupRecords and distinctExposures: a level-3 row in a group that has level-1/2 rows. */
function skipper(records) {
  const hasLow = new Set(records.filter((r) => r.level === null || r.level === undefined || r.level <= 2).map(gkey));
  return (r) => r.level !== null && r.level !== undefined && r.level >= 3 && hasLow.has(gkey(r));
}

export function groupRecords(records) {
  const skip = skipper(records);
  const groups = new Map();
  const seen = new Map();
  for (const r of records) {
    const key = gkey(r);
    if (skip(r)) continue;
    let g = groups.get(key);
    if (!g) {
      const { exp_key: _e, level: _l, ...rest } = r;
      g = { ...rest, n: 0, n_public: 0, exptime_s: 0, date_last: r.date, public: true };
      groups.set(key, g);
      seen.set(key, new Set());
    }
    const ek = r.exp_key || r.obs_id || Symbol('row');
    const s = seen.get(key);
    if (!s.has(ek)) {
      s.add(ek);
      g.n += 1;
      g.n_public += r.public ? 1 : 0;
      g.exptime_s += r.exptime_s || 0;
    }
    g.date = minOf(g.date, r.date);
    g.date_last = maxOf(g.date_last, r.date);
    g.release = maxOf(g.release, r.release);
    g.public = g.public && !!r.public;
    if (r.sep_arcsec !== null && r.sep_arcsec !== undefined && (g.sep_arcsec === null || g.sep_arcsec === undefined || r.sep_arcsec < g.sep_arcsec)) g.sep_arcsec = r.sep_arcsec;
    // As in Python: true if any row has the target inside, else null if any row's containment is unknown, else false.
    const c = [g.contained, r.contained];
    g.contained = c.includes(true) ? true : (c.some((x) => x === null || x === undefined) ? null : false);
  }
  return sortGroups([...groups.values()].map((g) => ({ ...g, exptime_s: Math.round(g.exptime_s * 10) / 10 })));
}

/**
 * Distinct exposures (`exp_key`) under groupRecords' skip rule, as distinct_exposures in Python: an exposure counts
 * in `n` when any of its rows has the target inside or unknown (`contained` not false); exposures seen only "near"
 * count in `n_near`. Summing the groups' `n` would count an exposure twice when its rows sit in two groups (the
 * short- and long-wavelength NIRCam filters of one exposure, or rows that disagree on mode or programme).
 */
export function distinctExposures(records) {
  const skip = skipper(records);
  const per = new Map();
  for (const r of records) {
    if (skip(r)) continue;
    const ek = r.exp_key || r.obs_id || Symbol('row');
    const e = per.get(ek) || { inside: false, pub: false };
    e.inside = e.inside || r.contained !== false;
    e.pub = e.pub || !!r.public;
    per.set(ek, e);
  }
  const all = [...per.values()];
  return { n: all.filter((e) => e.inside).length, n_public: all.filter((e) => e.inside && e.pub).length, n_near: all.filter((e) => !e.inside).length };
}

/** Display order: facility, then executed before planned, then newest first. */
export function sortGroups(groups) {
  const fi = (f) => { const i = FACILITIES.indexOf(f); return i < 0 ? 99 : i; };
  return [...groups].sort((a, b) => fi(a.facility) - fi(b.facility) || Number(!!a.planned) - Number(!!b.planned)
    || String(b.date_last || b.date || '').localeCompare(String(a.date_last || a.date || '')));
}

// ---------------------------------------------------------------- ESASky replies

/**
 * The settled replies of esaskyQueries (Promise.allSettled), per facility: { ok, failed, capped, errors, records,
 * groups }. A table counts as failed when its request failed or its reply is not a TAP table, and as capped when it
 * returned MAX_ROWS rows (the reply was cut at the limit). `ms` is the time limit, for the error text.
 */
export function collectEsasky(qs, settled, t, today, links, ms) {
  const byFac = {};
  settled.forEach((s, i) => {
    const q = qs[i];
    const f = byFac[q.facility] || (byFac[q.facility] = { ok: 0, failed: 0, capped: 0, errors: [], records: [] });
    try {
      if (s.status !== 'fulfilled') throw s.reason || new Error('unavailable');
      const rows = parseTap(s.value);
      f.records.push(...normalise(q.kind, rows, t, today, links));
      f.ok += 1;
      if (rows.length >= MAX_ROWS) f.capped += 1;
    } catch (e) {
      f.failed += 1;
      f.errors.push(errorText(e, ms));
    }
  });
  for (const [fac, f] of Object.entries(byFac)) {
    if (fac === 'hst') f.records = shareHstPrograms(f.records);
    f.groups = groupRecords(f.records);
  }
  return byFac;
}

/** Why a facility's ESASky search is incomplete, in words, or null: failed tables first, then capped ones. */
export function esaskyNote(l) {
  const notes = [];
  const m = l.ok + l.failed;
  if (l.failed) {
    const why = [...new Set(l.errors)].join(', ') || 'unavailable';
    if (m === 1) notes.push(why);
    else if (l.failed === m) notes.push(`none of the ${m} tables could be searched: ${why}`);
    else notes.push(`${l.failed} of ${m} tables could not be searched: ${why}`);
  }
  if (l.capped) {
    notes.push(`${l.capped} ${l.capped === 1 ? 'table' : 'tables'} returned the ${MAX_ROWS.toLocaleString('en-US')}-row limit: counts are lower limits`);
  }
  return notes.length ? notes.join('; ') : null;
}

// ---------------------------------------------------------------- precomputed matrix

export const MATCH_ARCSEC = 1;

/**
 * The matrix entry for a target: by id (when its position agrees within 5") or by position within 1". Only the
 * matrix's own keys count as ids (not "constructor" or "__proto__"), and an entry without a finite position never
 * matches (sepArcsec gives null, and null <= 5 would be true).
 */
export function findPrecomputed(matrix, t) {
  if (!matrix || !matrix.targets || typeof matrix.targets !== 'object') return null;
  const sepTo = (e) => (e && typeof e === 'object' ? sepArcsec(t.ra, t.dec, e.ra, e.dec) : null);
  if (t.id && Object.hasOwn(matrix.targets, t.id)) {
    const e = matrix.targets[t.id];
    const s = sepTo(e);
    if (Number.isFinite(s) && s <= 5) return { ...e, id: t.id, sep: s };
  }
  let best = null;
  for (const [id, e] of Object.entries(matrix.targets)) {
    if (!e || !(Math.abs(e.dec - t.dec) <= MATCH_ARCSEC / 3600)) continue;
    const s = sepTo(e);
    if (Number.isFinite(s) && s <= MATCH_ARCSEC && (!best || s < best.sep)) best = { ...e, id, sep: s };
  }
  return best;
}

/** The entry's per-facility flags and its observation groups as objects. */
export function unpackEntry(matrix, entry) {
  const fac = {};
  matrix.facilities.forEach((f, i) => { fac[f] = Object.fromEntries(matrix.fac_fields.map((k, j) => [k, entry.fac[i][j]])); });
  const rows = entry.rows.map((r) => {
    const o = Object.fromEntries(matrix.row_fields.map((k, j) => [k, r[j]]));
    o.planned = !!o.planned;
    o.public = o.n_public === o.n;
    o.contained = o.contained === null ? null : !!o.contained;
    return o;
  });
  return { fac, rows: sortGroups(rows), failed: entry.failed || [] };
}

// ---------------------------------------------------------------- verdicts

const dayOf = (s) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null);

/** The date an archive's precomputed replies describe: its oldest reply (as_of_utc), else when it was queried. */
function asOf(st, meta) {
  return dayOf(st && st.as_of_utc) || dayOf(st && st.queried_utc) || dayOf(meta && meta.generated_utc);
}

/**
 * Dates of a set's precomputed archive data: the oldest and newest archive reply over all archives (a reply can come
 * from the batch's cache, so it can predate the build) and the build date.
 */
export function archiveDates(meta) {
  const olds = [];
  const news = [];
  for (const st of Object.values((meta && meta.archives) || {})) {
    const o = dayOf(st && st.as_of_utc) || dayOf(st && st.queried_utc);
    if (!o) continue;
    olds.push(o);
    news.push(dayOf(st.newest_utc) || o);
  }
  olds.sort();
  news.sort();
  return { oldest: olds[0] || null, newest: news[news.length - 1] || null, built: dayOf(meta && meta.generated_utc) };
}

/** The official archives that answered for a matrix entry, and those that failed or were not queried for its set. */
export function answeredArchives(pre) {
  const answered = [];
  const failed = [];
  const st = (pre && pre.meta && pre.meta.archives) || {};
  for (const a of Object.keys(ARCHIVE_NAMES)) {
    if (!st[a] || (pre.failed || []).includes(a)) failed.push(ARCHIVE_NAMES[a]);
    else answered.push(ARCHIVE_NAMES[a]);
  }
  return { answered, failed };
}

/**
 * Per facility, what each source says: [{ source, state: 'yes'|'none'|'partial'|'unknown'|'error', n, n_public,
 * planned, note, precomputed }]. `pre` is the unpacked matrix entry (or null) with `meta` (its set's metadata); `live`
 * maps facility -> { ok, failed, capped, errors, records, groups } from ESASky (collectEsasky). A facility with a
 * failed or capped ESASky table and nothing found is an error, never "none"; the note says what could not be
 * searched. The facility's state is the matrix's answer when it has one (see overall).
 */
export function verdicts(pre, live) {
  const out = {};
  for (const f of FACILITIES) {
    const lines = [];
    if (pre) {
      const a = ARCHIVE_OF[f];
      const st = a && pre.meta && pre.meta.archives ? pre.meta.archives[a] : null;
      const x = pre.fac[f];
      const when = a ? asOf(st, pre.meta) : null;
      const src = a ? `${ARCHIVE_NAMES[a]}${when ? `, as of ${when}` : ''}` : 'catalogue';
      if (a && (pre.failed.includes(a) || !st)) lines.push({ source: src, state: 'unknown', note: st ? 'query failed for this target' : 'not queried' });
      else if (x && !a) lines.push({ source: src, state: x.has_data ? 'yes' : 'none', note: x.has_data ? 'a Euclid detection (VIS and NISP tile)' : null, precomputed: true });
      else if (x) lines.push({ source: src, state: x.has_data ? 'yes' : 'none', n: x.n_records, n_public: x.n_public, planned: x.planned, precomputed: true });
    }
    const l = live[f];
    if (l) {
      const cov = ESASKY_COVERAGE[f] || {};
      const src = cov.source || 'ESASky, live';
      const note = esaskyNote({ ok: 0, failed: 0, capped: 0, errors: [], ...l });
      if (!l.ok) lines.push({ source: src, state: 'error', note: note || 'unavailable' });
      else {
        const d = l.records ? distinctExposures(l.records)
          : { n: l.groups.reduce((s, g) => s + g.n, 0), n_public: l.groups.reduce((s, g) => s + g.n_public, 0) };
        const { n, n_public: np } = d;
        const state = n ? 'yes' : (l.failed || l.capped ? 'error' : (cov.partial ? 'partial' : 'none'));
        lines.push({ source: src, state, n, n_public: np, planned: false, note });
      }
    }
    out[f] = { lines, state: overall(lines) };
  }
  return out;
}

/**
 * What a verdict line's count counts: frames for Keck and Gemini; observations for the precomputed HST and JWST
 * counts (MAST's observations, often combined products of several exposures); exposures otherwise.
 */
export function countUnit(line, facility) {
  if (['keck1', 'keck2', 'gemini_north', 'gemini_south'].includes(facility)) return 'frame';
  if (line && line.precomputed && (facility === 'jwst' || facility === 'hst')) return 'observation';
  return 'exposure';
}

/**
 * The facility's verdict. For a target in the precomputed matrix, the official archive's answer ('yes' or 'none')
 * decides: ESASky's live line is shown beside it but does not override it (ESASky's footprints can be wider than the
 * archive's, such as the whole NIRSpec MSA field, and its copies lag). Otherwise data found anywhere wins, then
 * "none", then "none in a partial copy", then a failed search.
 */
function overall(lines) {
  const official = lines.find((l) => l.precomputed && (l.state === 'yes' || l.state === 'none'));
  if (official) return official.state;
  if (lines.some((l) => l.state === 'yes')) return 'yes';
  if (lines.some((l) => l.state === 'none')) return 'none';
  if (lines.some((l) => l.state === 'partial')) return 'partial';
  if (lines.some((l) => l.state === 'error')) return 'error';
  return 'unknown';
}

// ---------------------------------------------------------------- links

const KOA_KECK1 = [['hi', 'hires'], ['lr', 'lris'], ['mf', 'mosfire'], ['os', 'osiris'], ['lw', 'lws'], ['n1', 'nirc']];
const KOA_KECK2 = [['de', 'deimos'], ['es', 'esi'], ['kc', 'kcwi'], ['ns', 'nirspec'], ['n2', 'nirc2']];

/** Searches that each archive runs itself, per facility (opened in a new tab). */
export function archiveLinks(t) {
  const ra = t.ra.toFixed(5);
  const dec = t.dec.toFixed(5);
  const sdec = t.dec >= 0 ? `+${dec}` : dec;
  const koa = (codes) => `https://koa.ipac.caltech.edu/cgi-bin/KOA/nph-KOA?${codes.map(([k, v]) => `instrument_${k}=${v}`).join('&')}`
    + `&spt_obj=spatial&locstr=${ra}${encodeURIComponent(' ')}${encodeURIComponent(sdec)}&regSize=5&radunits=arcmin&filetype=science`;
  const mast = { label: 'MAST', url: `https://mast.stsci.edu/portal/Mashup/Clients/Mast/Portal.html?searchQuery=${ra}%20${dec}`,
    title: 'MAST Portal: all missions within 0.2° (HST, JWST including planned observations)' };
  const goa = { label: 'GOA', url: `https://archive.gemini.edu/searchform/ra=${ra}/dec=${dec}/sr=300/science/NotFail`,
    title: 'Gemini Observatory Archive: science frames within 5′ (the archive may ask you to log in)' };
  const esasky = { label: 'ESASky', url: `https://sky.esa.int/esasky/?target=${ra}%20${dec}&fov=0.1&sci=true`,
    title: 'ESASky at this position: footprints from many missions' };
  return {
    jwst: [mast], hst: [mast],
    keck1: [{ label: 'KOA', url: koa(KOA_KECK1), title: 'Keck Observatory Archive: HIRES, LRIS, MOSFIRE, OSIRIS, LWS and NIRC within 5′ (can take a minute or two; KPF from the KOA form)' }],
    keck2: [{ label: 'KOA', url: koa(KOA_KECK2), title: 'Keck Observatory Archive: DEIMOS, ESI, KCWI, NIRSPEC and NIRC2 within 5′ (can take a minute or two; NIRES from the KOA form)' }],
    gemini_north: [goa], gemini_south: [goa],
    alma: [{ label: 'ALMA archive', url: `https://almascience.org/aq/?raDec=${ra}%20${dec}`, title: 'ALMA Science Archive query at this position' }],
    euclid: [esasky, { label: 'Euclid archive', url: 'https://eas.esac.esa.int/sas/', title: 'ESA Euclid Science Archive (search by position there)' }],
  };
}
