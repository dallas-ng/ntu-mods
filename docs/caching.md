# Caching

How browser, edge, Worker, and deploy-time caching work across `ntumods.com`, and the invariants that keep deploys, data refreshes, and navigation from breaking each other.

Code is the source of truth: headers live in [public/_headers](../public/_headers) and [src/lib/edge-cache.ts](../src/lib/edge-cache.ts), deploy purging in [scripts/cache-manifest.mjs](../scripts/cache-manifest.mjs) and [scripts/deploy.mjs](../scripts/deploy.mjs), and client JSON caching in [src/lib/data-cache.ts](../src/lib/data-cache.ts).

## Cache layers

| Layer                                     | Where configured                                                                                       | Scope                                                                                  | Invalidated by                                                                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Browser HTTP cache                        | `Cache-Control` in `public/_headers` and `src/lib/edge-cache.ts`                                       | Per user                                                                               | `max-age` expiry; HTML uses `max-age=0, must-revalidate`; `/_astro/*` is `immutable` (1 year)                             |
| Browser Cache Storage (`ntumods-data-v2`) | `src/lib/data-cache.ts`                                                                                | `/data/api/*` JSON (modules, indexes, exams, descriptions, status)                     | `X-Data-Version` match extends skip from 10 min to 24 h; background revalidation updates mounted hooks                    |
| Workers Cache (edge)                      | `wrangler.jsonc` (`cache.enabled: true`, `cross_version_cache: true`) + `Cloudflare-CDN-Cache-Control` | Static assets and Worker routes                                                        | `POST /api/cache-purge` (`ctx.cache.purge`) driven by `cache-manifest.json` diff on deploy                                |
| Worker `caches.default`                   | `src/lib/server/vacancy/feed.ts`                                                                       | Per-PoP sub-caches shared across routes (e.g. `/api/vacancies/[code]` and `POST /mcp`) | Keyed by `VACANCY_CACHE_VERSION` (code deploy auto-rotates); TTL-bound (`caches.default` cannot be purged by `Cache-Tag`) |
| Isolate memory                            | `src/worker.ts` (`cachedVacancyCodes`, `cachedClassKeys`)                                              | Per isolate lifetime                                                                   | New Worker version / isolate recycle                                                                                      |

## Header and TTL rules

### Split browser and edge headers (never use `s-maxage`)

Browser directives go in `Cache-Control`; Cloudflare edge directives go in `Cloudflare-CDN-Cache-Control` (stripped before replying to clients). Do not use `s-maxage`: RFC 9111 section 4.2.4 and Cloudflare Workers Cache treat `s-maxage` as disabling `stale-while-revalidate` and `stale-if-error`.

### Static assets (`public/_headers`)

- **HTML pages (`/*`):** `Cache-Control: public, max-age=0, must-revalidate`, `Cloudflare-CDN-Cache-Control: public, max-age=86400, stale-while-revalidate=604800`, `Cache-Tag: static-site` (with finer tags for `/`, `/mods`, `/mods/*`, `/articles`, `/articles/*`, `/tools`, etc. so purging an index never prefix-matches all child pages).
- **Hashed build assets (`/_astro/*`):** `Cache-Control: public, max-age=31536000, immutable`. Never purged.
- **Published JSON (`/data/api/*`):** `Cache-Control: public, max-age=300, stale-while-revalidate=604800`, `Cloudflare-CDN-Cache-Control: public, max-age=86400, stale-while-revalidate=604800`, plus build-time `X-Data-Version: <hash>` injected by `dataVersionHeader` in `astro.config.mjs`.
- **Static media & OG fonts:** `max-age=86400` browser / `max-age=604800` edge (`static-media`), and `max-age=604800` browser / `max-age=2592000` edge (`static-fonts`).
- **Deploy/check manifests (`/cache-manifest.json`, `/data-version.json`, `/semester-versions.json`, `/indexnow-manifest.json`, `/debug`, `/_agent-search/*`):** `Cache-Control: no-cache` (never cached at the edge).

**`_headers` gotcha:** Workers Static Assets merges matching blocks with commas (and evaluates rules in UTF-8 byte order, so `/` runs before `/*`). Any narrower rule that overrides caching must detach inherited headers first (`! Cache-Control`, `! Cloudflare-CDN-Cache-Control`, `! Cache-Tag`) before setting new values. Similarly, `astro.config.mjs` injects `X-Data-Version` inside the existing `/data/api/*` block because a second block for the same path would replace the first.

### Dynamic Worker routes (`src/lib/edge-cache.ts`)

- **On-demand course/API/MD/OG routes (`ON_DEMAND_CACHE_HEADERS`):** 1 h browser, 24 h edge + 30 d `stale-while-revalidate` and `stale-if-error`. Tagged by route (`route-module-api`, `route-module-md`, `route-module-html`, `route-programme-au`, `route-og`) and per course (`mod-<CODE>`).
- **Versioned OG cards (`?v=<hash>`):** `public, max-age=31536000, immutable` (`og-versioned`).
- **Vacancies (`VACANCY_CACHE_HEADERS`):** 60 s browser, 60 s edge + 5 min SWR + 1 h stale-if-error (`vacancies`). Per-course responses also use `caches.default` keyed by `VACANCY_CACHE_VERSION` (computed in `scripts/cache-manifest.mjs` from the transitive dependency graph) so deploys never serve pre-deploy shapes.
- **Walking routes (`WALK_CACHE_HEADERS`):** 1 d browser, 1 y edge (`walk`). Deliberately avoids `caches.default` so `Cache-Tag` purges work.
- **Archived offerings (`ARCHIVE_CACHE_HEADERS`):** 1 h browser, 30 d edge + 1 y SWR/stale-if-error (`archive`). Purged by `scripts/deploy-archive.mjs` after deploying `ntu-mods-archive`.
- **400/404 misses and junk probes (`MISS_CACHE_HEADERS`):** 5 min browser, 1 h edge (`not-found` for HTML 404).
- **Swap board (`SWAP_BOARD_CACHE_HEADERS` / `SWAP_BOARD_OFF_SEASON_CACHE_HEADERS`):** 60 s browser / 60 s edge + 60 s SWR while swaps are open, and 5 min browser / 1 h edge + 1 d SWR off-season (clamped so `max-age + SWR` never crosses `opensAt`, tagged `swap-board`).
- **Private/mutating routes (`/api/cache-purge`, `/api/swaps/*` except `/api/swaps/board`, `/cmd/*`, `/ingest/*`, `/mcp` errors):** `no-store` (or `private, no-store`).

## Deploy-time selective purging

`wrangler.jsonc` enables `cache: { enabled: true, cross_version_cache: true }`. Unchanged responses stay warm across deploys; only changed entries are purged:

1. `scripts/deploy.mjs` reads the live `/cache-manifest.json` before deploying.
2. `scripts/write-data-version.mjs` writes the new `dist/client/cache-manifest.json` (hashes of every static file and every dynamic `Cache-Tag`'s transitive import graph + headers + extra assets).
3. `wrangler deploy` publishes the new Worker version.
4. `diffCacheManifest()` computes only the changed `tags` and `pathPrefixes` (collapsing >100 course purges or >30 static files in a group into their coarse tag, batched at Cloudflare's 100-op limit).
5. **Two-pass purge:** Once the new `/cache-manifest.json` is observed live, `scripts/deploy.mjs` calls `POST /api/cache-purge` immediately (shrinking the window where `cross_version_cache` serves old HTML pointing to deleted `/_astro/*` chunks), then waits 15 s (`GLOBAL_PROPAGATION_SETTLE_MS`) and purges again to clear any straggler PoP that re-cached the previous version during rollout.
6. Archive deploys (`scripts/deploy-archive.mjs`) wait 15 s and purge the `archive` tag on `ntumods.com`.

## Stale-chunk recovery (`StaleChunkReload.astro`)

Open tabs (or any visitor served pre-purge HTML during the brief deploy rollout window) can reference deleted `/_astro/*` chunks. `src/astro/components/StaleChunkReload.astro` catches chunk load / hydration errors, re-fetches the current page with `cache: "no-store"` to check whether a newer build is live (ignoring ad blockers or flaky networks), and escalates:

1. First tries `location.reload()` if the normal URL already serves the new build.
2. Falls back to `location.replace` with a `_cb=<timestamp>` query parameter to bypass any stale edge entry (then strips `_cb` via `history.replaceState`), guarded per build in `sessionStorage` so broken chunks never loop.
3. Retries once after 3 s for critical island/asset failures in case a PoP is mid-rollout.

## Known traps and invariants

- **Never enable Cloudflare Speed Brain.** Speed Brain injects `Speculation-Rules: "/cdn-cgi/speculation"`, causing Chrome to send `Sec-Purpose: prefetch` on `mousedown`. Cloudflare refuses `Sec-Purpose: prefetch` on Workers / Workers Static Assets with `503` (`cf-speculation-refused: prefetch refused: disabled for worker requests`), which adds a wasted round-trip on every click and can stall navigation for up to 10 s if a prefetch hangs. Keep Speed Brain off in the Cloudflare dashboard (and keep `prefetch: false` in `astro.config.mjs`).
- **Understand what `hover-prefetch.ts` actually warms.** `src/astro/lib/hover-prefetch.ts` uses plain `fetch()` (so Cloudflare does not reject it with `503`). It does **not** warm the **browser** HTTP cache, because static HTML uses `Cache-Control: public, max-age=0, must-revalidate` (with no `ETag`/`Last-Modified`) and `Vary: Accept` (`fetch()` sends `Accept: */*` while navigation sends `Accept: text/html,...`). However, it **does** warm **Cloudflare's edge cache**: a `MISS` on a cold `/mods/*` page can take 500 ms to 6+ s, whereas the warmed `HIT` right after serves in ~60 to 90 ms (Cloudflare's edge caches HTML under the page URL separately from the `Accept: text/markdown` `.md` rewrite). Keep `hover-prefetch.ts` on for edge-warming, and do not expect browser-cache hits from it.
- **Do not set long browser `max-age` on static HTML.** Changing `/*` back to `max-age=3600` causes returning visitors to load stale HTML referencing deleted `/_astro/*` chunks after deploys (the regression fixed in PR #540).
- **Never put purgeable data in `caches.default` without a build-versioned key.** `ctx.cache.purge()` purges Workers Cache by tag/prefix, not `caches.default`. Any route using `caches.default` must either accept TTL-only expiry or include a build-computed version hash in its cache key (like `VACANCY_CACHE_VERSION`).
- **Keep `scripts/cache-manifest.mjs` in sync with new cached routes or `_headers` groups.** If you add a new Worker route with `Cloudflare-CDN-Cache-Control` or a new static `Cache-Tag` in `public/_headers`, register it in `scripts/cache-manifest.mjs` so deploys purge it when its inputs change.
- **Keep `CACHE_PURGE_TOKEN` identical** as both a Worker secret and a Workers Builds variable on `ntu-mods` and `ntu-mods-archive`.

## Recent cache PR history (Dec 2026 to Jan 2027)

- **#437 (2026-12-16):** Capped edge cache at 1 day, added `data-version.json` to purge only on data changes, versioned MCP cache by data, and added vacancy tab polling on sweep cadence.
- **#462 (2026-12-17):** Added `X-Data-Version` injection in `astro.config.mjs` so `src/lib/data-cache.ts` skips background JSON re-checks for 24 h when a stored copy matches the page's data version (falling back to 10 min otherwise).
- **#477 (2026-12-22):** Standardised REST API cache headers, error caching (`MISS_CACHE_HEADERS`), and shared response builders.
- **#488 (2026-12-23):** Introduced `StaleChunkReload.astro` to recover open tabs when old `/_astro/*` chunks are removed on deploy, and served `/.well-known/traffic-advice`.
- **#529 (2026-12-29):** Shifted junk 404s and static `/not-found` HTML to Workers Static Assets to cut Worker CPU, and moved cache purging ahead of IndexNow checks.
- **#533 (2026-12-30):** Enabled Workers Cache with `cross_version_cache: true`, split `Cache-Control` and `Cloudflare-CDN-Cache-Control` (dropping `s-maxage` so SWR works), replaced zone purge with surgical `Cache-Tag` / `pathPrefixes` purging via `POST /api/cache-purge` and `cache-manifest.json`, and added transitive `VACANCY_CACHE_VERSION` for `caches.default`.
- **#540 (2026-12-30):** Switched static HTML in `public/_headers` from `max-age=3600` to `max-age=0, must-revalidate`, added two-pass deploy purging (immediate + 15 s settle re-purge), and hardened `StaleChunkReload.astro` with `_cb` edge-cache bypass and 3 s rollout-lag retries.
