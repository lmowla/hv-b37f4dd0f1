// Key spectral lines, ground-based atmospheric windows and which instrument modes cover a redshifted line. No DOM.

const C_KM_S = 299792.458;

/**
 * Rest-frame lines (vacuum wavelengths in microns, or rest frequencies in GHz for the (sub)millimetre lines).
 * Doublets are given at their mean. Sources: NIST atomic spectra (UV-near-IR), the CDMS/Splatalogue catalogue
 * (CO, [C I], [C II], [N II], [O III] 88 um). `broad` marks a continuum feature rather than a line.
 */
export const LINES = [
  { id: 'lya', label: 'Lyα', rest_um: 0.121567 },
  { id: 'civ', label: 'C IV', rest_um: 0.154906 },
  { id: 'ciii', label: 'C III]', rest_um: 0.190873 },
  { id: 'mgii', label: 'Mg II', rest_um: 0.279994 },
  { id: 'oii', label: '[O II]', rest_um: 0.372849 },
  { id: 'hb', label: 'Hβ', rest_um: 0.486268 },
  { id: 'oiii', label: '[O III]', rest_um: 0.500824 },
  { id: 'ha', label: 'Hα + [N II]', rest_um: 0.656461 },
  { id: 'sii', label: '[S II]', rest_um: 0.672548 },
  { id: 'siii', label: '[S III]', rest_um: 0.953320 },
  { id: 'pab', label: 'Paβ', rest_um: 1.282160 },
  { id: 'paa', label: 'Paα', rest_um: 1.875613 },
  { id: 'pah33', label: 'PAH 3.3 µm', rest_um: 3.29 },
  { id: 'pah77', label: 'PAH 7.7 µm', rest_um: 7.7 },
  { id: 'oiii88', label: '[O III] 88 µm', rest_ghz: 3393.006 },
  { id: 'dust', label: 'dust peak', rest_um: 100, broad: true },
  { id: 'cii', label: '[C II] 158 µm', rest_ghz: 1900.537 },
  { id: 'nii205', label: '[N II] 205 µm', rest_ghz: 1461.131 },
  { id: 'ci21', label: '[C I](2–1)', rest_ghz: 809.342 },
  { id: 'co76', label: 'CO(7–6)', rest_ghz: 806.652 },
  { id: 'co65', label: 'CO(6–5)', rest_ghz: 691.473 },
  { id: 'co54', label: 'CO(5–4)', rest_ghz: 576.268 },
  { id: 'ci10', label: '[C I](1–0)', rest_ghz: 492.161 },
  { id: 'co43', label: 'CO(4–3)', rest_ghz: 461.041 },
  { id: 'co32', label: 'CO(3–2)', rest_ghz: 345.796 },
  { id: 'co21', label: 'CO(2–1)', rest_ghz: 230.538 },
  { id: 'co10', label: 'CO(1–0)', rest_ghz: 115.271 },
];

/**
 * Approximate transparent windows of the atmosphere from a high dry site, in microns (the standard photometric
 * bands: optical to J, H, K, L, M, N, Q). Edges are approximate; transmission varies inside them. Wavelengths of
 * 300 um and longer are left to the (sub)millimetre receivers' own bands.
 */
export const WINDOWS_UM = [[0.32, 1.35], [1.45, 1.80], [1.95, 2.45], [2.9, 4.1], [4.5, 5.2], [7.5, 13.5], [17, 25]];
export const SUBMM_UM = 300;

// c / nu: 299792.458 km/s over GHz gives microns.
export const restUm = (line) => (line.rest_um !== undefined ? line.rest_um : C_KM_S / line.rest_ghz);
export const observedUm = (line, z) => restUm(line) * (1 + z);
export const umToGhz = (um) => C_KM_S / um;

/** Whether a wavelength reaches the ground: 'window', 'absorbed', or 'mm' (left to the receiver bands). */
export function atmosphere(um) {
  if (um >= SUBMM_UM) return 'mm';
  return WINDOWS_UM.some(([a, b]) => um >= a && um <= b) ? 'window' : 'absorbed';
}

const SPEC_TAGS = ['spectroscopy', 'IFU', 'MOS', 'long-slit', 'slitless', 'high-res', 'interferometry', 'cross-dispersed'];
export const isImaging = (row) => row.tags.includes('imaging');
export const isSpectro = (row) => row.tags.some((t) => SPEC_TAGS.includes(t));

/**
 * Instrument modes (rows from registry.instrumentRows) whose range contains the wavelength, with the atmosphere's
 * verdict for ground facilities ('space' for space ones).
 */
export function modesCovering(rows, um, facilities) {
  const out = [];
  for (const r of rows) {
    if (facilities && !facilities.includes(r.facility)) continue;
    if (!Number.isFinite(r.wl_min_um) || !Number.isFinite(r.wl_max_um)) continue;
    if (um < r.wl_min_um || um > r.wl_max_um) continue;
    out.push({ row: r, sky: r.kind === 'space' ? 'space' : atmosphere(um) });
  }
  return out;
}

/** Merge [a, b] intervals. */
export function union(intervals) {
  const s = intervals.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Split intervals into pieces inside and outside the atmospheric windows: [[a, b, inWindow], ...]. */
export function splitByWindows(intervals) {
  const out = [];
  for (const [a, b] of intervals) {
    let x = a;
    const cuts = [];
    for (const [wa, wb] of WINDOWS_UM) {
      if (wb <= a || wa >= b) continue;
      cuts.push([Math.max(a, wa), Math.min(b, wb)]);
    }
    for (const [ca, cb] of cuts) {
      if (ca > x) out.push([x, ca, x >= SUBMM_UM]);
      out.push([ca, cb, true]);
      x = cb;
    }
    if (x < b) {
      // Beyond the last window: millimetre wavelengths are the receivers' business.
      if (x < SUBMM_UM && b > SUBMM_UM) {
        out.push([x, SUBMM_UM, false]);
        out.push([SUBMM_UM, b, true]);
      } else out.push([x, b, x >= SUBMM_UM]);
    }
  }
  return out;
}

/**
 * The line table: for each line at redshift z, its observed wavelength and, per facility, the instruments that
 * cover it (and whether the atmosphere lets it through).
 */
export function lineTable(rows, z, facilities) {
  return LINES.map((line) => {
    const um = observedUm(line, z);
    const hits = modesCovering(rows, um, facilities);
    const byFac = new Map();
    for (const h of hits) {
      const f = byFac.get(h.row.facility) || { facility: h.row.facility, name: h.row.facilityName, instruments: new Map(), sky: h.sky };
      const modes = f.instruments.get(h.row.instrument) || [];
      modes.push(h.row.mode);
      f.instruments.set(h.row.instrument, modes);
      byFac.set(h.row.facility, f);
    }
    return { line, rest_um: restUm(line), um, ghz: umToGhz(um), sky: atmosphere(um), facilities: [...byFac.values()] };
  });
}
