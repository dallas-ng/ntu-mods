/**
 * Cache headers and tags for responses rendered by the Worker.
 *
 * Workers Cache is enabled in wrangler.jsonc with `cross_version_cache: true`,
 * so deploys keep unchanged responses warm and scripts/deploy.mjs purges only
 * changed `Cache-Tag` entries via `POST /api/cache-purge` (`ctx.cache.purge`).
 * Browser and edge directives are split across `Cache-Control` and
 * `Cloudflare-CDN-Cache-Control` (which Cloudflare strips before replying to
 * clients) instead of using `s-maxage`: RFC 9111 §4.2.4 and Cloudflare's
 * Workers Cache treat `s-maxage` as disabling `stale-while-revalidate` and
 * `stale-if-error`.
 */
export interface EdgeCacheOptions {
  swr?: number
  staleIfError?: number
}

export const CACHE_TAGS = {
  courseData: "course-data",
  programmeAu: "programme-au",
  routeModuleApi: "route-module-api",
  routeModuleMd: "route-module-md",
  routeModuleHtml: "route-module-html",
  routeProgrammeAu: "route-programme-au",
  routeOg: "route-og",
  ogVersioned: "og-versioned",
  ogCalendar: "og-calendar",
  walk: "walk",
  archive: "archive",
  posthogAssets: "posthog-assets",
  vacancies: "vacancies",
  swapBoard: "swap-board",
  articleViews: "article-views",
  notFound: "not-found",
  redirects: "redirects"
} as const

/** Cache-Tag for a single course code (case-insensitive at purge time). */
export const moduleCacheTag = (code: string) => `mod-${code.toUpperCase()}`

/** Attach comma-separated `Cache-Tag` values to a response header object. */
export const withCacheTags = (
  headers: Readonly<Record<string, string>>,
  ...tags: string[]
): Record<string, string> => ({
  ...headers,
  "Cache-Tag": tags.join(",")
})

/** Build split browser + Cloudflare edge cache headers without `s-maxage`. */
export function edgeCacheHeaders(
  browserMaxAge: number,
  edgeMaxAge: number,
  { swr, staleIfError }: EdgeCacheOptions = {}
): Record<string, string> {
  const edge = [`public`, `max-age=${edgeMaxAge}`]
  if (swr !== undefined) edge.push(`stale-while-revalidate=${swr}`)
  if (staleIfError !== undefined) edge.push(`stale-if-error=${staleIfError}`)
  return {
    "Cache-Control": `public, max-age=${browserMaxAge}`,
    "Cloudflare-CDN-Cache-Control": edge.join(", ")
  }
}

export const ON_DEMAND_BROWSER_MAX_AGE_SECONDS = 3600
export const ON_DEMAND_EDGE_MAX_AGE_SECONDS = 86400
export const ON_DEMAND_SWR_SECONDS = 2592000

export const ON_DEMAND_CACHE_CONTROL = `public, max-age=${ON_DEMAND_BROWSER_MAX_AGE_SECONDS}`
export const ON_DEMAND_EDGE_CACHE_CONTROL = `public, max-age=${ON_DEMAND_EDGE_MAX_AGE_SECONDS}, stale-while-revalidate=${ON_DEMAND_SWR_SECONDS}, stale-if-error=${ON_DEMAND_SWR_SECONDS}`
export const ON_DEMAND_CACHE_HEADERS = {
  "Cache-Control": ON_DEMAND_CACHE_CONTROL,
  "Cloudflare-CDN-Cache-Control": ON_DEMAND_EDGE_CACHE_CONTROL
} as const

/** The edge copy of the vacancy feed is refreshed at most once a minute. */
export const VACANCY_CACHE_MAX_AGE_SECONDS = 60
export const VACANCY_SWR_SECONDS = 300
export const VACANCY_STALE_IF_ERROR_SECONDS = 3600
export const VACANCY_CACHE_CONTROL = `public, max-age=${VACANCY_CACHE_MAX_AGE_SECONDS}`
export const VACANCY_EDGE_CACHE_CONTROL = `public, max-age=${VACANCY_CACHE_MAX_AGE_SECONDS}, stale-while-revalidate=${VACANCY_SWR_SECONDS}, stale-if-error=${VACANCY_STALE_IF_ERROR_SECONDS}`
export const VACANCY_CACHE_HEADERS = {
  "Cache-Control": VACANCY_CACHE_CONTROL,
  "Cloudflare-CDN-Cache-Control": VACANCY_EDGE_CACHE_CONTROL,
  "Cache-Tag": CACHE_TAGS.vacancies
} as const

/** The public swap board while swaps are open: refreshed at most once a minute. */
export const SWAP_BOARD_CACHE_HEADERS = {
  "Cache-Control": "public, max-age=60",
  "Cloudflare-CDN-Cache-Control":
    "public, max-age=60, stale-while-revalidate=300, stale-if-error=3600",
  "Cache-Tag": CACHE_TAGS.swapBoard
} as const

/** Off-season swap board: changes rarely, so cache longer in browser and edge. */
export const SWAP_BOARD_OFF_SEASON_CACHE_HEADERS = {
  "Cache-Control": "public, max-age=300",
  "Cloudflare-CDN-Cache-Control":
    "public, max-age=3600, stale-while-revalidate=86400, stale-if-error=86400",
  "Cache-Tag": CACHE_TAGS.swapBoard
} as const

/** Cached 400/404 misses and junk probes on public lookup routes. */
export const MISS_CACHE_HEADERS = {
  "Cache-Control": "public, max-age=300",
  "Cloudflare-CDN-Cache-Control": "public, max-age=3600"
} as const

/** Immutable archived semester offerings proxied from ntu-mods-archive. */
export const ARCHIVE_CACHE_HEADERS = {
  "Cache-Control": "public, max-age=3600",
  "Cloudflare-CDN-Cache-Control":
    "public, max-age=2592000, stale-while-revalidate=31536000, stale-if-error=31536000",
  "Cache-Tag": CACHE_TAGS.archive
} as const

/** Campus walking routes: 1 day in browsers, 1 year at the edge. */
export const WALK_CACHE_HEADERS = {
  "Cache-Control": "public, max-age=86400",
  "Cloudflare-CDN-Cache-Control":
    "public, max-age=31536000, stale-if-error=31536000",
  "Cache-Tag": CACHE_TAGS.walk
} as const

/** Article view counts list: 5 minutes fresh, 1 hour SWR at the edge. */
export const ARTICLE_VIEWS_CACHE_HEADERS = {
  "Cache-Control": "public, max-age=300",
  "Cloudflare-CDN-Cache-Control":
    "public, max-age=300, stale-while-revalidate=3600, stale-if-error=86400",
  "Cache-Tag": CACHE_TAGS.articleViews
} as const

/** Proxied PostHog static SDK assets and config. */
export const POSTHOG_ASSET_CACHE_HEADERS = {
  "Cache-Control": "public, max-age=300",
  "Cloudflare-CDN-Cache-Control":
    "public, max-age=3600, stale-while-revalidate=86400, stale-if-error=86400",
  "Cache-Tag": CACHE_TAGS.posthogAssets
} as const

/** Content-hashed social cards (`?v=<hash>`): immutable in browser and edge. */
export const VERSIONED_CARD_CACHE_HEADERS = {
  "Cache-Control": "public, max-age=31536000, immutable",
  "Cache-Tag": CACHE_TAGS.ogVersioned
} as const

const formatCacheDuration = (seconds: number): string => {
  if (seconds % 86400 === 0) {
    const days = seconds / 86400
    return days === 1 ? "a day" : `${days} days`
  }
  if (seconds % 3600 === 0) {
    const hours = seconds / 3600
    return hours === 1 ? "an hour" : `${hours} hours`
  }
  const minutes = Math.round(seconds / 60)
  return minutes === 1 ? "a minute" : `${minutes} minutes`
}

/** Human-readable lifetimes derived from the Cache-Control seconds above. */
export const ON_DEMAND_CACHE_COPY = {
  browser: formatCacheDuration(ON_DEMAND_BROWSER_MAX_AGE_SECONDS),
  edge: formatCacheDuration(ON_DEMAND_EDGE_MAX_AGE_SECONDS),
  stale: `up to ${formatCacheDuration(ON_DEMAND_SWR_SECONDS)}`
} as const

export const VACANCY_CACHE_COPY = formatCacheDuration(
  VACANCY_CACHE_MAX_AGE_SECONDS
)
