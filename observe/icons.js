// Small line icons for the planner, drawn for this page (no icon set, no logos). One 24 px grid, a 1.5 px outline in
// the line colour (--icon-line), round joins and caps, and a few flat fills from the palette:
//   f-t terracotta, f-s sage, f-o ochre, f-g greige, f-k near-black. The CSS gives the colours (observe.css, .icon).
// Every icon is decorative and sits beside its text label, so each is aria-hidden.
const NS = 'http://www.w3.org/2000/svg';

// [tag, attributes] lists; class "f-*" sets the fill, otherwise the shape is outline only.
const P = (d, cls) => ['path', { d, class: cls }];
const R = (x, y, width, height, cls, rx = 0) => ['rect', { x, y, width, height, rx, class: cls }];
const C = (cx, cy, r, cls) => ['circle', { cx, cy, r, class: cls }];

const dome = (x, w, cls) => [P(`M${x} 14a${w / 2} ${w / 2} 0 0 1 ${w} 0Z`, cls), R(x, 14, w, 6, null), P(`M${x + w / 2} ${14 - w / 2 + 0.5}V14`)];
const gemini = () => [P('M4 13a8 8 0 0 1 16 0Z', 'f-g'), R(9.75, 5.3, 4.5, 7.7, 'f-k', 0.5), R(4, 13, 16, 7, null), P('M2 20H22')];

export const ICONS = {
  // telescopes
  jwst: [P('M12 2.5l5 2.9v5.8l-5 2.9-5-2.9V5.4z', 'f-o'), P('M12 2.5v11.6M7 5.4l10 5.8M17 5.4L7 11.2'), P('M12 14.1V16'),
    P('M3 16h18l-2.5 2.2H5.5z', 'f-g'), P('M5.5 18.2h13L16.5 20.5h-9z', 'f-g')],
  hst: [R(8.5, 5, 7, 14, 'f-g', 1), P('M8.5 5L5 2.5'), P('M8.5 15.5h7'), R(1.5, 8.5, 4.5, 7, 'f-t', 0.5), R(18, 8.5, 4.5, 7, 'f-t', 0.5),
    P('M6 12h2.5M15.5 12H18'), P('M10.5 19v2h3v-2')],
  euclid: [R(9, 2.5, 6, 10, 'f-g', 1), P('M9 5h6'), R(5, 12.5, 14, 5, 'f-o', 0.5), P('M3 20.5h18l-2-3H5z', 'f-t'), P('M12 12.5v5')],
  alma: [P('M2.5 8.5Q8.5 17 14.5 8.5z', 'f-g'), P('M8.5 8.5V4'), C(8.5, 3.5, 0.6, 'f-k'), P('M8.5 12.6l-2 7.4h4z'),
    P('M13.5 13.5q4.2 5.5 8.4 0z', 'f-g'), P('M17.7 16.2l-1.4 4h2.8z'), P('M1.5 21h21')],
  keck1: [...dome(1.5, 10, 'f-t'), ...dome(12.5, 10, 'f-g'), P('M1 20h22')],
  keck2: [...dome(1.5, 10, 'f-g'), ...dome(12.5, 10, 'f-t'), P('M1 20h22')],
  gemini_north: [...gemini(), P('M20 1.5l2.2 3.6h-4.4z', 'f-o')],
  gemini_south: [...gemini(), P('M17.8 1.5h4.4L20 5.1z', 'f-o')],
  dome: [P('M6 13a6 6 0 0 1 12 0Z', 'f-g'), P('M12 7.5V13'), R(6, 13, 12, 7, null), P('M3 20h18')],
  dish: [P('M3 9Q11 19 19 9z', 'f-g'), P('M11 9V4'), C(11, 3.5, 0.6, 'f-k'), P('M11 14l-2.5 6.5h5z'), P('M2 21h20')],
  // sections and tabs
  overview: [R(3, 4.5, 10, 3, 'f-t', 1), R(8, 10.5, 13, 3, 'f-s', 1), R(5, 16.5, 9, 3, 'f-g', 1), P('M2.5 2.5v19')],
  visibility: [P('M2 19h20'), P('M4 19Q12 2 20 19'), C(12, 10.5, 1.8, 'f-o')],
  data: [R(3, 4, 18, 5, 'f-g', 1), R(4.5, 9, 15, 11, null, 1), P('M10 13h4')],
  instruments: [P('M12 4l8 14H4z', 'f-g'), P('M1.5 12.5l6.5-1'), P('M16 12l6.5-3M16.5 13l6 0.5M17 14l5 3.5')],
  ao: [P('M17 2.5l1.2 2.8 2.8 1.2-2.8 1.2L17 10.5l-1.2-2.8L13 6.5l2.8-1.2z', 'f-o'), P('M5 21L15.5 8'), P('M2.5 15q2.5-2 5 0t5 0')],
  proposals: [R(3, 5, 18, 16, null, 2), P('M3 10h18M8 3v4M16 3v4'), R(13, 13, 4, 4, 'f-t', 0.5)],
  sources: [P('M6 2.5h8l4 4v15H6z', 'f-g'), P('M14 2.5v4h4'), P('M9 11h6M9 14h6M9 17h4')],
  target: [C(12, 12, 7, null), C(12, 12, 2, 'f-t'), P('M12 2v4M12 18v4M2 12h4M18 12h4')],
  tonight: [P('M15 3.5a8.5 8.5 0 1 0 5.5 14.5A7 7 0 0 1 15 3.5z', 'f-o')],
  settings: [C(12, 12, 3, 'f-g'), P('M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1')],
};

/** Which icon a facility gets: its own where the page knows it, otherwise a generic dome or dish. */
export function facilityIcon(id, kind) {
  if (ICONS[id] && !['overview', 'visibility', 'data', 'instruments', 'ao', 'proposals', 'sources', 'target', 'tonight', 'settings'].includes(id)) return id;
  return kind === 'ground-mm' ? 'dish' : 'dome';
}

/** An inline SVG icon (aria-hidden), sized by CSS (.icon; .icon.big). */
export function icon(name, cls = '') {
  const root = document.createElementNS(NS, 'svg');
  root.setAttribute('viewBox', '0 0 24 24');
  root.setAttribute('class', `icon ${cls}`.trim());
  root.setAttribute('aria-hidden', 'true');
  root.setAttribute('focusable', 'false');
  for (const [tag, attrs] of ICONS[name] || []) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, v);
    root.appendChild(e);
  }
  return root;
}
