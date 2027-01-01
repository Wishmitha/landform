# Landform bathymetry deployment

The canonical production origin is `https://landform.earth`. Keep it and the original Vercel URL in the Worker allowlist. Vercel project routes set the canonical HTTP Link header on both homepages. The `www` host redirects to the apex with status 308 and needs no separate Worker access.

Vercel builds the Vite site from Git with `npm run build`. The production branch is main. Use only the [dev branch preview](https://landform-git-dev-wishmithas-projects.vercel.app) for this rollout. The stable branch URL and the production site are allowed by the Worker. Generated per-commit URLs do not inherit its origin. Local Vite still uses /bathymetry/v1 unless explicitly overridden.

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
node scripts/bathymetry/verify-host.mjs https://landform-bathymetry.wishmithas-projects.workers.dev/v1
```

The dry run is offline. Check reports missing keys and rejects remote conflicts using single-part object MD5s. Upload resumes missing keys with six transfers, eight checkers and bounded retries. It never deletes objects. JSON uses application/json and gzip blocks use application/octet-stream without Content-Encoding. The manifest is published last after verifying the payload. A changed inventory requires review, a fresh prefix and updated checks. Do not overwrite immutable files. The host check exercises OPTIONS, 404s, CORS, caching, exact bytes and gzip decoding for both JSON assets and all grids.

## Publish the Worker

Run `node scripts/bathymetry/build-worker.mjs > .bathymetry-cache/index.mjs` from the project root. The module embeds only grid dimensions and availability masks from the pinned manifest. Deploy index.mjs as a module Worker named landform-bathymetry, compatibility date 2027-01-01, with the R2 binding DEPTH pointing to landform-bathymetry. Use sampled observability (1% logs and traces). Enable its workers.dev route and leave individual version preview URLs disabled. Run the host check above against the deployed endpoint. No S3 credentials go into the Worker or Vercel.

Use `VITE_BATHYMETRY_URL=https://landform-bathymetry.wishmithas-projects.workers.dev/v1` in Preview scoped to dev, and in Production for the next main build. The Vercel website URL is unchanged. Rebuilding dev first allows testing before merge. The branch alias, production aliases and localhost or 127.0.0.1 on port 5173 are allowed. To roll back, restore the previous Vercel deployment and Worker version. Keep older objects available for clients with cached bundles.

## Exposure and costs

The Worker serves public data by GET and HEAD with OPTIONS for CORS. It provides no write or listing routes. CORS only limits browser access. Keep the R2 managed public URL disabled after cutover. The [Workers Free](https://developers.cloudflare.com/workers/platform/limits/) limit is 100,000 requests daily, including requests served from cache. Cloudflare [recommends a custom domain or route](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) for production. The free workers.dev hostname avoids a domain purchase for this personal atlas. Revisit before scaling.

[R2 Standard](https://developers.cloudflare.com/r2/pricing/) includes 10 GB-month, one million Class A requests and ten million Class B requests monthly across the account. The first upload needs approximately 29,899 writes plus listing, validation and possible retries. Expected incremental cost is zero if combined usage stays within those allowances. Egress is free. Public traffic can incur additional request charges.
