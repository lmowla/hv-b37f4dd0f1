// Adaptive-optics guide stars from Gaia DR3: photometric conversions, each AO mode's requirement from the facility
// registry, and whether stars around the target meet it. No DOM.

export const GAIA_TAP = 'https://dc.zah.uni-heidelberg.de/tap/sync';   // GAVO data centre: sends CORS headers
export const GAIA_TABLE = 'gaia.dr3lite';

/**
 * Gaia DR3 G and BP-RP to Johnson-Cousins V and R and 2MASS Ks: polynomials in x = BP-RP from the Gaia EDR3
 * documentation, section 5.5.1, Tables 5.7 (coefficients, sigma) and 5.8 (validity), checked on 2026-12-11:
 * https://gea.esac.esa.int/archive/documentation/GEDR3/Data_processing/chap_cu5pho/cu5pho_sec_photSystem/cu5pho_ssec_photRelations.html
 * G-R is valid for 0 < x < 2 (to 4 for M giants only). Outside a relation's range the colour is clamped to the
 * nearest end of it, and without a colour x = 1 (a K-type star) is used; either way the result is flagged as
 * approximate.
 */
const REL = {
  V: { c: [-0.02704, 0.01424, -0.2156, 0.01426], lo: -0.5, hi: 5.0, sigma: 0.03 },
  R: { c: [-0.02275, 0.3961, -0.1243, -0.01396, 0.003775], lo: 0.0, hi: 2.0, sigma: 0.03 },
  K: { c: [-0.0981, 2.089, -0.1579], lo: -0.5, hi: 2.5, sigma: 0.09 },
};
export const CONVERSION_SOURCE = 'https://gea.esac.esa.int/archive/documentation/GEDR3/Data_processing/chap_cu5pho/cu5pho_sec_photSystem/cu5pho_ssec_photRelations.html';

const poly = (c, x) => c.reduce((s, k, i) => s + k * x ** i, 0);

/** Magnitude in band V, R or K from Gaia G, BP, RP: { mag, approx }. */
export function gaiaToBand(band, g, bp, rp) {
  if (band === 'G') return { mag: g, approx: false };
  const rel = REL[band];
  if (!rel || !Number.isFinite(g)) return { mag: null, approx: true };
  const x = Number.isFinite(bp) && Number.isFinite(rp) ? bp - rp : null;
  const ok = x !== null && x > rel.lo && x < rel.hi;
  const xe = x === null ? 1 : Math.min(Math.max(x, rel.lo), rel.hi);
  return { mag: g - poly(rel.c, xe), approx: !ok };
}

/**
 * What an AO mode needs, from its registry `ao` entry: a list of alternatives, each { role, band, limit, radius,
 * n, sensor }. An empty list means the registry gives no usable limit.
 */
export function requirements(ao) {
  if (!ao) return [];
  const out = [];
  const band = (b) => (['R', 'V', 'K', 'G'].includes(b) ? b : null);
  if (/NGS/.test(ao.type) && Number.isFinite(ao.ngs_mag_limit) && Number.isFinite(ao.ngs_radius_arcsec) && band(ao.ngs_band || ao.tt_band || 'R')) {
    out.push({ role: 'NGS', band: band(ao.ngs_band || ao.tt_band || 'R'), limit: ao.ngs_mag_limit, radius: ao.ngs_radius_arcsec, n: 1 });
  }
  if (/LGS/.test(ao.type) && Number.isFinite(ao.tt_mag_limit) && Number.isFinite(ao.tt_radius_arcsec) && band(ao.tt_band || 'R')) {
    out.push({ role: 'tip-tilt', band: band(ao.tt_band || 'R'), limit: ao.tt_mag_limit, radius: ao.tt_radius_arcsec, n: ao.n_guide_stars || 1 });
    const alt = ao.tt_alt;
    if (alt && Number.isFinite(alt.tt_mag_limit) && band(alt.tt_band)) {
      out.push({ role: 'tip-tilt', band: band(alt.tt_band), limit: alt.tt_mag_limit, radius: alt.tt_radius_arcsec || ao.tt_radius_arcsec, n: 1, sensor: alt.sensor });
    }
  }
  return out;
}

export function describe(req) {
  const who = req.role === 'NGS' ? 'guide star' : `tip-tilt star${req.n > 1 ? 's' : ''}`;
  return `${req.n > 1 ? `${req.n} ` : ''}${who} ${req.band} < ${req.limit} within ${req.radius}″${req.sensor ? ` (${req.sensor})` : ''}`;
}

/** A registry `ao` entry in one line for the Instruments view: type, guide-star alternatives, elevation limit. */
export function aoSummary(ao) {
  if (!ao || typeof ao !== 'object') return '';
  const reqs = requirements(ao);
  const parts = [reqs.length ? reqs.map(describe).join('; or ') : 'no complete limit in the registry'];
  if (Number.isFinite(ao.min_elevation_deg)) parts.push(`elevation ≥ ${ao.min_elevation_deg}°`);
  return `${ao.type || 'AO'}: ${parts.join('; ')}`;
}

function sepArcsec(ra1, dec1, ra2, dec2) {
  const r = Math.PI / 180;
  const s = Math.sin(((dec2 - dec1) * r) / 2) ** 2 + Math.cos(dec1 * r) * Math.cos(dec2 * r) * Math.sin(((ra2 - ra1) * r) / 2) ** 2;
  return (2 * Math.asin(Math.min(1, Math.sqrt(s))) * 3600) / r;
}

/** Stars with separation and offsets (arcsec, east and north of the target). */
export function placeStars(stars, t) {
  const cd = Math.cos((t.dec * Math.PI) / 180);
  return stars.map((s) => {
    let dra = s.ra - t.ra;
    if (dra > 180) dra -= 360;
    if (dra < -180) dra += 360;
    return { ...s, sep: sepArcsec(t.ra, t.dec, s.ra, s.dec), east: dra * cd * 3600, north: (s.dec - t.dec) * 3600 };
  }).sort((a, b) => a.sep - b.sep);
}

/** MARGIN: stars this much fainter than a limit count as "marginal". */
export const MARGIN = 0.5;

/**
 * One alternative against the stars: { ok, marginal, found: [stars meeting it, brightest first], best }.
 * `best` is the brightest star within the radius (whatever its magnitude).
 */
export function assessOne(req, stars) {
  const inR = stars.filter((s) => s.sep <= req.radius).map((s) => ({ ...s, band: gaiaToBand(req.band, s.g, s.bp, s.rp) }))
    .filter((s) => s.band.mag !== null).sort((a, b) => a.band.mag - b.band.mag);
  const found = inR.filter((s) => s.band.mag <= req.limit);
  const near = inR.filter((s) => s.band.mag <= req.limit + MARGIN);
  return { req, found, best: inR[0] || null, ok: found.length >= req.n, marginal: found.length < req.n && near.length >= req.n, partial: found.length > 0 && found.length < req.n };
}

/** A mode's verdict: 'ok', 'marginal', 'none', or 'unknown' (no limits in the registry); with the alternatives. */
export function assessMode(ao, stars) {
  const reqs = requirements(ao);
  if (!reqs.length) return { verdict: 'unknown', alts: [] };
  const alts = reqs.map((r) => assessOne(r, stars));
  const verdict = alts.some((a) => a.ok) ? 'ok' : (alts.some((a) => a.marginal || a.partial) ? 'marginal' : 'none');
  return { verdict, alts };
}

/** Largest search radius any mode needs (arcsec). */
export const maxRadius = (rows) => Math.max(30, ...rows.flatMap((r) => requirements(r.ao).map((q) => q.radius)));

export function gaiaQuery(t, radiusArcsec) {
  return `SELECT source_id, ra, dec, phot_g_mean_mag, phot_bp_mean_mag, phot_rp_mean_mag FROM ${GAIA_TABLE} `
    + `WHERE 1=CONTAINS(POINT('ICRS', ra, dec), CIRCLE('ICRS', ${t.ra.toFixed(6)}, ${t.dec.toFixed(6)}, ${(radiusArcsec / 3600).toFixed(6)}))`;
}

/** GAVO's CSV reply to star objects. */
export function parseGaiaCsv(text) {
  const lines = text.trim().split(/\r?\n/);
  if (!lines.length || !/^source_id,/.test(lines[0])) throw new Error('unexpected reply');
  const head = lines[0].split(',');
  const idx = (k) => head.indexOf(k);
  const num = (v) => (v === '' || v === undefined ? null : Number(v));
  return lines.slice(1).filter(Boolean).map((l) => {
    const c = l.split(',');
    return { id: c[idx('source_id')], ra: num(c[idx('ra')]), dec: num(c[idx('dec')]), g: num(c[idx('phot_g_mean_mag')]),
      bp: num(c[idx('phot_bp_mean_mag')]), rp: num(c[idx('phot_rp_mean_mag')]) };
  });
}
