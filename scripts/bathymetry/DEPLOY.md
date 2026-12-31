# Landform bathymetry preview

Vercel builds the Vite site from Git with `npm run build`. The production branch is main. Use only the [dev branch preview](https://landform-git-dev-wishmithas-projects.vercel.app) for this rollout. The stable branch URL has a CORS rule. Generated per-commit URLs do not inherit its origin. Local Vite still uses /bathymetry/v1 unless explicitly overridden.

The private preparation cache and the generated public/bathymetry tree are Git-ignored. The CLI upload exclusions in .vercelignore also cover local builds and caches. Never deploy a prebuilt local dist containing bathymetry. Use Git deployments. A clean checkout has the ordinary admin, features, serif and HTML assets only.

## Reviewed snapshot

The v1 payload contains 29,897 numeric gzip blocks, manifest.json and features.json (62 undersea features), totalling 3,792,044,780 bytes. The uploader checks every manifest bit, decompressed length and a pinned SHA-256 inventory of sorted paths and file hashes. Only these reviewed objects are publishable. See [atlas attribution](../../public/depth-sources.html).

- [GEBCO](https://www.gebco.net/data-products/gridded-bathymetry/terms-of-use) permits redistribution and adaptation of the public-domain grid with credit, no implied endorsement and no navigation use.
- [NOAA NCEI](https://www.ncei.noaa.gov/products/great-lakes-bathymetry) describes US copyright status under data usage restrictions and requests credit. Cite the four published lake grids and identify Superior as a draft.
- [GLOBathy](https://doi.org/10.6084/m9.figshare.c.5243309.v1) raster file 28919850 is CC0. [HydroLAKES](https://www.hydrosheds.org/products/hydrolakes) identifiers carry CC BY 4.0 attribution.
- [Official IHO-IOC GEBCO gazetteer service](https://www.arcgis.com/home/item.html?id=f09d579c68b84c5184fef1ac69ea7b24) requests the gazetteer citation for reproduction. Landform selects trenches and deeps and derives representative markers and local grid depths.

## Publish from the repository root

Use Python 3.10+ and rclone (tested with 1.76.1). Install rclone on PATH or place the verified executable in .bathymetry-cache/tools/rclone. Use a short-lived [R2 Object Read & Write token](https://developers.cloudflare.com/r2/api/tokens/) scoped only to landform-bathymetry. Supply R2_ENDPOINT (account S3 HTTPS origin), R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY via a local secret manager or restricted shell environment. The optional local credential file ~/.config/landform/r2-upload.json must be private (0600) with endpoint, access and secret fields. Never use VITE_ for credentials. Revoke the token and remove the private file after verification.

```sh
python3 scripts/bathymetry/publish.py --dry-run
python3 scripts/bathymetry/publish.py --check
python3 scripts/bathymetry/publish.py --upload
python3 scripts/bathymetry/publish.py --check
node scripts/bathymetry/verify-host.mjs https://pub-9eb0c3517fd94a639a06874e5b4f659b.r2.dev/v1
```

The dry run is offline. Check reports missing keys and rejects remote conflicts using single-part object MD5s. Upload resumes missing keys with six transfers, eight checkers and bounded retries. It never deletes objects. JSON uses application/json and gzip blocks use application/octet-stream without Content-Encoding. The manifest is published last after verifying the payload. A changed inventory requires review, a fresh prefix and updated checks. Do not overwrite immutable files. The host check exercises OPTIONS, 404s, CORS, caching, exact bytes and gzip decoding for both JSON assets and all grids.

Set only Vercel Preview → dev → VITE_BATHYMETRY_URL to the verified HTTPS URL ending in /v1 and rebuild dev. Verify requests from the branch alias in the browser, pan back to check reuse, inspect a lake and Challenger Deep, and draw a coast-crossing profile. Check the plain water fallback by blocking the manifest and individual blocks separately. Remove the branch variable and rebuild dev to roll back. Leave production unchanged.

## Exposure and costs

[The managed r2.dev URL](https://developers.cloudflare.com/r2/buckets/public-buckets/) is public and rate-limited. CORS limits browser reads, not direct access. Store only reviewed public files in this bucket. GET and HEAD are allowed for the dev alias and localhost or 127.0.0.1 on port 5173. No public listing or write route is needed. For production, keep the Vercel site URL and evaluate a custom data hostname or disable public R2 access and bind a private bucket to a read-only Worker with path validation, caching and restricted methods. The [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) limit is 100,000 requests daily.

[R2 Standard](https://developers.cloudflare.com/r2/pricing/) includes 10 GB-month, one million Class A requests and ten million Class B requests monthly across the account. The first upload needs approximately 29,899 writes plus listing, validation and possible retries. Expected incremental cost is zero if combined usage stays within those allowances. Egress is free. Public traffic can incur additional request charges.
