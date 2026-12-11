// URL contract of observe.html (the integration point for the hive and other apps):
//   observe.html?ra=<deg>&dec=<deg>&name=<label>&id=<hive id string>&z=<float>&zkind=<spec|phot|lens|none>
//               &mags=<band:mag,...>&src=<app>[&date=YYYY-MM-DD][&am=<airmass limit>][&zsrc=<source z>]
// ra/dec: ICRS decimal degrees. id is kept as a string (Euclid ids exceed 2^53). zkind=lens marks a deflector
// redshift. Invalid values are collected in `errors` (unusable) or `warnings` (ignored), never thrown.

export const ZKINDS = ['spec', 'phot', 'lens', 'none'];
export const DEFAULT_AIRMASS = 2;

const num = (s) => (s === null || s === undefined || String(s).trim() === '' ? NaN : Number(s));

/**
 * A real calendar day 'YYYY-MM-DD' from year 1000 on. Earlier years are refused: the date pickers allow them, and
 * Date.UTC maps years 0-99 to 1900-1999, so they would silently become other dates.
 */
export function validDate(d) {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d) || Number(d.slice(0, 4)) < 1000) return false;
  const t = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
}

/** The source-redshift box: { value, error }; an empty box is no value and no error. */
export function parseZsrc(text) {
  const s = String(text ?? '').trim();
  if (!s) return { value: null, error: null };
  const z = Number(s);
  if (Number.isFinite(z) && z >= 0 && z < 30) return { value: z, error: null };
  return { value: null, error: `“${s.slice(0, 20)}” is not a redshift between 0 and 30: the line coverage uses no source z` };
}

export function parseParams(search) {
  const q = new URLSearchParams(search);
  const errors = [];
  const warnings = [];
  const out = {
    ra: null, dec: null, name: null, id: null, z: null, zkind: 'none', zsrc: null, mags: [], src: null,
    date: null, am: DEFAULT_AIRMASS, errors, warnings,
  };
  if (q.has('ra') || q.has('dec')) {
    const ra = num(q.get('ra'));
    const dec = num(q.get('dec'));
    const missing = (k) => `${k} missing: give both ra and dec in decimal degrees`;
    if (!q.has('ra')) errors.push(missing('ra'));
    else if (!Number.isFinite(ra)) errors.push(`ra must be decimal degrees, got "${q.get('ra')}"`);
    if (!q.has('dec')) errors.push(missing('dec'));
    else if (!Number.isFinite(dec) || dec < -90 || dec > 90) errors.push(`dec must be decimal degrees in [-90, 90], got "${q.get('dec')}"`);
    if (Number.isFinite(ra) && Number.isFinite(dec) && dec >= -90 && dec <= 90) {
      out.ra = ra >= 0 && ra < 360 ? ra : ((ra % 360) + 360) % 360;
      out.dec = dec;
    }
  }
  const text = (k, max) => {
    const v = q.get(k);
    if (v === null) return null;
    const t = v.trim().slice(0, max);
    return t || null;
  };
  out.name = text('name', 120);
  out.id = text('id', 80);
  out.src = text('src', 60);
  for (const key of ['z', 'zsrc']) {
    if (!q.has(key)) continue;
    const z = num(q.get(key));
    if (Number.isFinite(z) && z >= 0 && z < 30) out[key] = z;
    else warnings.push(`${key} ignored: "${q.get(key)}" is not a redshift`);
  }
  if (q.has('zkind')) {
    const k = q.get('zkind').trim().toLowerCase();
    if (ZKINDS.includes(k)) out.zkind = k;
    else warnings.push(`zkind ignored: "${q.get('zkind')}" is not one of ${ZKINDS.join(', ')}`);
  }
  if (out.z !== null && out.zkind === 'none' && !q.has('zkind')) out.zkind = 'phot';
  if (q.has('mags')) {
    for (const part of q.get('mags').split(',')) {
      const [band, mag] = part.split(':');
      const m = num(mag);
      if (band && band.trim() && Number.isFinite(m)) out.mags.push({ band: band.trim().slice(0, 16), mag: m });
      else if (part.trim()) warnings.push(`magnitude ignored: "${part}"`);
    }
  }
  if (q.has('date')) {
    const d = q.get('date').trim();
    if (validDate(d)) out.date = d;
    else warnings.push(`date ignored: "${d}" is not a date YYYY-MM-DD from year 1000 on`);
  }
  if (q.has('am')) {
    const am = num(q.get('am'));
    if (Number.isFinite(am) && am >= 1 && am <= 5) out.am = am;
    else warnings.push(`am ignored: "${q.get('am')}" (airmass limit must be 1-5)`);
  }
  return out;
}

/** Build an observe.html URL from a target description (inverse of parseParams). */
export function buildUrl(base, t) {
  const q = new URLSearchParams();
  const deg = (x) => String(Number(Number(x).toFixed(10))); // drops float noise such as 62.94888100000003
  if (t.ra !== null && t.ra !== undefined) q.set('ra', deg(t.ra));
  if (t.dec !== null && t.dec !== undefined) q.set('dec', deg(t.dec));
  for (const k of ['name', 'id', 'src', 'date']) if (t[k]) q.set(k, String(t[k]));
  if (t.z !== null && t.z !== undefined) q.set('z', String(t.z));
  if (t.zkind && t.zkind !== 'none') q.set('zkind', t.zkind);
  if (t.zsrc !== null && t.zsrc !== undefined) q.set('zsrc', String(t.zsrc));
  if (t.mags && t.mags.length) q.set('mags', t.mags.map((m) => `${m.band}:${m.mag}`).join(','));
  if (t.am && t.am !== DEFAULT_AIRMASS) q.set('am', String(t.am));
  return `${base}?${q.toString()}`;
}
