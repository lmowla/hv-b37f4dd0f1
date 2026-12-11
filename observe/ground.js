// Ground-based observability: pointing limits, night events, nightly altitude curve, usable-hours strip.
import {
  placeOfDate, horizontal, lastDeg, nextCrossing, airmass, altForAirmass, moonInfo, moonIllumination,
  sunOfDate, SIDEREAL_RATE,
} from './astro.js';

const HOUR = 3600e3;
const DAY = 86400e3;

export const isoDate = (d) => d.toISOString().slice(0, 10);

function inAz(az, a0, a1) {
  return a0 <= a1 ? az >= a0 && az <= a1 : az >= a0 || az <= a1;
}

/** Lowest pointable altitude (deg) at azimuth `az` (north = 0, east = 90) under a facility's pointing block. */
export function minAltAt(pointing, az) {
  let m = (pointing && pointing.min_alt_deg) ?? 0;
  for (const seg of (pointing && pointing.az_limits) || []) {
    if (inAz(az, seg.az_from_deg, seg.az_to_deg)) m = Math.max(m, seg.min_alt_deg);
  }
  return m;
}

/** UTC instant of local mean noon (12:00 - longitude/15 h) on a calendar date 'YYYY-MM-DD'. */
export function localNoon(dateStr, lonDeg) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12) - (lonDeg / 15) * HOUR);
}

const tzFormats = new Map();
/** Offset of an IANA time zone from UTC at an instant, in minutes (Honolulu -600). */
export function tzOffsetMinutes(tz, date) {
  let fmt = tzFormats.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    tzFormats.set(tz, fmt);
  }
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

const EVENTS = [
  ['sunset', 'Sun', -1, -0.8333], ['civil_dusk', 'Sun', -1, -6], ['nautical_dusk', 'Sun', -1, -12],
  ['astro_dusk', 'Sun', -1, -18], ['astro_dawn', 'Sun', 1, -18], ['nautical_dawn', 'Sun', 1, -12],
  ['civil_dawn', 'Sun', 1, -6], ['sunrise', 'Sun', 1, -0.8333], ['moonrise', 'Moon', 1, -0.8333],
  ['moonset', 'Moon', -1, -0.8333],
];

/**
 * Sun and Moon events of the night that starts on `dateStr` (local mean noon to the next local mean noon):
 * the next crossing after local noon of each altitude. Rise/set use -0.833 deg (refraction + semidiameter).
 */
export function nightEvents(site, dateStr) {
  const t0 = localNoon(dateStr, site.lon_deg);
  const t1 = new Date(t0.getTime() + DAY);
  const out = { date: dateStr, t0, t1 };
  for (const [key, body, dir, alt] of EVENTS) {
    const t = nextCrossing(body, site, t0, dir, alt, 1.05);
    out[key] = t && t < t1 ? t : null;
  }
  return out;
}

/**
 * The night in progress or coming next at a site: its local calendar date, or the previous date before local
 * noon (so 05:00 on the 11th belongs to the night of the 10th).
 */
export function currentNightDate(site, now = new Date()) {
  const local = new Date(now.getTime() + tzOffsetMinutes(site.tz, now) * 60e3);
  if (local.getUTCHours() < 12) local.setUTCDate(local.getUTCDate() - 1);
  return isoDate(local);
}

/**
 * Target, Moon and LST samples across one night (sunset - 1 h to sunrise + 1 h), or with `fullDay` from local
 * mean noon to the next (for facilities that observe in daytime, such as ALMA).
 */
export function nightCurve(target, site, dateStr, stepMin = 5, { fullDay = false } = {}) {
  const ev = nightEvents(site, dateStr);
  let a = ev.sunset ? ev.sunset.getTime() - HOUR : ev.t0.getTime() + 4 * HOUR;
  let b = ev.sunrise ? ev.sunrise.getTime() + HOUR : ev.t1.getTime() - 4 * HOUR;
  if (fullDay) [a, b] = [ev.t0.getTime(), ev.t1.getTime()];
  const mid = new Date((a + b) / 2);
  const p = placeOfDate(target.ra, target.dec, mid);
  const samples = [];
  for (let t = a; t <= b + 1; t += stepMin * 60e3) {
    const d = new Date(t);
    const lst = lastDeg(d, site.lon_deg);
    const h = horizontal(p.ra, p.dec, site.lat_deg, lst);
    const m = moonInfo(target.ra, target.dec, site, d);
    const sun = sunOfDate(d);
    const sunAlt = horizontal(sun.ra, sun.dec, site.lat_deg, lst).alt;
    samples.push({
      t: d, alt: h.alt, az: h.az, airmass: airmass(h.alt), lst: lst / 15, moonAlt: m.alt, moonSep: m.sep, sunAlt,
    });
  }
  const mm = moonInfo(target.ra, target.dec, site, mid);
  return { events: ev, samples, mid, stepMin, tz: site.tz, moon: { illum: mm.illum, sep: mm.sep, altAtMid: mm.alt } };
}

/**
 * Usable samples of a night curve under the same rules as usableStrip: Sun below the darkness limit (any time
 * for facilities with night.count_daytime), target above the azimuth-dependent pointing limit, below
 * max_alt_deg, and at airmass <= airmassLimit. `night` marks night (by Sun altitude, or by local clock for ALMA).
 * Returns per-sample flags and limits, contiguous runs, and hours (samples x step).
 */
export function curveUsable(curve, facility, { airmassLimit = 2, sunAltDeg, tz } = {}) {
  const night = facility.night || { type: 'sun_alt', usable_sun_alt_deg: -18 };
  const sunLim = sunAltDeg ?? night.usable_sun_alt_deg ?? -18;
  const countDay = !!night.count_daytime;
  const clock = night.type === 'local_clock';
  const [ns, ne] = clock ? [hm(night.night_start), hm(night.night_end)] : [0, 0];
  const pt = facility.pointing || {};
  const maxAlt = pt.max_alt_deg ?? 90;
  const altAm = altForAirmass(airmassLimit);
  const flags = [], nightFlags = [], limits = [];
  for (const s of curve.samples) {
    let isNight;
    if (clock) {
      const local = (((s.t.getTime() / 60000 + tzOffsetMinutes(tz || curve.tz, s.t)) % 1440) + 1440) % 1440;
      isNight = ns > ne ? local >= ns || local < ne : local >= ns && local < ne;
    } else {
      isNight = s.sunAlt < sunLim;
    }
    const lim = minAltAt(pt, s.az);
    limits.push(lim);
    nightFlags.push(isNight);
    flags.push((countDay || isNight) && s.alt >= Math.max(lim, altAm) && s.alt <= maxAlt);
  }
  const step = (curve.stepMin || 5) / 60;
  const runs = [];
  flags.forEach((f, i) => {
    if (f && (i === 0 || !flags[i - 1])) runs.push({ start: curve.samples[i].t, end: curve.samples[i].t });
    if (f) runs[runs.length - 1].end = curve.samples[i].t;
  });
  return {
    flags, nightFlags, limits, runs, airmassAlt: altAm, maxAlt,
    hours: flags.filter(Boolean).length * step,
    nightHours: flags.filter((f, i) => f && nightFlags[i]).length * step,
  };
}

/**
 * Usable hours per night for `nights` nights from `start` ('YYYY-MM-DD').
 * Optical/IR: Sun below `sunAltDeg` (default the facility's usable_sun_alt_deg, -18), target above the
 * azimuth-dependent pointing limit, below max_alt_deg (zenith blind spot), and at airmass <= airmassLimit.
 * Facilities with night.count_daytime (ALMA, sub-mm) count day and night; night.type 'local_clock' marks
 * night by local clock time (ALMA: 19:00-07:00). Shutdown dates give zero.
 * Each night is sampled at the mid-points of `stepMin` steps from local mean noon to the next.
 */
export function usableStrip(target, facility, site, opts = {}) {
  const { start, nights = 548, airmassLimit = 2, stepMin = 5 } = opts;
  const night = facility.night || { type: 'sun_alt', usable_sun_alt_deg: -18 };
  const sunLim = opts.sunAltDeg ?? night.usable_sun_alt_deg ?? -18;
  const countDay = !!night.count_daytime;
  const clock = night.type === 'local_clock';
  const [ns, ne] = clock ? [hm(night.night_start), hm(night.night_end)] : [0, 0];
  const altAm = altForAirmass(airmassLimit);
  const pt = facility.pointing || {};
  const maxAlt = pt.max_alt_deg ?? 90;
  const limTable = new Float64Array(361);
  for (let az = 0; az <= 360; az++) limTable[az] = Math.max(minAltAt(pt, az % 360), altAm);
  const shutdowns = (facility.shutdowns || []).map((s) => [s.start, s.end]);
  const N = Math.round((24 * 60) / stepMin);
  const t0first = localNoon(start, site.lon_deg).getTime();
  const [y, m, d] = start.split('-').map(Number);
  const out = [];
  let sunA = sunOfDate(new Date(t0first));
  for (let k = 0; k < nights; k++) {
    const dateStr = isoDate(new Date(Date.UTC(y, m - 1, d + k)));
    const t0 = t0first + k * DAY;
    const sunB = sunOfDate(new Date(t0 + DAY));
    let dra = sunB.ra - sunA.ra;
    if (dra < -180) dra += 360;
    if (dra > 180) dra -= 360;
    const ddec = sunB.dec - sunA.dec;
    const p = placeOfDate(target.ra, target.dec, new Date(t0 + DAY / 2));
    const lst0 = lastDeg(new Date(t0), site.lon_deg);
    const off = clock ? tzOffsetMinutes(site.tz, new Date(t0)) : 0;
    let usable = 0, dark = 0, nightPart = 0;
    for (let i = 0; i < N; i++) {
      const f = (i + 0.5) / N;
      const lst = lst0 + 360 * SIDEREAL_RATE * f;
      let isNight;
      if (clock) {
        const local = ((((t0 + f * DAY) / 60000 + off) % 1440) + 1440) % 1440;
        isNight = ns > ne ? local >= ns || local < ne : local >= ns && local < ne;
      } else {
        isNight = horizontal(sunA.ra + dra * f, sunA.dec + ddec * f, site.lat_deg, lst).alt < sunLim;
      }
      if (isNight) dark += 1;
      if (!countDay && !isNight) continue;
      const h = horizontal(p.ra, p.dec, site.lat_deg, lst);
      if (h.alt > maxAlt || h.alt < limTable[Math.round(h.az)]) continue;
      usable += 1;
      if (isNight) nightPart += 1;
    }
    const shut = shutdowns.some(([a, b]) => dateStr >= a && dateStr <= b);
    const toH = (n) => (shut ? 0 : (n * stepMin) / 60);
    out.push({
      date: dateStr, dark_h: (dark * stepMin) / 60, usable_h: toH(usable), night_h: toH(nightPart),
      shutdown: shut, moon_illum: moonIllumination(new Date(t0 + DAY / 2)),
    });
    sunA = sunB;
  }
  return out;
}

function hm(s) {
  const [h, m] = String(s).split(':').map(Number);
  return h * 60 + (m || 0);
}

/** Hours per period (semester or cycle) that the strip covers; `complete` is false if the strip ends early. */
export function periodTotals(strip, periods) {
  if (!strip.length) return [];
  const first = strip[0].date;
  const last = strip[strip.length - 1].date;
  return (periods || []).filter((p) => (!p.end || p.end >= first) && p.start <= last).map((p) => {
    const rows = strip.filter((n) => n.date >= p.start && (!p.end || n.date <= p.end));
    return {
      label: p.label, kind: p.kind, start: p.start, end: p.end,
      usable_h: rows.reduce((s, n) => s + n.usable_h, 0),
      night_h: rows.reduce((s, n) => s + n.night_h, 0),
      nights: rows.filter((n) => n.usable_h >= 0.5).length,
      complete: p.start >= first && !!p.end && p.end <= last,
    };
  });
}

/** Runs of consecutive nights with at least `minHours` usable hours. */
export function stripWindows(strip, minHours = 1) {
  const out = [];
  let cur = null;
  for (const n of strip) {
    if (n.usable_h >= minHours) {
      if (!cur) cur = { start: n.date, end: n.date, nights: 0, total_h: 0, peak_h: 0 };
      cur.end = n.date;
      cur.nights += 1;
      cur.total_h += n.usable_h;
      cur.peak_h = Math.max(cur.peak_h, n.usable_h);
    } else if (cur) {
      out.push(cur);
      cur = null;
    }
  }
  if (cur) out.push(cur);
  return out;
}
