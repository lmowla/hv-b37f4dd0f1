// Coordinate parsing (decimal degrees or sexagesimal) and name resolution through CDS Sesame, which sends
// Access-Control-Allow-Origin: * (tested 2026-12-10), so the page can call it directly.

const SESAME = 'https://cds.unistra.fr/cgi-bin/nph-sesame/-ox/SNV?';

function sexa(parts, sign) {
  const [a, b = 0, c = 0] = parts.map(Number);
  if (![a, b, c].every(Number.isFinite) || b < 0 || b >= 60 || c < 0 || c >= 60) return NaN;
  return sign * (Math.abs(a) + b / 60 + c / 3600);
}

/** Parse "150.1 2.2", "150.1, -2.2", "10:00:28.6 +02:12:21", "10h00m28.6s -02d12m21s" or "03 44 30.2 -29 20 01.8". */
export function parseCoords(text) {
  if (!text) return null;
  const s = text.trim().replace(/[hdm′″'"°]/gi, ' ').replace(/s(?=\s|$)/gi, ' ').replace(/,/g, ' ').replace(/:/g, ' ');
  const tok = s.split(/\s+/).filter(Boolean);
  if (!tok.every((t) => /^[+-]?\d+(\.\d+)?$/.test(t))) return null;
  let ra;
  let dec;
  if (tok.length === 2 && !/[:hHdD]/.test(text)) {
    ra = Number(tok[0]);
    dec = Number(tok[1]);
  } else if (tok.length === 6 || tok.length === 4) {
    const n = tok.length / 2;
    const raParts = tok.slice(0, n);
    const decParts = tok.slice(n);
    const decSign = decParts[0].startsWith('-') ? -1 : 1;
    ra = sexa(raParts, 1) * 15;
    dec = sexa(decParts.map((p, i) => (i === 0 ? p.replace(/^[+-]/, '') : p)), decSign);
  } else {
    return null;
  }
  if (!Number.isFinite(ra) || !Number.isFinite(dec) || dec < -90 || dec > 90 || ra < 0 || ra >= 360) return null;
  return { ra, dec };
}

function pad(n, w, d = 0) {
  const s = n.toFixed(d);
  const [i, f] = s.split('.');
  return i.padStart(w, '0') + (f !== undefined ? '.' + f : '');
}

export function formatRa(raDeg) {
  let t = (((raDeg % 360) + 360) % 360) / 15;
  let h = Math.floor(t);
  let m = Math.floor((t - h) * 60);
  let sec = Number(((t - h - m / 60) * 3600).toFixed(2));
  if (sec >= 60) { sec -= 60; m += 1; }
  if (m >= 60) { m -= 60; h = (h + 1) % 24; }
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(sec, 2, 2)}`;
}

export function formatDec(decDeg) {
  const sign = decDeg < 0 ? '-' : '+';
  const a = Math.abs(decDeg);
  let d = Math.floor(a);
  let m = Math.floor((a - d) * 60);
  let sec = Number(((a - d - m / 60) * 3600).toFixed(1));
  if (sec >= 60) { sec -= 60; m += 1; }
  if (m >= 60) { m -= 60; d += 1; }
  return `${sign}${pad(d, 2)}:${pad(m, 2)}:${pad(sec, 2, 1)}`;
}

/** Resolve an object name with CDS Sesame (SIMBAD, NED, VizieR). Returns {ra, dec, resolver} or null. */
export async function resolveName(name, { fetch: f = globalThis.fetch, timeoutMs = 15000 } = {}) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  try {
    const r = await f(SESAME + encodeURIComponent(name.trim()), ctl ? { signal: ctl.signal } : {});
    if (!r.ok) return null;
    const xml = await r.text();
    const ra = xml.match(/<jradeg>\s*([-+\d.eE]+)\s*<\/jradeg>/);
    const dec = xml.match(/<jdedeg>\s*([-+\d.eE]+)\s*<\/jdedeg>/);
    if (!ra || !dec) return null;
    const res = xml.match(/<Resolver name="([^"]+)"/);
    const resolver = res ? res[1].replace(/^\w+=/, '').replace(/\s*\(.*$/, '').trim() || 'Sesame' : 'Sesame';
    return { ra: Number(ra[1]), dec: Number(dec[1]), resolver };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
