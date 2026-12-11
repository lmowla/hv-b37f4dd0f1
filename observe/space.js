// Space observatories: JWST field-of-regard windows and HST Sun-angle windows (daily resolution).
import { sunUnitVector, unitVector, eclipticLatitude, R2D } from './astro.js';

const DAY = 86400e3;
const sunCache = new Map();

/** Geocentric Sun unit vectors at 00:00 UT on `days` consecutive days from `start`. */
function sunVectors(start, days) {
  const key = `${start.toISOString()}|${days}`;
  let v = sunCache.get(key);
  if (!v) {
    v = Array.from({ length: days }, (_, i) => sunUnitVector(new Date(start.getTime() + i * DAY)));
    sunCache.set(key, v);
  }
  return v;
}

function elongations(target, start, days) {
  const u = unitVector(target.ra, target.dec);
  return sunVectors(start, days).map((s) => {
    const c = u[0] * s[0] + u[1] * s[1] + u[2] * s[2];
    return Math.acos(Math.max(-1, Math.min(1, c))) * R2D;
  });
}

function runs(flags, start) {
  const out = [];
  let a = -1;
  flags.forEach((f, i) => {
    if (f && a < 0) a = i;
    if (!f && a >= 0) { out.push([a, i - 1]); a = -1; }
  });
  if (a >= 0) out.push([a, flags.length - 1]);
  return out.map(([i, j]) => ({ start: new Date(start.getTime() + i * DAY), end: new Date(start.getTime() + j * DAY), days: j - i + 1 }));
}

/**
 * JWST: the target is schedulable on days when its solar elongation is within [elong_min_deg, elong_max_deg]
 * (85-135 deg, JDox field of regard). CVZ when |ecliptic latitude| > cvz_ecl_lat_deg.
 */
export function jwstWindows(target, vis, { start, days = 1096 }) {
  const e = elongations(target, start, days);
  const inFor = e.map((x) => x >= vis.elong_min_deg && x <= vis.elong_max_deg);
  const beta = eclipticLatitude(target.ra, target.dec);
  return {
    cvz: Math.abs(beta) > (vis.cvz_ecl_lat_deg ?? 85), ecl_lat: beta, elongation: e,
    windows: runs(inFor, start), days_in_for: inFor.filter(Boolean).length, start, days,
  };
}

/**
 * HST: days when the Sun angle is at least the published reduced-gyro-mode limit (necessary, not sufficient:
 * only ~40-50% of the sky is accessible on a given day; confirm with APT's Visit Planner).
 * `windows` use sun_min_deg; `windows_conservative` use sun_min_conservative_deg.
 */
export function hstWindows(target, vis, { start, days = 1096 }) {
  const e = elongations(target, start, days);
  return {
    sun_angle: e, start, days,
    windows: runs(e.map((x) => x >= vis.sun_min_deg), start),
    windows_conservative: runs(e.map((x) => x >= vis.sun_min_conservative_deg), start),
  };
}

/** Days per calendar year (from `start`) inside windows. */
export function daysPerYear(windows, start, years = 3) {
  return Array.from({ length: years }, (_, y) => {
    const a = new Date(Date.UTC(start.getUTCFullYear() + y, start.getUTCMonth(), start.getUTCDate()));
    const b = new Date(Date.UTC(start.getUTCFullYear() + y + 1, start.getUTCMonth(), start.getUTCDate()));
    let n = 0;
    for (const w of windows) {
      const s = Math.max(w.start.getTime(), a.getTime());
      const e = Math.min(w.end.getTime() + DAY, b.getTime());
      if (e > s) n += Math.round((e - s) / DAY);
    }
    return n;
  });
}
