// Ephemerides for the Observe page, over the vendored Astronomy Engine.
// Conventions: targets are ICRS/J2000 degrees; altitudes are airless (no refraction), like astropy's default
// AltAz frame; azimuth runs from north through east; times are JavaScript Dates (UTC instants).
import A from './astro-lib.js';

export const D2R = Math.PI / 180;
export const R2D = 180 / Math.PI;
export const SIDEREAL_RATE = 1.00273790935;  // sidereal seconds per SI second
const observers = new WeakMap();

export function observerFor(site) {
  let o = observers.get(site);
  if (!o) {
    o = new A.Observer(site.lat_deg, site.lon_deg, site.elevation_m || 0);
    observers.set(site, o);
  }
  return o;
}

const wrap360 = (x) => ((x % 360) + 360) % 360;

function eqjVector(raDeg, decDeg, time) {
  return A.VectorFromSphere(new A.Spherical(decDeg, raDeg, 1), time);
}

/** Apparent place of date: precession + nutation of a J2000 position (aberration, < 21", is ignored). */
export function placeOfDate(raDeg, decDeg, date) {
  const time = A.MakeTime(date);
  const s = A.SphereFromVector(A.RotateVector(A.Rotation_EQJ_EQD(time), eqjVector(raDeg, decDeg, time)));
  return { ra: s.lon, dec: s.lat };
}

/** Local apparent sidereal time in degrees. */
export function lastDeg(date, lonDeg) {
  return wrap360(A.SiderealTime(date) * 15 + lonDeg);
}

/** Altitude and azimuth (degrees) from a place of date and the local apparent sidereal time. */
export function horizontal(raOfDate, decOfDate, latDeg, lastDegrees) {
  const H = (lastDegrees - raOfDate) * D2R;
  const d = decOfDate * D2R;
  const p = latDeg * D2R;
  const sinAlt = Math.sin(p) * Math.sin(d) + Math.cos(p) * Math.cos(d) * Math.cos(H);
  const alt = Math.asin(Math.max(-1, Math.min(1, sinAlt))) * R2D;
  const az = Math.atan2(-Math.cos(d) * Math.sin(H), Math.sin(d) * Math.cos(p) - Math.cos(d) * Math.cos(H) * Math.sin(p)) * R2D;
  return { alt, az: wrap360(az) };
}

/** Airless altitude/azimuth of a J2000 target at a site and instant. */
export function altAz(raDeg, decDeg, site, date) {
  const p = placeOfDate(raDeg, decDeg, date);
  return horizontal(p.ra, p.dec, site.lat_deg, lastDeg(date, site.lon_deg));
}

/** Airmass as sec z (plane-parallel); Infinity below the horizon. */
export function airmass(altDeg) {
  return altDeg > 0 ? 1 / Math.sin(altDeg * D2R) : Infinity;
}

/** Altitude (deg) at which the airmass equals `am` (sec z). */
export function altForAirmass(am) {
  return Math.asin(1 / am) * R2D;
}

/**
 * Next time after `start` at which the centre of the Sun or Moon crosses `altDeg` (airless; the Moon is
 * topocentric). direction +1 = rising, -1 = setting. Returns a Date or null if none within limitDays.
 */
export function nextCrossing(bodyName, site, start, direction, altDeg, limitDays = 2) {
  const t = A.SearchAltitude(A.Body[bodyName], observerFor(site), direction, start, limitDays, altDeg);
  return t ? t.date : null;
}

/** Geocentric angle between a J2000 target and the Sun (degrees). JWST and HST see the same Sun direction to < 0.3 deg. */
export function sunElongation(raDeg, decDeg, date) {
  const time = A.MakeTime(date);
  return A.AngleBetween(eqjVector(raDeg, decDeg, time), A.GeoVector(A.Body.Sun, time, true));
}

/** Sun's geocentric J2000 unit vector components, for fast batch elongations. */
export function sunUnitVector(date) {
  const v = A.GeoVector(A.Body.Sun, A.MakeTime(date), true);
  const r = Math.hypot(v.x, v.y, v.z);
  return [v.x / r, v.y / r, v.z / r];
}

/** Unit vector of a J2000 position. */
export function unitVector(raDeg, decDeg) {
  const a = raDeg * D2R, d = decDeg * D2R;
  return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), Math.sin(d)];
}

/** J2000 mean ecliptic latitude (degrees). */
export function eclipticLatitude(raDeg, decDeg) {
  const time = A.MakeTime(new Date(Date.UTC(2000, 0, 1, 12)));
  return A.SphereFromVector(A.RotateVector(A.Rotation_EQJ_ECL(), eqjVector(raDeg, decDeg, time))).lat;
}

/** Sun's apparent place of date (degrees), geocentric. */
export function sunOfDate(date) {
  const eq = A.Equator(A.Body.Sun, date, new A.Observer(0, 0, 0), true, true);
  return { ra: eq.ra * 15, dec: eq.dec };
}

/** Moon altitude (topocentric, airless), illuminated fraction and angular separation from the target. */
export function moonInfo(raDeg, decDeg, site, date) {
  const time = A.MakeTime(date);
  const obs = observerFor(site);
  const eq = A.Equator(A.Body.Moon, time, obs, true, true);
  const hor = A.Horizon(time, obs, eq.ra, eq.dec);
  const p = placeOfDate(raDeg, decDeg, date);
  const sep = A.AngleBetween(A.VectorFromSphere(new A.Spherical(p.dec, p.ra, 1), time),
    A.VectorFromSphere(new A.Spherical(eq.dec, eq.ra * 15, 1), time));
  return { alt: hor.altitude, az: hor.azimuth, illum: A.Illumination(A.Body.Moon, time).phase_fraction, sep };
}

/** Moon illuminated fraction only (cheap enough for one call per night). */
export function moonIllumination(date) {
  return A.Illumination(A.Body.Moon, A.MakeTime(date)).phase_fraction;
}
