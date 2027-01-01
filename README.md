# Landform

The production atlas is at [landform.earth](https://landform.earth/). Vercel serves the same production deployment at [landform-nu.vercel.app](https://landform-nu.vercel.app/) and redirects `www.landform.earth` to the apex.

Use Node 24 and npm. Run `npm ci`, then `npm run dev` and visit the printed local URL. Run `npm run build` to type-check and produce the static site in dist. Internet access and WebGL 2 are required. With Vite on port 5173 and Google Chrome installed, run `npm test` for the live Playwright smoke test. Screenshots go to /tmp.

Click the search field for regional shortcuts or type a feature name. Tap the map for coordinates and approximate surface height. Layers controls overlays. The globe restores the world view.

## Informational pages

Vite wraps the HTML fragments for [About](https://landform.earth/about), [Privacy](https://landform.earth/privacy) and [Support](https://landform.earth/support) with the shared shell in `site.mjs`. Restart Vite after adding the configuration. The production entries have no JavaScript. Vercel rewrites the three clean paths to their HTML files. Native builds omit the pages and screenshots and open the public URLs in the system browser.

Run `node scripts/test-pages.mjs` against localhost:5173 or set `ATLAS_ORIGIN` to the origin of the production preview. Optionally set `AXE` to a local axe.min.js file for accessibility checks. The [Play review draft](DATA-SAFETY-DRAFT.md) is for internal review before submission.

## Rendering and data

React manages controls and status in main.tsx. MapLibre owns the camera and canvas. atlas.ts defines a single style for every zoom. Native color-relief interpolates between fixed metre stops shared with the legend. Land below zero grades to deep green. Hillshade modifies apparent brightness. Independent vector polygons cover water in blue. A separate optional numeric layer adds depth inside matched water masks. Only physical and selected reference layers are drawn. Settlement labels appear progressively by population or place type, subject to tile availability and collision avoidance.

- [Mapterhorn access](https://mapterhorn.com/data-access/) documents https://tiles.mapterhorn.com/{z}/{x}/{y}.webp as 512 px lossless Terrarium DEM tiles. [Coverage](https://mapterhorn.com/) includes a global 30 m base and finer regional datasets. This version caps requests at z12 for consistent global use and overzooms thereafter. maplibre-contour generates isolines in a worker from zoom 8 and decodes z12 pixels for inspection. Heights can reflect vegetation or buildings. [Source licences](https://mapterhorn.com/attribution/) vary by dataset. The map links to the attribution list as described in the [FAQ](https://mapterhorn.com/faq/).
- [OpenFreeMap](https://openfreemap.org/quick_start/) supplies global OpenMapTiles vectors via https://tiles.openfreemap.org/planet and glyphs from its Liberty style. TileJSON provides attribution including [OpenStreetMap contributors, ODbL](https://www.openstreetmap.org/copyright). Coastlines and elevation pixels can disagree at the shore. Web Mercator clips polar regions.
- [Open-Meteo geocoding](https://open-meteo.com/en/docs/geocoding-api) uses GeoNames. Submitted queries go to the service. The [free endpoint](https://open-meteo.com/en/terms) is for non-commercial use. Replace it or arrange commercial access before commercial deployment.

Future work could add coverage-aware higher resolution DEMs, additional surveyed lake grids, improved regional label ranking, and device profiling on Android. Public services can be slow or unavailable. Some offshore DEM requests return 404 where the water layer covers the view.

## Atlas search

Type at least two characters. Use ↑ and ↓ to browse, Enter to choose, or Escape to close. Submitting without a highlighted option also checks Open-Meteo and only selects a unique exact name or alias when both providers succeed. Click the burgundy name tag to clear a selection. The ring lets clicks through to the original map symbols.

- Suggestions use [Photon](https://github.com/komoot/photon/blob/master/docs/api-v1.md) with geographic tags. Typed terms go to the configured server after a 450 ms pause. Requests start at least 900 ms apart within a tab, and a 64-entry memory cache avoids repeat requests. Proximity ranking uses the map centre locally. Neither the centre nor device coordinates are sent to the search services.
- The [public demo](https://github.com/komoot/photon#photon) is for occasional light usage. Set `VITE_PHOTON_URL` to a compatible search endpoint including its API path before building for production. The default is `https://photon.komoot.io/api/`. Allow browser CORS requests. Public service availability and ranking vary.
- On first search, a prefix index combines the two world-scale feature shards with aliases and country hints, 258 country or territory records, 745 named lakes and reservoirs, and the existing river catalogue. Search also indexes loaded atlas points and water labels. Smaller places beyond the current view depend on provider coverage. This is not a complete offline gazetteer. Location context falls back to coordinates where no reliable region is available.
- Point zoom uses latitude and the map scale control width. Point search follows the atlas gazetteer as tiles finish loading. Linked source IDs and Wikidata identifiers take priority over compatible names, aliases and feature-specific matching distances. The camera and solid ring use the resolved symbol coordinates. Panning or zooming manually stops automatic recentering. A dashed ring marks unresolved search coordinates. Country framing uses the largest polygon. Generalized river lines and lake outlines stop at zooms 9 and 12 respectively. Other water features use matching vector IDs where available. A representative marker remains when no geometry is available.
- To rebuild the search supplement, use the feature preparation environment with Shapely 2 and the existing `filtered.tsv` and `places.geojson`. Save [Natural Earth 1:10m lakes](https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_lakes.geojson) as `.boundary-cache/features/lakes.geojson`. Run `python scripts/search.py` after the feature and country data are in place. Deploy `public/features/search.gz` and `outlines.gz` together. Outlines load only on lake selection. Run `node scripts/test-search.mjs` with the Vite server running for repeatable browser checks.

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

Higher tiers persist when present in the current tiles. A view entirely inside a subdivision can have no enclosing boundary on screen. These are styling ranges, not claims of complete worldwide coverage. Numeric OSM tags have different local meanings. Most sampled inland segments have no country ID. The country list in `config/administrative-regions.json` configures country-specific gbOpen units and zoom thresholds separately from the global tiers. The island mask retains OSM 2, 4 and 5 and replaces deeper lines with gbOpen. Mask edges and unflagged disputes are subject to source limitations.

### Line key and paired names

The elevation legend includes the same five styles configured in `lineKey` in boundaries.ts. National lines are solid, first-level lines use long dashes, second-level lines use short dashes and local lines use dots. Disputes have a separate muted red dash-dot pattern. Global OSM level groups set the default visual priority. The Sri Lankan scope explicitly maps levels 4 and 5 and replaces deeper linework. The US and UK use 4 and 6 for polygon matching. A lower-level shared edge is generated once between siblings. Cross-source offsets are possible because the source years differ.

**Boundary-side labels** defaults on, independently of **Subdivision names**. Turn the map with a right-button drag or two-finger rotation. From z7, sides.ts clips rendered lines to an inset viewport and samples local tangents. It prioritises major boundaries and straight central sections, with a small preference for previous positions. It checks named polygons on both sides at 17 or 20 CSS pixels (20 for countries), including the text ends. It tests holes, indexes large rings by latitude and uses stable shape IDs across polygon parts. Paired names share one collision decision and the overlay ignores pointer input. A small viewport budget and a minimum spacing keep text sparse. Sri Lankan ADM3 and ADM4 pairs start at z11 and z13 respectively. These label thresholds do not affect the lines.

### Worldwide coverage

National pairs use [Natural Earth 1:10m countries](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-0-countries/) v5.1.2. The catalogue has 258 masks including territories. The loader normalizes ISO2 and ISO3 aliases. If one or both national fields are absent, it discovers candidate polygons across the viewport. Both owners must be distinct, unambiguous and consistent with all supplied codes. It never derives ownership from coordinate order. Flagged disputes retain their dash-dot styling without paired names. Water, unknown codes, inconsistent polygons and insufficient space can also suppress a pair.

Subnational coverage comes from the [gbOpen catalogue](https://www.geoboundaries.org/api/current/gbOpen/ALL/ALL/). The snapshot includes 198 ADM1, 178 ADM2, 80 ADM3, 21 ADM4 and 2 ADM5 country layers including the original regional datasets. These are data counts, not a guarantee of labels. For example, GB ADM3 repeats the county layer. Dates span 2005–2024. Of the new layers, 44 simplified files differ from their advertised feature counts. We excluded five layers requiring further licence review and two above the 20,000-unit preparation limit (France and India ADM5). See [source and download catalogue](public/admin/world/index.html) for the exact layers, dates, feature availability and original licences. Each adapted layer remains separate and carries its source terms.

The static index describes geographic extents, level metadata and coverage gaps. Only intersecting polygon files for eligible levels load. For new layers, shared TopoJSON arcs identify adjacent owners by stable source IDs. The drawn OSM line must pass between two matching polygon interiors near the anchors, and both owners must share an arc. A country-specific mapping can override the default candidate levels in `config/administrative-regions.json`. The generic fallback uses available ADM layers and skips repeated administrative units. OSM numbers determine which candidates to test, not the identities of the neighbours. A high-priority line can also support an independently verified district pair farther along it. Sri Lankan local lines and existing US, UK and Sri Lankan polygons still use the original datasets.

The preparation script resolves English ADM1 names by matching Natural Earth subdivisions within the same country only when intersection covers over 86% of both polygons. Other names come from the supplied shapeName. Missing names are skipped. Distinct vintages, clipping, simplified geometry, administrative reorganizations, conflicting claims and incomplete OSM coverage can leave visible lines without reliable names. The popup and optional area-name layer retain their original regional coverage.

For diagnostics, open `/?debugBorders`. Inspect the browser console's “Boundary diagnostics” entry or the JSON in `.side-labels`'s `data-trace` attribute. It includes visible segments and levels, candidate countries, requested and loaded polygon groups, unavailable or partial levels, failed requests, named polygon parts, valid anchor counts, rendered pairs and rejection counts. The trace resets when the map moves. Normal use has no diagnostic UI.

### Worldwide checks and preparation

Run `npm run test:global` for cold-start Chrome checks. Each case opens a new browser context. The tests verify actual anchor locations with an independent winding-number test against the downloaded files. They check unique pairs and both directions of a zoom transition, and cross tile edges in the India and Bangladesh views. Run `npm run test:pairs` for rotation and additional close views. Screenshots go to /tmp/global-*.png and /tmp/pairs-*.png.

To regenerate, use Python with Shapely 2, Node 24 and the locked dependencies. Run `python scripts/countries.py`, `python scripts/prepare.py` and then `npm run prepare:world` from the root. Start with an empty .boundary-cache for a new snapshot and compare the resulting source catalogue before release. The worldwide job needs about 1 GB of temporary inputs and produces about 80 MB of separate static files. The browser does not fetch this collection as a whole.

Full test coverage and diagnostic findings are in [the verification report](BOUNDARIES.md).

### Verified sources and limits

| Region | Sampled global lines | gbOpen polygons for labels and inspection |
| --- | --- | --- |
| Sri Lanka | 4 provinces, 5 districts | ADM1 9 provinces and ADM2 25 districts (2017), ADM3 330 divisional secretariats (2020), ADM4 14,044 Grama Niladhari divisions (2019). No ADM5 |
| UK | 4 constituent countries, 6 counties and council areas | ADM1 4 countries (2021), ADM2 216 counties and unitary authorities including Scottish councils (2019). ADM3 metadata describes the same type and count, so it is not drawn again. No ADM4–5 |
| US | 4 states, 6 counties and equivalents | ADM1 56 states and territories, ADM2 3,233 counties and equivalents (2018). No ADM3–5 |

At zoom 12.75 the English and Scottish samples showed OSM levels 6 and 10. The Fairfax, Virginia sample showed level 6 only. These local lines have no separate gbOpen name or lookup tier.

The original area-name supplement covers these three countries. Point inspection also uses the worldwide polygon catalogue. Point lookup tests each simplified polygon part including holes, independently by level. These historical boundaries can disagree with newer linework or with each other, especially near coasts, reorganised authorities and narrow borders. US county equivalents may share a name. This is an atlas, unsuitable for jurisdictional decisions.

### Data preparation and tests

The frontend serves static files from /admin/ at the site root. No server process beyond static hosting is needed. [Credits and licensing](public/admin/credits.html) and [snapshot metadata](public/admin/sources.json) ship with the build. Run `npm run survey` to inspect live TileJSON, sampled PBFs and the [gbOpen API](https://www.geoboundaries.org/api.html) for ADM0–5. The survey uses the vector decoder dependencies in the npm lockfile.

The committed data is ready to use. To regenerate, install Shapely 2 in a Python virtual environment and run `python scripts/prepare.py` from the project root. The script caches API metadata and simplifiedGeometryGeoJSON in .boundary-cache. Start with a fresh cache for a new snapshot and review counts, licensing and any obsolete generated files before publishing. It splits multipolygons into parts and generates interior label anchors. For Sri Lankan local lines it merges shared edges once between siblings, assigning parents by nearest polygon to an interior point (normally containment). Differing vintages and simplification can produce small gaps or misassignments.

The small spatial index selects intersecting name and line groups after camera movement. Compressed polygon groups load on demand for side labels and point inspection. A 20-file cache bounds reuse and stale viewport responses cannot replace more recent results. The regional collection is about 9 MB on disk, with about 5 MB of separate national masks. Hosts without automatic gzip decoding require a browser supporting DecompressionStream. For larger global coverage consider a versioned vector tile archive with shared topology.

With the dev server on localhost:5173, run `npm run test:boundaries` for regional Playwright checks and `npm test` for the existing atlas smoke test. The boundary test checks the legend, filtered lines, local names, country-specific popup text, toggle behaviour and a narrow viewport. Screenshots are written to /tmp/admin-*.png.

## Feature symbols

Open **Map symbols** beside the elevation scale. The legend and the map share the canvas drawings and population bands in `symbols.ts`. **Layers** controls settlements, summits, waterfalls, passes and volcanoes, regional names and feature captions. Hiding feature captions keeps markers and leaves country, water and administrative labels independent. Click a visible marker or its caption to read the feature record. The separate map-point reading uses the actual click location, which may differ from the feature anchor.

### Coverage and selection

- Live [OpenFreeMap planet](https://tiles.openfreemap.org/planet) samples contained named `mountain_peak` points from z7 with class, rank and often numeric `ele`, and `place` points with class, rank and capital flags. No population or waterfall drop appeared in the sampled tile schema. OpenStreetMap anchors determine settlement availability. National capitals use capital 2 or a matched PPLC or ADM0CAP. Administrative capital 4 alone is insufficient.
- The [GeoNames worldwide dump](https://download.geonames.org/export/dump/readme.txt) contributes 476,251 MT/PK records, 793 volcanoes, 45,707 passes and 8,041 waterfalls before matching. Only the explicit elevation column supplies summit or pass heights. A local high per two-degree cell seeds z4. Tile rank and a finer world-aligned grid limit regional crowding. At z12 the grid limit disappears. Collision detection can still hide features. A volcano marker says nothing about activity. Ranges and deserts use representative points from Natural Earth polygons through z8.
- Waterfalls combine FLLS with 1,584 named OSM nodes and ways across seven extracts. Way anchors use a middle vertex. Of the raw records, 268 carry a positive OSM height and 100 have a unique metric Wikidata height with an exact GeoNames identifier and location within about 1 km. These counts precede deduplication. Drops of at least 50 m qualify at z6, smaller measured falls at z8 and unmeasured falls at z10. Height tags may describe a cascade differently across sources. Terrain is never used as a drop.
- Fallback population uses a single matching place node, then GeoNames populated place, then [Natural Earth POP_MAX](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/) as a separately identified metro estimate. OSM and GeoNames place counts can have unspecified geographic scope and different vintages. They are not guaranteed city-proper counts. Only explicit population dates are used. Zero or missing counts never imply a small town. No district totals are assigned. Matching uses normalized names and distances below 3 km for cities, 1.2 km for towns and 450 m for smaller places. Multiple candidates within one source prevent that source from supplying a count. A more detailed source can replace a fallback as the map zooms in.
- Overlapping tiles use feature IDs. Nearby like-named peaks and waterfalls are consolidated within 500 m and 300 m respectively. A tile peak lacking elevation can borrow one from a matching GeoNames record within 150 m. Different languages, shifted coordinates and nearby namesakes can still cause omissions, duplicates or mismatches.
- `features.ts` selects intersecting gzip files by zoom, in batches of six with a 32-file memory cache. It rebuilds the visible point source after movement and tile completion, discarding obsolete loads. Existing points remain map-anchored during movement. New areas can take a moment to populate. No runtime Overpass requests. See [credits and data access](public/features/credits.html).

### Rebuilding optional data

The generated files are tracked. Ordinary development needs no Python. To refresh the December 2026 snapshot, use Python with osmium 4.4 and Shapely 2. In `.boundary-cache/features/` place the GeoNames allCountries.zip and [Natural Earth 5.1.2 GeoJSON](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2/geojson) files ne_10m_populated_places and ne_10m_geography_regions_polys as places.geojson and physical.geojson. Download the latest Geofabrik .osm.pbf files for Sri Lanka, Nepal, Iceland, Uganda, Costa Rica, Ecuador and New Zealand to the same folder. Only the installed extracts supply direct OSM population tags and waterfall geometry. Save the following [Wikidata query](https://query.wikidata.org/) as SPARQL results JSON in falls.json.

```sparql
SELECT ?item ?id ?drop ?location WHERE {
  ?item wdt:P31 wd:Q34038; wdt:P1566 ?id; wdt:P625 ?location; p:P2048 ?statement .
  ?statement a wikibase:BestRank; psv:P2048 ?v.
  ?v wikibase:quantityUnit wd:Q11573; wikibase:quantityAmount ?drop .
}
```

From the project root run `python3 scripts/filter_features.py`, `python3 scripts/osm.py`, then `python3 scripts/features.py`. Deploy the index and all numbered shards together. With Vite running, `node scripts/test-features.mjs` exercises live rendering and inspection in Chrome.

In the shipped data three Natural Earth region IDs each cover two widely separated polygon parts with independent label anchors. The shared ID is retained for provenance. In the Chrome checks the mobile Alps viewport requested seven feature URLs including the index, with no further feature requests on the two measured return pans. This checks cache reuse, not a frame-rate guarantee on Android.

### Settlement population and capital symbols

The marker shape and dimensions always follow the population band. A red inset and bold uppercase type identify national capitals. The legend and the map use the same canvases. Population enrichment never creates a new marker or changes capital status.

The separate [population supplement](public/features/population.gz) is about 244 KiB compressed. It loads once from z2, filters to the viewport and replaces matching GeoNames records by stable ID before the tile join. If it fails to load, existing data remains available with a warning. The shipped December 2026 snapshot contains the following sources in priority order.

1. United Nations, Department of Economic and Social Affairs, Population Division (2025). [World Urbanization Prospects 2025](https://population.un.org/wup/downloads?tab=CSV+Format), Online Edition. Adapted under [CC BY 3.0 IGO](https://creativecommons.org/licenses/by/3.0/igo/). See the [UN methodology and licence](https://population.un.org/wup/assets/Publications/undesa_pd_2025_faq_wup25.pdf). The DEGURBA urban centre can include multiple municipalities. The 2025 mid-year Pop column is in thousands, converted using decimal multiplication by 1,000. The popup includes City_Code and source plausibility. Of 12,138 centres, 6,947 matched across 185 country or area codes, including the largest 30. These are offline matches, not a guarantee of visible labels. Landform matches ISO2 and normalized names, including parenthetical alternatives, against existing GeoNames places. The population-weighted centroid must fall within 0.6 times the square root of the area in square kilometres, bounded to 3–25 km. Unresolved and competing matches are skipped. Compound centres are never distributed across constituent towns.
2. [Wikidata](https://www.wikidata.org/wiki/Property:P1082) under CC0. Four publication-based batches use best-rank population statements, P585 dates and P248 references. P518 part counts are excluded. A unique eligible place must match the GeoNames identifier, country and position within 1 km. The supplement retains 1,457 additional counts from [Swedish statistical localities](https://www.wikidata.org/wiki/Q143047384) (1,318), [Lithuanian resident statistics](https://www.wikidata.org/wiki/Q112626509) (68), [Canada's 2021 census](https://www.wikidata.org/wiki/Q42317745) (70) and [Spain's municipal register](https://www.wikidata.org/wiki/Q137426716) (1). This is limited coverage. Scope comes from the referenced series, and some settlement items also represent municipalities. No district totals are imported from administrative polygons.
3. Fallbacks use OSM, GeoNames and Natural Earth as described above. Unknown dates and methods stay unknown. Compare like scopes and years only. Counts from overlapping urban centres and municipalities must never be added together.

The live tile join checks ISO2 where supplied. The existing city distance limit extends to 8 km only for a matching UN record where both GeoNames and the tile indicate national capital. A shortened name without “City” must also be a listed GeoNames alias. Competing markers claiming one source ID in a view get no count. Alternate spellings, shifted anchors and tile omissions still affect coverage. For example the combined Sri Jayawardenepura Kotte – Colombo centre was left unmatched. The popup shows the actual fallback year where supplied.

After generating filtered.tsv as above, run `sh scripts/population.sh` then `python3 scripts/population.py` from the repository root. The script caches UN inputs under .boundary-cache/pop and refreshes the four Wikidata batches sequentially. Keep the downloaded inputs to reproduce an exact snapshot as live statements may change. No bulk queries run in the browser. Run `node scripts/test-population.mjs` with Vite on port 5173 to check the colour variants, source IDs and sampled map labels.

### Inspecting a point

Click a place, summit or map point. [MapLibre feature queries](https://maplibre.org/maplibre-gl-js/docs/API/classes/Map/) identify selected symbols and rendered water. The point's own coordinates drive DEM and region lookups. The worldwide index selects country polygons and intersecting ADM1–5 files independently of zoom. The panel omits ambiguous owners and unavailable levels. A line on the map does not guarantee polygon coverage. Water detection depends on the loaded map tiles. Simplified shorelines, shared edges and small islands can leave gaps.

Nearby distances are great-circle distances to feature anchors, within `radiusKm` (25 km in nearby.ts). Results describe the bundled GeoNames peak/volcano catalogue and named OpenFreeMap place points at z12, including hamlets. Some map-only peaks and smaller places are absent. The highest result requires a known elevation. The search checks up to 32 local shards and 15 settlement tiles, three tiles at a time. It withholds results if missing coverage or unsearched tiles could change the answer. Select a nearby name to centre the map.

Only explicit selections of named settlements, summits, lakes, rivers and waterfalls request external article data. The resolver tries Wikipedia tags and [Wikibase sitelinks](https://www.mediawiki.org/wiki/Wikibase/API), then up to five titles with redirects. [Wikipedia search](https://www.mediawiki.org/wiki/API:Search) checks up to six results using name variants and country context where available. Wikidata entity search checks up to five label or alias results. As a last resort, [GeoSearch](https://www.mediawiki.org/wiki/API:Geosearch) checks up to ten articles within 4–10 km of the feature anchor. This last step sends the feature coordinates to Wikipedia, including the selected point for rivers and lakes.

Candidate ranking combines identifier and redirect evidence, normalized names, aliases, geographic type, distance, country and regional context. Competing close scores, disambiguation pages and conflicting evidence can leave the panel without an article. Coverage depends on indexed names, transliterations and available metadata. Geographic discovery is bounded and cannot find every long river or large lake. The resolver shares concurrent work for the same feature and caches successful previews only. A later click can retry after a temporary failure. The Wikidata query checks identity only. Population stays on the existing snapshot.

In development, filter the browser console's debug messages for `[Landform Wikipedia]` to see attempted methods, candidates, rejection reasons, match scores and outcomes. These diagnostics are disabled in production.

At zoom 7 and above, `lakes.ts` groups visible inland water polygons by feature ID and finds a label-sized rectangle inside their combined screen footprint. The mask excludes holes and the elevation legend. Placement runs after movement settles and keeps an existing anchor if it still fits near the selected position. MapLibre handles symbol collisions. Zoomed-out views retain the original water labels. An inland sea needs a lake or reservoir polygon sharing the name feature's ID. Open marine polygons are excluded. Tiny or narrow areas, unavailable IDs, missing names and symbol collisions can leave a water body unlabelled. Run `node scripts/test-lakes.mjs` with the development server running to check placement and deduplication.

Lake polygons join to water labels by matching tile IDs, including up to three coarser tiles if the visible map lacks the label. River selection uses named lines and labels, with a three-pixel tolerance for thin lines. A waterfall marker takes precedence over the river beneath it. Lake matches can use an exact OSM relation. Otherwise river and lake checks use geography, names and type, allowing the recorded length plus 10 km for article coordinates. This is an extent estimate. Missing identifiers, names, country coverage or length data can leave a feature without a preview. The loading indicator respects reduced motion and clears after at most 24 seconds.

[Introductory text](https://www.mediawiki.org/wiki/Extension:TextExtracts) links to the contributing article and CC BY-SA. [Page images](https://www.mediawiki.org/wiki/API:Pageimages) require compatible Commons metadata and link to the file's author and licensing information. Requests use [anonymous cross-origin access](https://www.mediawiki.org/wiki/API:Cross-site_requests), identification and pacing under [Wikimedia API guidelines](https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_API_Usage_Guidelines). Closing the panel cancels article requests. Shared tile loads may finish for reuse. The session retains up to 40 verified previews and 48 decoded place tiles.

Run `node scripts/test-matching.mjs`, `node scripts/test-popup.mjs` and `node scripts/test-water.mjs` against Vite on localhost:5173 with Chrome installed. Live checks need network access. Preview error cases use controlled API responses.

### River lengths and feature details

A settlement's elevation uses its marker coordinates. The separate Map point section always describes the click. Mountain and pass elevations come from feature records. Waterfall height means measured vertical drop and is omitted if unknown. Where the tiles only say lake, a verified reservoir classification from the existing preview can refine the displayed type.

The [OpenMapTiles waterway layer](https://openmaptiles.org/docs/schema/#waterway) supplies the displayed name and geometry. The checked-in `river-data.json` supplement stores 31 river identities, statement IDs, original unit identifiers, kilometres and simplified matching lines. [Wikidata P2043](https://www.wikidata.org/wiki/Property:P2043) supplies the length under [CC0](https://www.wikidata.org/wiki/Wikidata:Licensing). [Natural Earth 1:10m river lines](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-rivers-lake-centerlines/) are public domain and used for identity checks only.

The offline script resolves English titles and redirects in batches, checks river type, names and Wikidata coordinates against connected Natural Earth reaches, and screens implausible extents. Of 706 spatial matches in this snapshot, most lacked adequate measurement or identity evidence. Preferred statements take precedence. Normal rank requires a stated source or source URL. Conflicting values at the selected rank, partial or disputed lengths, deprecated claims, unsupported units and imports without independent references are omitted. Source references and rank are screening criteria, not independent confirmation of every published measurement.

At runtime a Wikidata ID takes priority. Otherwise a unique matching name and a segment within 3.5 km of the generalized course are required. The map and panel use the same MapLibre distance expression. Coverage can vary along a river where source names change, geometry is missing or the generalized line diverges. No visible segment is used to calculate the displayed length. Panning and zooming make no river enrichment requests.

To rebuild, use Python 3.10+ with Shapely 2 and curl, then run `python3 scripts/rivers.py` from the repository root. Responses are cached under the ignored `.boundary-cache/features/` directory. Only the river GeoJSON and `river-*.json` responses belong to this step. Run `python3 scripts/test_rivers.py` for offline measurement checks and `node scripts/test-rivers.mjs` with Vite running for map and panel agreement.

### Elevation profiles

Click or tap a map point and choose **Elevation profile**, then select the other endpoint. Hover, drag, tap or use the arrow keys on the graph to locate a sample on the map. Escape cancels or clears the profile.

Click the moving **+** or tap the confirmed line to add up to 20 intermediate waypoints. Drag a handle to reshape the line, or select it and choose **Remove waypoint**. A and B stay fixed. Consecutive points must be at least one metre apart. Elevation updates after releasing a handle.

Profiles start at 100 samples. Use **−** and **+** to choose 50, 100, 200, 500, 1,000, 2,000 or 5,000 points across the entire route. This changes chart detail without moving the map line or improving the underlying DEM accuracy. Switching elevation modes keeps the selected count. A straight profile keeps equal spacing. Edited profiles divide the intervals approximately in proportion to each great-circle leg’s length, including both endpoints and each waypoint once. The horizontal axis shows cumulative distance. Minima and maxima describe those samples only. The profile checks OpenFreeMap water polygons first. Dry land, including depressions, retains Mapterhorn elevations. Ocean beds use negative GEBCO depths. Lake beds subtract matched depth from an estimated local surface. The surface is the median of nonzero Mapterhorn readings within each contiguous lake crossing. Rivers use local readings so they can slope. For missing or zero-filled inland readings, lakes can use the lower adjacent bank. Rivers interpolate by distance between local readings and banks, carrying a lone anchor to an open endpoint. Zero is retained when it is the only surface evidence. DEM smoothing, different reference levels, sampling interval and changing lake levels limit accuracy.

Water colours follow depth below each surface. Where inland depth is unavailable, the chart draws an illustrative bed below the estimated surface using 25% of the absolute magnitude of surface elevation, bounded to 5–25 m. Marine gaps between a confirmed coastline and an offshore reading interpolate by distance from sea level. Internal marine gaps interpolate only between valid readings at most 5 km apart. Hatching indicates insufficient evidence for a bed. Neither illustrative nor interpolated values enter the sample data or statistics. Missing water masks remain unclassified. Short intervals under 2 km within a single detailed mask tile can also show a river centreline crossing as a dot without assigning width or depth. Narrow channels and crossings at tile edges can be missed. Relative zero and extrema use only valid terrain and bed heights. For entirely illustrative inland profiles the lowest estimated surface provides the relative reference. The profile shares the numeric cache and limits bathymetry to 24 blocks, selecting coarser overviews on long routes. A coarse reading can differ from a full-resolution point inspection.

The water mask and terrain stages each use up to four concurrent tile reads and the finest zoom fitting a 24-tile budget (up to z14 for water and z12 for terrain). Numeric bathymetry uses the map’s shared six-slot queue. Long profiles use coarser tiles and can miss small islands, lakes and narrow peaks. Failed tiles and samples beyond Web Mercator coverage leave gaps. The map line is clipped to the projection's latitude range.

With Vite running at localhost:5173 and Chrome installed, run `node scripts/test-profile.mjs` for live tile, missing-data, desktop and touch checks. Run `node scripts/test-profile-gaps.mjs` for deterministic gap checks and `node scripts/test-profile-water.mjs` with the full local assets for depth and fallback checks.

### Editing administrative rules

Edit [administrative-regions.json](config/administrative-regions.json). Add one object to `countries` per ISO 3166-1 alpha-3 code. The array allows duplicate codes to be detected. Replace this illustrative code and values with the verified local hierarchy.

```json
{
  "iso": "XAA",
  "country": "Example",
  "units": ["Region", "District"],
  "osm": [4, 7],
  "zoom": [6, 9]
}
```

Each array starts at ADM1. Here OSM 4 selects ADM1 and OSM 7 selects ADM2 for polygon matching. Regional name files become eligible at zooms 6 and 9, subject to the global label fades. Omitted mappings use the ordered ADM candidates in `priorities`. Missing names use dataset metadata. Global `tiers` control OSM strokes, `areaZoom` controls regional label fades and default file thresholds (ADM1–4), and `sideZoom` controls paired labels (ADM0–5). `aliases` supplies exact text corrections across labels and point inspection. `nationalSideName` overrides a national label by polygon ID.

Only use `replacement` with existing sibling line files. The first matching closed longitude/latitude ring takes precedence for subnational OSM lines. It retains the two configured OSM levels and suppresses deeper OSM lines inside the mask. Sri Lanka uses ADM3 and ADM4 files with a `lineLead` of 0.25 zoom. Keep the mask clear of southern India. File IDs use the ISO code and ADM number. Optional `prepare.steps` sets the offline grid size in degrees per level (zero for unsplit), and `simplify` sets the polygon tolerance.

Configuration cannot supply missing geometry. No data rebuild is needed for display changes. Run `node scripts/test-administrative.mjs` with Node 24, then reload `npm run dev` or run `npm run build` for production.

## Optional bathymetry on dev

See the [R2 preview deployment guide](scripts/bathymetry/DEPLOY.md) for the audited snapshot, upload, CORS, validation and rollback.

**Educational atlas only. Never use this for navigation.** The Bathymetry switch restores flat water and hides undersea markers. Click water for a positive depth relative to the stated datum. The marker value refers to the feature location, which can differ from the clicked point. Blank coverage means unknown. The display switch does not change profile sampling.

### Prepare locally

A clean checkout works with flat water. Numeric assets are deliberately excluded from Git. Allow about 50 GB free for preparation and a local build. Use Python 3.11+, curl with HTTP ranges and ZIP64 support in Python. Run from the repository root before starting Vite.

```sh
python3 -m venv .bathymetry-cache/env
.bathymetry-cache/env/bin/python -m pip install numpy scipy rasterio shapely
.bathymetry-cache/env/bin/python scripts/bathymetry/fetch.py
.bathymetry-cache/env/bin/python scripts/bathymetry/prepare.py
npm run dev
# In a second terminal with Chrome installed
node scripts/test-bathymetry.mjs
```

Both Python scripts take an optional first argument for a different cache directory. Downloads are reused. To refresh the current gazetteer remove the three cached files 0.json through 2.json and rerun both commands. Use a fresh cache and output directory for source releases or a changed lake selection. Update scripts/bathymetry/lakes.json only after checking the OpenFreeMap water polygon ID against the correct HydroLAKES ID and raster footprint. The GLOBathy reader retrieves selected archive members by range and checks their CRC. The NOAA adapter expects the specific negative low-water grids in the configuration. A different regional grid requires verification of its registration, units, datum and sign.

The default output is public/bathymetry/v1. The initial local build took about 3.6 GiB on disk for 29,897 compressed blocks. At 900 × 640 the initial world view requested six numeric blocks. Jumping to a regional view took up to 29 more in the sampled cases, in addition to vector masks. Vite copies public into dist, so **keep generated builds local**. For a separate static origin use `--out PATH/v1` and point `VITE_BATHYMETRY_URL` at the version directory with CORS enabled. Serve JSON and gzip blocks as static files, with no SPA rewrite for missing blocks. Use a new version path on refresh to avoid mixed caches. Check distribution rights and obtain approval before publishing any assets. No server processing or external depth API is needed. A missing manifest disables the layer. A missing block or water mask leaves the original colour visible.

### Coverage and interpretation

- [GEBCO Compilation Group 2026](https://doi.org/10.5285/4f68d5c7-45eb-f999-e063-7086abc036fa), public domain under [GEBCO terms](https://www.gebco.net/data-products/gridded-bathymetry/terms-of-use). The global ice-surface grid and matching [Type Identifier grid](https://www.gebco.net/data-products-gridded-bathymetry-data/gebco2026-grid) have 15 arc-second spacing, about 460 m at the equator. Nominal mean sea level varies by contributing source, especially near shore. The TID describes source type, not uncertainty bounds. Negative marine cells require connectivity at two arc minutes with an edge margin, valid wet TID and an atlas ocean polygon. Generalized shorelines, narrow straits, ice, seasonal water and conflicting masks can leave gaps. Web Mercator omits the polar caps.
- [NOAA NCEI Great Lakes Bathymetry](https://www.ncei.noaa.gov/products/great-lakes-bathymetry) supplies historical survey-based, interpolated grids for Superior, Michigan, Huron, Erie and Ontario relative to each lake’s low-water datum. Credit NOAA and contributing survey agencies. These are not present-day water levels.
- [GLOBathy v1](https://doi.org/10.6084/m9.figshare.c.5243309.v1) (Khazaei et al., CC0) supplies modelled depths below the individual surface for the Caspian and Dead seas, Baikal, Victoria, Titicaca, Issyk Kul, Nasser and Geneva. [HydroLAKES](https://www.hydrosheds.org/products/hydrolakes) identifiers follow Messager et al., CC BY 4.0. Both lake products are served at 3 arc seconds, subsampling the model by three. The spacing and decimetre storage do not imply measurement precision. Unmatched lakes stay plain.
- [IHO-IOC GEBCO Gazetteer, SCUFN](https://www.gebco.net/data-products/undersea-feature-names) via the [official service](https://services2.arcgis.com/C8EMgrsFcRFL6LrL/arcgis/rest/services/Undersea_Features/FeatureServer). The 31 December 2026 import has 39 trenches and 23 deeps after merging by FEATURE_ID. Records retain original attributes and geometry. Triangles use a published point where supplied, otherwise a representative point on a line or inside a polygon. Approximate labels sample the local GEBCO cell. They make no claim about maximum depth or exact soundings. See [in-app credits](public/depth-sources.html).

### Numeric format

manifest.json describes each north-up geographic grid by its northwest corner, angular steps, dimensions, scale, datum and per-level block presence bitsets (row-major, highest bit first). Each power-of-two overview takes a central source cell. Files under GRID/FACTOR/COLUMN-ROW.gz contain up to 360 × 360 row-major signed little-endian int16 values followed for marine grids by one unsigned TID byte per cell. −32768 means missing. Divide negative values by scale and reverse the sign for depth. Marine metres are preserved, lake values are quantized to tenths of a metre. The optional `--stride 2` or `--stride 4` reduces marine resolution and storage. Use the default for the regression checks.

The renderer looks up Web Mercator pixel centres in this pyramid and colours masked cells using fixed metre stops. OpenFreeMap polygon holes, inland water identity and river exclusions take precedence over ocean fill. The display uses overviews at small scales. Inspection uses the finest available grid through `sampleDepth`. Concurrent reads share a six-slot queue and a 64-block decoded cache. Cancelled consumers release outstanding work. No depths are inferred from imagery or Mapterhorn.
