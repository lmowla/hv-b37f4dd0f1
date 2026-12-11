# Observe: follow-up planner

`viz/observe.html` is a static page that tells you when and how a position can be followed up with JWST, HST,
Keck I/II, Gemini North/South and ALMA (plus, optionally, the other Maunakea telescopes): nightly altitude,
usable hours over 18 months, JWST/HST windows over 3 years, existing observations, redshifted-line coverage,
adaptive-optics guide stars, instruments, deadlines and access routes. It has no server and no build step;
everything is computed in the browser.

## Opening it

From the hive (or any app), link to:

```
observe.html?ra=<deg>&dec=<deg>&name=<label>&id=<id string>&z=<float>&zkind=<spec|phot|lens|none>
            &mags=<band:mag,...>&src=<app>[&zsrc=<source z>][&date=YYYY-MM-DD][&am=<airmass limit>]
```

| Parameter | Meaning |
|---|---|
| `ra`, `dec` | ICRS decimal degrees (required to plan; RA wraps into 0–360, Dec must be within ±90) |
| `name` | display label (≤ 120 characters) |
| `id` | catalogue id, kept as a **string** (Euclid ids exceed 2^53, so never pass them through a JS number) |
| `z`, `zkind` | redshift and its kind; `zkind=lens` marks a **deflector** redshift (the page says so and asks for a source z) |
| `zsrc` | source redshift for the line-coverage panel |
| `mags` | `band:mag` pairs, comma-separated, e.g. `VIS:21.1,Y:19.8` |
| `src` | the calling app; `src=hive` adds a link back to `index.html` |
| `date` | night of `YYYY-MM-DD` (default: tonight at Maunakea) |
| `am` | airmass limit, 1–5 (default 2) |

Bad values are reported on the page and ignored; they never throw. Without `ra`/`dec` the page opens with an
input box that takes decimal or sexagesimal coordinates or a name (resolved with CDS Sesame).
`#instruments` opens the Instruments view.

The page must be served over http(s) (module scripts do not load from `file://`):

```
python -m http.server 8765 --bind 127.0.0.1 -d viz    # then open http://127.0.0.1:8765/observe.html
```

## Files

| File | Role |
|---|---|
| `main.js` | page controller: URL contract, lookup box, panels |
| `charts.js` | SVG charts (nightly altitude, usable-hours strip, space windows) with crosshair tooltips |
| `astro.js`, `astro-lib.js` | ephemerides over the vendored Astronomy Engine |
| `ground.js` | night events, altitude curves, usable hours, semester totals, windows |
| `space.js` | JWST field-of-regard and HST Sun-angle windows |
| `registry.js` | `facilities.json` checks, instrument table, deadlines, periods |
| `params.js`, `resolver.js`, `fmt.js` | URL parsing, coordinates and Sesame, formatting |
| `archives.js`, `archive-data.js` | existing observations: the precomputed matrix (`../data/followup.json`, if present) and a live ESASky search; `archive-data.js` holds the queries, normalisation, grouping and verdicts (no DOM) |
| `coverage.js`, `lines.js` | wavelength coverage of every facility and the redshifted key lines; `lines.js` holds the line list (vacuum wavelengths, NIST and CDMS), the atmospheric windows and the coverage logic (no DOM) |
| `guidestars.js`, `ao.js` | AO guide stars: Gaia DR3 from GAVO's TAP service, each mode's limits from the registry, verdicts and a finder chart; `ao.js` holds the conversions and verdicts (no DOM) |
| `facilities.json` | facility registry: sites, pointing limits, night definitions, periods, deadlines, access, instruments. Every entry has `source_url` and `verified_on`; `verified: false` marks values that could not be confirmed or where sources conflict, and always comes with `notes` saying why; `verified: true` always names its `source_url` (`checkRegistry` enforces both) |
| `vendor/astronomy-engine/` | Astronomy Engine 2.1.19, MIT (unmodified; see `SOURCE.txt` for the checksum) |
| `tests/` | `node --test` unit tests against golden fixtures computed with astropy, astroplan and jwst_gtvt; `browser-checks.mjs` and `cdp.mjs`, the headless-Chrome checks |

## Tests

```
node --test viz/observe/tests/                       # JS unit tests (no npm dependencies)
conda run -n e-hive python -m ehive.followup.golden  # regenerate the golden fixtures
python3 -m http.server 8765 --bind 127.0.0.1 -d viz  # then, in another shell:
node viz/observe/tests/browser-checks.mjs http://127.0.0.1:8765/ [shots-dir] [scenarios]
```

`browser-checks.mjs` drives headless Chrome over the DevTools protocol (`cdp.mjs`, no dependencies; set `CHROME` to
the browser binary off macOS). It loads the page from URL parameters and from the lookup box, checks every panel,
tooltips, the Instruments view, a narrow screen and the hive integration, and in its `review` scenario answers every
archive request itself: ESASky tables that fail or return the 5,000-row cap, a precomputed target whose Gemini search
failed, a date change, the telescope picker, ids such as `constructor`, and the URL and source-z messages. Checks that
need a live service print SKIP when it cannot be reached. Screenshots and `results.json` go to the shots folder (a new
temporary folder by default); the script exits 1 if any check fails.

The golden fixtures are committed; a missing fixture fails its test rather than skipping it.

The fixtures compare against astropy (alt/az), astroplan (Sun and Moon events) and jwst_gtvt (JWST windows);
thresholds are declared in `src/ehive/followup/golden.py` before anything is computed. Two more fixtures tie the
page's logic to its Python twin in the batch: `fixtures/group_records.json` (grouping and distinct exposure counts,
`src/ehive/followup/archives.py`) and `fixtures/ao_cases.json` (guide-star verdicts, `src/ehive/followup/ao.py`).
Rewrite them with `EHIVE_REGEN_FIXTURES=1 conda run -n e-hive python -m pytest tests/test_followup_archives.py
tests/test_followup_ao.py` after changing either side.

## Precomputed matrix (`viz/data/followup.json`)

The page reads `viz/data/followup.json` for hive targets: existing data from MAST, KOA, the Gemini archive and
ALMA, observability, and Gaia guide-star verdicts. The file is gitignored like the rest of `viz/data/`. Deploy it
with `viz/`; if it is missing the page still works (it searches ESASky live), but the browser logs a 404 for it.
To regenerate it, from the repository root:

```
caffeinate -is conda run -n e-hive python scripts/build_followup_matrix.py --set sparkly          # 250 lenses, ~1 h the first time
caffeinate -is conda run -n e-hive python scripts/build_followup_matrix.py --set umap --grid 0.02 # 5,000 UMAP points, ~9 min
```

Each run writes `followup_<set>.json`, `followup_matrix_<set>.parquet` and `status_<set>.json` under
`$EUCLID_DATA/tests/followup/`, then merges every set built so far into `viz/data/followup.json` (about 2 MB for
both sets; it warns when the sets were built on different days). The flag logic is in
`src/ehive/followup/matrix.py` and inside the file itself (`flag_logic`).

Archive replies and Gaia searches are cached under `$EUCLID_DATA/tests/followup/cache/`, one file per query. Each
file records what it answers (archive, code version, position or region and, for a region, a fingerprint of the
target set) and when it was fetched; a file that does not match the query, cannot be read or is older than
`--max-age-days` (30) is queried again, and failed queries are never cached. `--refresh` ignores the cache. A
transient error (timeout, lost connection, HTTP 429 or 5xx) is retried after 2, 4 and 8 s; a TAP reply that reaches
its row limit is a failure, never a short answer (an empty reply is an empty answer, although KOA marks every empty
reply as an overflow). Whether an observation is public is decided when the matrix is assembled, from its release
date and the archive's own flag, so a cached reply does not go stale on that.
`status_<set>.json` and the file's `sets.<set>.archives` say, per archive, how many replies were queried in this
run and how many came from the cache, and the oldest and newest fetch (`as_of_utc`, `newest_utc`); the page shows
these dates ("MAST, as of …").

## Network services the page uses

All are queried from the browser, so each must send CORS headers; each was tested from headless Chrome on
2026-12-10/11. Everything else (MAST, KOA, the Gemini archive, the ALMA archive, IRSA, the Euclid archive,
ESA's Gaia archive, CADC, SIMBAD TAP) refuses cross-origin requests, so the page links to those instead and the
batch (`scripts/build_followup_matrix.py`) queries them from Python.

| Service | Used for |
|---|---|
| CDS Sesame | names to coordinates |
| ESASky TAP (`sky.esa.int/esasky-tap`) | live footprint search: JWST, HST, ALMA, Euclid |
| GAVO TAP (`dc.zah.uni-heidelberg.de/tap`), `gaia.dr3lite` | Gaia DR3 guide stars |

ESASky's copies of some missions lag. The page states the newest observation it holds per mission
(`ESASKY_COVERAGE` in `archive-data.js`): JWST nearly current, HST to December 2022, ALMA to data released in April
2025, Euclid Q1 only, as measured on 2026-12-10/11. To re-measure, query the newest `start_time` (JWST, HST) or
release date (ALMA) in each table listed in `esaskyQueries`, and update the dates in `ESASKY_COVERAGE`.

The Gemini archive refused anonymous browser and plain HTTP access from the network the page was tested on (HTTP
403, "Login Required"); astroquery's Gemini client was accepted. The page's Gemini links may ask users to log in.

## Conventions

- Altitudes are geometric (no refraction), like astropy's default `AltAz`; airmass is sec z.
- A "night" runs from local mean noon to the next. Optical/IR usable hours: Sun below −18° (or −12°), target
  above the azimuth-dependent pointing limit and below the zenith blind spot, at airmass ≤ the limit.
  ALMA counts day and night and marks night as 19:00–07:00 Chilean time; February shutdowns give zero.
- JWST: solar elongation 84.8–135° (jwst_gtvt's values; JDox rounds to 85°); CVZ when |β| > 85°.
- HST: Sun angle ≥ 60.3° (62.5° conservative) under reduced gyro mode. Necessary, not sufficient:
  confirm with the APT Visit Planner.
- Deadlines and instrument availability change. The page labels them "check the official page".
