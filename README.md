# Landform

Use Node 24 and npm. Run `npm ci`, then `npm run dev` and visit the printed local URL. Run `npm run build` to type-check and produce the static site in dist. Internet access and WebGL 2 are required. With Vite on port 5173 and Google Chrome installed, run `npm test` for the live Playwright smoke test. Screenshots go to /tmp.

Click the search field for regional shortcuts or submit a place name. Tap the map for coordinates and approximate surface height. Layers controls overlays. The globe restores the world view.

## Rendering and data

React manages controls and status in main.tsx. MapLibre owns the camera and canvas. atlas.ts defines a single style for every zoom. Native color-relief interpolates between fixed metre stops shared with the legend. Land below zero grades to deep green. Hillshade modifies apparent brightness. Independent vector polygons cover water in blue. No bathymetry is inferred. Only physical and selected reference layers are drawn. City, town and village labels start at zooms 4, 8 and 11, subject to tile availability and collision avoidance.

- [Mapterhorn access](https://mapterhorn.com/data-access/) documents https://tiles.mapterhorn.com/{z}/{x}/{y}.webp as 512 px lossless Terrarium DEM tiles. [Coverage](https://mapterhorn.com/) includes a global 30 m base and finer regional datasets. This version caps requests at z12 for consistent global use and overzooms thereafter. maplibre-contour generates isolines in a worker from zoom 8 and decodes z12 pixels for inspection. Heights can reflect vegetation or buildings. [Source licences](https://mapterhorn.com/attribution/) vary by dataset. The map links to the attribution list as described in the [FAQ](https://mapterhorn.com/faq/).
- [OpenFreeMap](https://openfreemap.org/quick_start/) supplies global OpenMapTiles vectors via https://tiles.openfreemap.org/planet and glyphs from its Liberty style. TileJSON provides attribution including [OpenStreetMap contributors, ODbL](https://www.openstreetmap.org/copyright). Coastlines and elevation pixels can disagree at the shore. Web Mercator clips polar regions.
- [Open-Meteo geocoding](https://open-meteo.com/en/docs/geocoding-api) uses GeoNames. Submitted queries go to the service. The [free endpoint](https://open-meteo.com/en/terms) is for non-commercial use. Replace it or arrange commercial access before commercial deployment.

Future work could add coverage-aware higher resolution DEMs, licensed bathymetry, improved regional label ranking, and device profiling on Android. Public services can be slow or unavailable. Some offshore DEM requests return 404 where the water layer covers the view.

## Administrative geography

In **Layers**, Administrative borders defaults on and Subdivision names defaults off. Names use collision detection with the original place labels taking priority. Tap land to see the available hierarchy even with overlays hidden. The first reading shows elevation and coordinates independently of the administrative lookup.

The existing OpenFreeMap planet source supplies global linework. Its [TileJSON](https://tiles.openfreemap.org/planet) advertised boundary tiles through z14. In the inspected 20261220 build, admin_level, disputed and maritime are numeric. The [OpenMapTiles schema](https://openmaptiles.org/schema/#boundary) assigns a shared segment its most important level. Mutually exclusive filters draw each line once, dash disputed=1, skip maritime=1 and exclude polygon features. Water covers unflagged offshore extensions. There is no administrative fill.

| Zoom | Rendering |
| --- | --- |
| 0–2 | No administrative lines |
| 3–5 | International lines (2) fade in |
| 5–7 | Levels 3–4, including constituent countries, provinces and states |
| Around 9 | Levels 5–6. The sampled district and county lines were absent at z8 and available at z9 |
| Around 10 | Levels 7–8 where supplied, plus Sri Lankan divisional secretariats |
| Around 12 | Levels 9–11 where supplied, plus Sri Lankan Grama Niladhari divisions |

Higher tiers persist when present in the current tiles. A view entirely inside a subdivision can have no enclosing boundary on screen. These are styling ranges, not claims of complete worldwide coverage. Numeric OSM tags have different local meanings. Most sampled inland segments have no country ID. The regions table in boundaries.ts configures country-specific gbOpen units and zoom thresholds separately from the global tiers. The island mask retains OSM 2, 4 and 5 and replaces deeper lines with gbOpen. Mask edges and unflagged disputes are subject to source limitations.

### Verified sources and limits

| Region | Sampled global lines | gbOpen polygons for labels and inspection |
| --- | --- | --- |
| Sri Lanka | 4 provinces, 5 districts | ADM1 9 provinces and ADM2 25 districts (2017), ADM3 330 divisional secretariats (2020), ADM4 14,044 Grama Niladhari divisions (2019). No ADM5 |
| UK | 4 constituent countries, 6 counties and council areas | ADM1 4 countries (2021), ADM2 216 counties and unitary authorities including Scottish councils (2019). ADM3 metadata describes the same type and count, so it is not drawn again. No ADM4–5 |
| US | 4 states, 6 counties and equivalents | ADM1 56 states and territories, ADM2 3,233 counties and equivalents (2018). No ADM3–5 |

At zoom 12.75 the English and Scottish samples showed OSM levels 6 and 10. The Fairfax, Virginia sample showed level 6 only. These local lines have no separate gbOpen name or lookup tier.

The gbOpen supplement covers these three countries only. Elsewhere the existing source supplies lines and the original atlas labels remain. Point lookup tests each simplified polygon part including holes, independently by level. These historical boundaries can disagree with newer linework or with each other, especially near coasts, reorganised authorities and narrow borders. US county equivalents may share a name. This is an atlas, unsuitable for jurisdictional decisions.

### Data preparation and tests

The frontend serves static files from /admin/ at the site root. No server process beyond static hosting is needed. [Credits and licensing](public/admin/credits.html) and [snapshot metadata](public/admin/sources.json) ship with the build. Run `npm run survey` to inspect live TileJSON, sampled PBFs and the [gbOpen API](https://www.geoboundaries.org/api.html) for ADM0–5. The survey uses the vector decoder dependencies in the npm lockfile.

The committed data is ready to use. To regenerate, install Shapely 2 in a Python virtual environment and run `python scripts/prepare.py` from the project root. The script caches API metadata and simplifiedGeometryGeoJSON in .boundary-cache. Start with a fresh cache for a new snapshot and review counts, licensing and any obsolete generated files before publishing. It splits multipolygons into parts and generates interior label anchors. For Sri Lankan local lines it merges shared edges once between siblings, assigning parents by nearest polygon to an interior point (normally containment). Differing vintages and simplification can produce small gaps or misassignments.

The small spatial index selects intersecting name and line groups after camera movement. Separate compressed polygon groups load only for a click. A 20-file cache bounds reuse and stale viewport responses cannot replace more recent results. The entire collection is about 9 MB on disk. Hosts without automatic gzip decoding require a browser supporting DecompressionStream. For larger global coverage consider a versioned vector tile archive with shared topology.

With the dev server on localhost:5173, run `npm run test:boundaries` for regional Playwright checks and `npm test` for the existing atlas smoke test. The boundary test checks the legend, filtered lines, local names, country-specific popup text, toggle behaviour and a narrow viewport. Screenshots are written to /tmp/admin-*.png.
