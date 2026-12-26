# Landform

Use Node 24 and npm. Run `npm ci`, then `npm run dev` and visit the printed local URL. Run `npm run build` to type-check and produce the static site in dist. Internet access and WebGL 2 are required. With Vite on port 5173 and Google Chrome installed, run `npm test` for the live Playwright smoke test. Screenshots go to /tmp.

Click the search field for regional shortcuts or submit a place name. Tap the map for coordinates and approximate surface height. Layers controls overlays. The globe restores the world view.

## Rendering and data

React manages controls and status in main.tsx. MapLibre owns the camera and canvas. atlas.ts defines a single style for every zoom. Native color-relief interpolates between fixed metre stops shared with the legend. Land below zero grades to deep green. Hillshade modifies apparent brightness. Independent vector polygons cover water in blue. No bathymetry is inferred. Only physical and selected reference layers are drawn. City, town and village labels start at zooms 4, 8 and 11, subject to tile availability and collision avoidance.

- [Mapterhorn access](https://mapterhorn.com/data-access/) documents https://tiles.mapterhorn.com/{z}/{x}/{y}.webp as 512 px lossless Terrarium DEM tiles. [Coverage](https://mapterhorn.com/) includes a global 30 m base and finer regional datasets. This version caps requests at z12 for consistent global use and overzooms thereafter. maplibre-contour generates isolines in a worker from zoom 8 and decodes z12 pixels for inspection. Heights can reflect vegetation or buildings. [Source licences](https://mapterhorn.com/attribution/) vary by dataset. The map links to the attribution list as described in the [FAQ](https://mapterhorn.com/faq/).
- [OpenFreeMap](https://openfreemap.org/quick_start/) supplies global OpenMapTiles vectors via https://tiles.openfreemap.org/planet and glyphs from its Liberty style. TileJSON provides attribution including [OpenStreetMap contributors, ODbL](https://www.openstreetmap.org/copyright). Coastlines and elevation pixels can disagree at the shore. Web Mercator clips polar regions.
- [Open-Meteo geocoding](https://open-meteo.com/en/docs/geocoding-api) uses GeoNames. Submitted queries go to the service. The [free endpoint](https://open-meteo.com/en/terms) is for non-commercial use. Replace it or arrange commercial access before commercial deployment.

Future work could add coverage-aware higher resolution DEMs, licensed bathymetry, improved regional label ranking, and device profiling on Android. Public services can be slow or unavailable. Some offshore DEM requests return 404 where the water layer covers the view.
