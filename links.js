'use strict';
/* Links between the e-hive pages, shared by the explorer (app.js) and the sky map (sky/main.js): a classic
   script, so its functions are globals for both. Object ids stay strings throughout: Euclid ids exceed 2^53,
   beyond what a JS number holds. */

// ---------- Observe link: opens the follow-up planner (observe.html) on one target ----------
// URL contract: section 2 of the follow-up tool's design spec (2026-12-10), which lives in the e-hive
// repository, not on this site.
function observeUrl({ra, dec, name, id, z, zkind, mags, src, zsrc}) {
  const q = new URLSearchParams({ra: ra.toFixed(6), dec: dec.toFixed(6)});
  if (name) q.set('name', name);
  if (id != null) q.set('id', String(id));
  const hasZ = z != null && Number.isFinite(z);
  if (hasZ) q.set('z', String(z));
  q.set('zkind', hasZ ? zkind : 'none');
  const m = Object.entries(mags || {}).filter(([, v]) => v != null && Number.isFinite(v));
  if (m.length) q.set('mags', m.map(([band, v]) => `${band}:${v.toFixed(2)}`).join(','));
  q.set('src', src);
  if (zsrc != null && Number.isFinite(zsrc)) q.set('zsrc', String(zsrc));
  return `observe.html?${q}`;
}

// ---------- Show on sky: the sky map (sky.html) centred on one object, its popup open ----------
// URL contract (viz/README.md, "Sky map"): sky.html?ra=<deg>&dec=<deg>&zoom=<n>[&id=<id>][&layer=<key>].
// Zoom n shows 0.05 x 2^(10 - n) arcsec per screen pixel: 10 is the VIS HiPS's own pixel, and each step
// in is twice as close. 11 frames a galaxy or a lens (a 20-arcsec stamp is 800 px across).
const SKY_ZOOM_OBJECT = 11;
function skyUrl({ra, dec, id, zoom = SKY_ZOOM_OBJECT, layer}) {
  const q = new URLSearchParams({ra: ra.toFixed(7), dec: dec.toFixed(7), zoom: String(zoom)});
  if (id != null) q.set('id', String(id));
  if (layer) q.set('layer', layer);
  return `sky.html?${q}`;
}

// ---------- the explorer on one object: index.html#id=<id> selects it (UMAP) or opens its panel (lens) ----------
const explorerUrl = (id) => `index.html#${new URLSearchParams({id: String(id)})}`;
