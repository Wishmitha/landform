# Worldwide boundary-label verification

## What failed

The baseline used the OpenFreeMap planet boundary layer for the strokes and separate polygons for names. Chrome showed visible level 4 lines at zoom 8 in all five reported countries. The old loader generated subnational candidates only from the three entries in the regional override table. The original polygon manifest also contained only those three countries. It did not attempt a failing request for the missing countries. It never requested them. Canada sometimes loaded a nearby US shard. Changing label opacity or waiting longer could not fix this.

On the India–Bangladesh border, the tile sample had numeric level 2 with BGD on one side and an absent code on the other. The international loader rejected these features before requesting either country mask. Sampled codes were already ISO3. An ISO mismatch was not the primary failure. The new loader also supports ISO2 aliases and checks all available codes. It excludes flagged disputes, never assumes an owner from coordinate order and requires a distinct polygon under each label.

## Actual results

Each row passed in a separate Chrome browser context at 1080 × 760. The checks read the rendered text and reprojected the actual DOM centres for an independent winding-number test against the packaged polygons. Zoom values are target views, not guaranteed minimum zooms. The underlying vector tiles can change between runs.

| Displayed pair | Zoom | Visible line and ownership | Diagnosis |
| --- | ---: | --- | --- |
| Maharashtra / Gujarat | 8 | OSM 4, IND ADM1 (2011) | Missing national subdivision dataset and mapping. Both state names resolved. |
| India / Bangladesh | 8 | OSM 2, Natural Earth country masks | One-sided codes previously caused rejection. Also verified Khulna / Dhaka from BGD ADM1 (2015), previously absent. |
| New South Wales / Victoria | 8 | OSM 4, AUS ADM1 (2021) | No Australian polygons requested in baseline. State names verified across the Murray. |
| Ontario / Quebec | 8 | OSM 4, CAN ADM1 (2023) | The US file returned by the old viewport search could not identify Canadian provinces. |
| Guangdong / Hunan | 8 | OSM 4, CHN ADM1 (2019) | Missing country coverage plus a source name of “Guangzhou Province”. A worldwide reciprocal area-overlap check supplied the matching Natural Earth English name. |
| São Paulo / Minas Gerais | 8 | OSM 4, BRA ADM1 (2006) | Missing coverage. Crowded terrain labels initially blocked this pair even after the data was available. Testing rotated text strips and alternate bearings recovered it. |
| Kiambu / Murang'a | 8 | OSM 4, KEN ADM1 (2020) | National masks for a nearby border could not identify counties. The same global loader now handles them. |
| Galle / Matara | 11 | OSM 5, LKA ADM2 (2017) | Existing working pair retained, also checked with animation and at zoom 16. |
| Galle / Kalutara | 10 | OSM 4, LKA ADM2 (2017) | The line had only the highest administrative priority. The loader now tests distinct children along it as well as Southern / Western Province. |
| Florida / Alabama | 9 | OSM 4, USA ADM1 (2018) | Existing working state pair retained. |
| Santa Rosa / Okaloosa | 10 | OSM 6, USA ADM2 (2018) | Existing working county pair retained. |
| England / Scotland | 8 | OSM 4, GBR ADM1 (2021) | Existing constituent-country pair retained. |
| North Yorkshire / Darlington | 10 | OSM 5, GBR ADM2 (2019) | The old UK mapping skipped level 5 while nearby level 6 pairs worked. Generic candidate levels and independent membership checks now handle both. |
| France / Germany | 8 | OSM 2, Natural Earth country masks | An additional international test with incomplete codes on some segments. |

## Reproduction and limits

Run the commands in [README.md](README.md). The global test crosses a Web Mercator tile boundary and zooms 8 → 9 → 8 in both the Indian state and international border cases. The z9 views also produced second-level names. The existing suites check the elevation legend, inspection, contour labels, toggles, rotation, phone layout and search. Offshore terrain tile 404s still occur separately from polygon requests.

The data audit decoded every indexed TopoJSON file, checked stable IDs and properties and found no missing or unindexed files. Runtime diagnostics distinguish unavailable levels, missing names, failed requests, absent shared arcs, mismatched polygons, duplicate pairs and collisions. The archived [coverage metadata](public/admin/world/sources.json) includes source years, licensing and counts for partial layers. These tests are a sample, not verification of every worldwide boundary. A missing label is preferable to an unsupported jurisdiction claim.

## Stability pass against d122bed

At zoom 12.4 near Utrecht and zoom 12 near São Paulo, the baseline saw OSM level 8 linework but requested no subdivision polygons. Both sources describe municipalities at ADM2 and publish no ADM3. The generic fallback now considers ADM2 on level 8 from zoom 11 only when the source explicitly identifies municipalities, has no ADM3 metadata and no existing override applies. The ordinary shared-arc, containment, spacing and collision checks still apply. The line style and the label budget are unchanged.

The new cold-start cases check Utrecht–Bunnik and São Paulo–Guarulhos. The Utrecht case delays and fails one polygon request with HTTP 503, checks recovery without a camera event, pans west and returns. A separate delayed-response check at Matara zoom 13.1 reproduced a missing ADM4 group after idle on the baseline. One shared retry restored the group. Persistent errors still appear in diagnostics. A missing file (404) does not trigger a retry.

A coarse shard extent can include remote polygon parts. For example, the baseline selected island data while viewing Kenya. The loader still uses the existing index and cache, but only parts intersecting the current view enter placement. The cache retains all parts for subsequent pans. Completion of the optional area-name source now triggers the same collision recheck as the boundary sources.

Some visible lines intentionally have no paired text. In Matara the fine lines appear before the ADM4 label threshold of zoom 13. In the North Yorkshire sample, local level 10 lines have no corresponding ADM4 file. In the southern China sample the loaded county polygons did not reliably straddle the visible lines at zoom 12. No new names, source geometry or weaker tests were introduced for these gaps.
