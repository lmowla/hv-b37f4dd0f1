// facilities.json helpers: provenance checks, the flat instrument/mode table, deadlines and periods.

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Problems with provenance or structure; an empty list means the registry is usable. */
export function checkRegistry(reg) {
  const out = [];
  const prov = (where, o) => {
    if (!o || typeof o !== 'object') { out.push(`${where}: missing`); return; }
    if (!o.source_url || !/^https?:\/\//.test(o.source_url)) out.push(`${where}: source_url missing`);
    if (!o.verified_on || !ISO_DAY.test(o.verified_on)) out.push(`${where}: verified_on missing`);
  };
  for (const [id, s] of Object.entries(reg.sites || {})) {
    prov(`site ${id}`, s);
    if (!(Math.abs(s.lat_deg) <= 90 && Math.abs(s.lon_deg) <= 180)) out.push(`site ${id}: bad lat/lon`);
    if (!s.tz) out.push(`site ${id}: tz missing`);
  }
  for (const id of reg.order || []) if (!reg.facilities[id]) out.push(`order lists unknown facility ${id}`);
  for (const [id, f] of Object.entries(reg.facilities || {})) {
    prov(`facility ${id}`, f);
    if (f.kind !== 'space') {
      if (!reg.sites[f.site]) out.push(`facility ${id}: unknown site ${f.site}`);
      prov(`facility ${id} pointing`, f.pointing);
      if (!Number.isFinite(f.pointing && f.pointing.min_alt_deg)) out.push(`facility ${id}: min_alt_deg missing`);
      for (const seg of (f.pointing && f.pointing.az_limits) || []) {
        if (![seg.az_from_deg, seg.az_to_deg, seg.min_alt_deg].every(Number.isFinite)) out.push(`facility ${id}: bad az limit`);
      }
    }
    for (const p of f.periods || []) if (!ISO_DAY.test(p.start) || (p.end && !ISO_DAY.test(p.end))) out.push(`facility ${id}: bad period ${p.label}`);
    (f.deadlines || []).forEach((d, i) => prov(`facility ${id} deadline ${i}`, d));
    (f.access || []).forEach((a, i) => { if (!a.source_url && !a.url) out.push(`facility ${id} access ${i}: no link`); });
  }
  for (const ins of reg.instruments || []) {
    prov(`instrument ${ins.id}`, ins);
    if (!reg.facilities[ins.facility]) out.push(`instrument ${ins.id}: unknown facility`);
    if (!ins.modes || !ins.modes.length) out.push(`instrument ${ins.id}: no modes`);
  }
  verifiedRules(reg, '', out);
  return out;
}

/**
 * Provenance rules over every object in the registry: `verified: false` needs `notes` saying why (what could not be
 * confirmed, or which secondary page it came from), and `verified: true` needs the `source_url` it was verified on.
 */
function verifiedRules(o, path, out) {
  if (Array.isArray(o)) {
    o.forEach((v, i) => verifiedRules(v, `${path}[${i}]`, out));
    return;
  }
  if (!o || typeof o !== 'object') return;
  const where = path || 'registry';
  if (o.verified === false && !(typeof o.notes === 'string' && o.notes.trim())) out.push(`${where}: verified false without notes`);
  if (o.verified === true && !(typeof o.source_url === 'string' && /^https?:\/\//.test(o.source_url))) out.push(`${where}: verified true without a source_url`);
  for (const [k, v] of Object.entries(o)) verifiedRules(v, path ? `${path}.${k}` : k, out);
}

/** One row per instrument mode, for the Instruments view and the coverage strip. */
export function instrumentRows(reg) {
  const rows = [];
  for (const ins of reg.instruments) {
    const fac = reg.facilities[ins.facility];
    for (const m of ins.modes) {
      rows.push({
        facility: ins.facility, facilityName: fac.name, kind: fac.kind, tier: fac.tier, instrument: ins.name,
        instrumentId: ins.id, mode: m.mode, tags: m.tags || [], wl_min_um: m.wl_min_um, wl_max_um: m.wl_max_um,
        R_min: m.R_min, R_max: m.R_max, fov: m.fov, ao: m.ao, notes: m.notes, offered: ins.offered,
        etc_url: ins.etc_url, manual_url: ins.manual_url, source_url: ins.source_url, verified_on: ins.verified_on,
        verified: ins.verified, freq_ghz: m.freq_ghz, band: m.band,
      });
    }
  }
  return rows;
}

/** Filter instrument rows by wavelength (microns), mode tag, facility, offered status and free text. */
export function filterRows(rows, { wl_um, mode, facility, offeredOnly, text } = {}) {
  const t = (text || '').trim().toLowerCase();
  return rows.filter((r) => {
    if (Number.isFinite(wl_um) && !(r.wl_min_um <= wl_um && r.wl_max_um >= wl_um)) return false;
    if (mode && !r.tags.includes(mode)) return false;
    if (facility && r.facility !== facility) return false;
    if (offeredOnly && r.offered.status !== 'offered') return false;
    if (t && !`${r.facilityName} ${r.instrument} ${r.mode} ${r.tags.join(' ')}`.toLowerCase().includes(t)) return false;
    return true;
  });
}

/** Deadlines on or after `today` (YYYY-MM-DD) sorted by date, then undated ones with an expected time. */
export function upcomingDeadlines(fac, today) {
  const all = fac.deadlines || [];
  const dated = all.filter((d) => d.date && d.date.length >= 7 && d.date >= today.slice(0, d.date.length)).sort((a, b) => (a.date < b.date ? -1 : 1));
  const undated = all.filter((d) => !d.date && d.when && !/passed/i.test(d.label));
  return [...dated, ...undated];
}

const NOT_A_DEADLINE = /releas|meeting|committee|notification|review|start of|budget|pre-announcement|notice|white paper|historical|passed|phase ii|student observing/i;
const ROLLING = /discretionary|\bddt?\b|poor weather|any time|rolling/i;

/**
 * The next proposal deadline: dated entries on or after `today` first, then expected ones with only a rough time,
 * then announced-but-undated calls; releases, meetings, Phase II and other non-deadlines are skipped, and rolling
 * routes (DD, DDT, poor weather) are used only when nothing else is listed.
 */
export function nextDeadline(fac, today) {
  const all = (fac.deadlines || []).filter((d) => !NOT_A_DEADLINE.test(d.label));
  const dated = all.filter((d) => d.date && d.date >= today.slice(0, d.date.length)).sort((a, b) => (a.date < b.date ? -1 : 1));
  const rough = all.filter((d) => !d.date && d.when);
  const undated = all.filter((d) => !d.date && !d.when);
  const ordered = [...dated, ...rough, ...undated];
  const isRolling = (d) => ROLLING.test(`${d.label} ${d.when || ''} ${d.time || ''}`);
  return ordered.find((d) => !isRolling(d)) || ordered[0] || null;
}

/** The semester or cycle containing `day` (YYYY-MM-DD), or null. */
export function periodAt(fac, day) {
  return (fac.periods || []).find((p) => p.start <= day && (!p.end || p.end >= day)) || null;
}

/** Periods that start after `day`. */
export function periodsAfter(fac, day) {
  return (fac.periods || []).filter((p) => p.start > day);
}
