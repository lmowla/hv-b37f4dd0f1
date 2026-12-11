// Formatting for the Observe window: times in a site's zone, dates, hours, angles. No DOM.

const cache = new Map();
function dtf(tz, opts, locale = 'en-GB') {
  const key = `${locale}|${tz}|${JSON.stringify(opts)}`;
  let f = cache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { timeZone: tz, ...opts });
    cache.set(key, f);
  }
  return f;
}

/** 'HH:MM' of an instant in an IANA zone (default UTC), rounded to the nearest minute (not truncated). */
export function hm(date, tz = 'UTC') {
  const t = new Date(Math.round(date.getTime() / 60e3) * 60e3);
  const p = Object.fromEntries(dtf(tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(t).map((x) => [x.type, x.value]));
  return `${p.hour}:${p.minute}`;
}

/** Calendar date 'YYYY-MM-DD' of an instant in an IANA zone (default UTC). */
export function ymd(date, tz = 'UTC') {
  const p = Object.fromEntries(dtf(tz, { year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(date).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Short zone name at an instant ('HST', 'GMT-3'). */
export function tzName(tz, date = new Date()) {
  const part = dtf(tz, { timeZoneName: 'short', hour: '2-digit' }, 'en-US').formatToParts(date).find((x) => x.type === 'timeZoneName');
  return part ? part.value : tz;
}

/** Sidereal hours (any real) as 'HH:MM', wrapped into 0-24 h. */
export function lstHM(hours) {
  let m = Math.round((((hours % 24) + 24) % 24) * 60);
  if (m === 1440) m = 0;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Hours with one decimal and a unit: '3.2 h'; zero is '0 h'. */
export function hours(h) {
  if (!Number.isFinite(h)) return '-';
  return h === 0 ? '0 h' : `${h.toFixed(1)} h`;
}

/** Whole hours for totals: '312 h'. */
export function hoursInt(h) {
  return Number.isFinite(h) ? `${Math.round(h).toLocaleString('en-US')} h` : '-';
}

/** Degrees with a given number of decimals: '33.3°'. */
export function deg(x, d = 1) {
  return Number.isFinite(x) ? `${x.toFixed(d)}°` : '-';
}

/** Airmass to two decimals, or '-' below the horizon. */
export function am(x) {
  return Number.isFinite(x) && x > 0 && x < 100 ? x.toFixed(2) : '-';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 'YYYY-MM-DD' -> '14 Mar 2027'. */
export function niceDate(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  if (!y || !m) return String(s);
  return d ? `${d} ${MONTHS[m - 1]} ${y}` : `${MONTHS[m - 1]} ${y}`;
}

/** Month label for an axis tick: 'Jan' or 'Jan 2027' when `withYear`. */
export function monthLabel(y, m, withYear = false) {
  return withYear ? `${MONTHS[m]} ${y}` : MONTHS[m];
}

/** Date range 'YYYY-MM-DD' pair as '3 Feb - 14 Mar 2027' (years shown when they differ). */
export function dateRange(a, b) {
  const [ya] = a.split('-');
  const [yb] = b.split('-');
  if (a === b) return niceDate(a);
  const left = niceDate(a);
  return ya === yb ? `${left.replace(` ${ya}`, '')} – ${niceDate(b)}` : `${left} – ${niceDate(b)}`;
}

/** Days between two 'YYYY-MM-DD' dates (b - a). */
export function daysBetween(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400e3);
}

/**
 * Whether the main view leaves a telescope's lane out: its status is "not observable" (the target never comes
 * within its limits in the planning horizon, or is outside its pointing constraints). Surveys without data
 * ("No data") and telescopes with data keep their lanes.
 */
export function isHiddenLane(s) {
  return !!s && s.status === 'off' && !(s.v && s.v.survey);
}
