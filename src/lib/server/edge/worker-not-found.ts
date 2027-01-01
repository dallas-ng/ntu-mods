import {
  CACHE_TAGS,
  MISS_CACHE_HEADERS,
  moduleCacheTag,
  withCacheTags
} from "@/lib/edge-cache"

const JUNK_PREFIXES = ["/wp-admin", "/wp-content", "/wp-includes", "/wp-json"]
const PHP_SUFFIX = /\.php(?:\.(?:bak|old|save|swp|txt)|~)?$/i
// Never kept: mid-deploy, a new page can ask an old Worker for its scripts, and
// a saved 404 would leave the page dead after the new Worker has them.
export const ASSET_NOT_FOUND_HEADERS = {
  "Cache-Control": "no-store"
} as const

const DYNAMIC_ASTRO_PREFIXES = [
  "/api/",
  "/og/",
  "/index-marketplace/",
  "/.well-known/",
  "/_server-islands/"
]

// Paths this site can never serve: answer them without an archive or Astro
// lookup, which would only add a second 404 span.
export function isJunkPath(pathname: string): boolean {
  if (pathname.startsWith("/_next/")) return true
  if (PHP_SUFFIX.test(pathname)) return true
  if (
    JUNK_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    )
  ) {
    return true
  }
  if (pathname === "/.well-known" || pathname.startsWith("/.well-known/")) {
    return false
  }
  return pathname.split("/").some((segment) => segment.startsWith("."))
}

export function isDynamicAstroPath(pathname: string): boolean {
  if (
    pathname === "/cmd" ||
    pathname === "/404" ||
    pathname === "/_image" ||
    (pathname.startsWith("/mods/") && pathname.endsWith(".md"))
  ) {
    return true
  }
  return DYNAMIC_ASTRO_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

export async function hasCourseAsset(
  code: string,
  assets: WorkerEnv["ASSETS"]
): Promise<boolean> {
  if (!assets) return true
  try {
    const res = await assets.fetch(
      new Request(`https://assets/data/api/courses/${code}.json`, {
        method: "HEAD"
      })
    )
    void res.body?.cancel?.()
    return res.status !== 404
  } catch {
    return true
  }
}

export function notFoundResponse(
  method: string,
  cacheHeaders: Record<string, string>
): Response {
  return new Response(method === "HEAD" ? null : "Not found", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
      "Cache-Tag": CACHE_TAGS.notFound,
      ...cacheHeaders
    }
  })
}

export async function staticNotFoundResponse(
  method: string,
  assets: WorkerEnv["ASSETS"],
  modCode?: string
): Promise<Response | null> {
  if (!assets) return null
  try {
    const res = await assets.fetch(
      new Request("https://assets/not-found", {
        method: method === "HEAD" ? "HEAD" : "GET"
      })
    )
    if (!res.ok) {
      void res.body?.cancel?.()
      return null
    }
    const cacheHeaders = modCode
      ? withCacheTags(
          MISS_CACHE_HEADERS,
          CACHE_TAGS.courseData,
          moduleCacheTag(modCode),
          CACHE_TAGS.routeModuleHtml,
          CACHE_TAGS.notFound
        )
      : withCacheTags(MISS_CACHE_HEADERS, CACHE_TAGS.notFound)
    return new Response(method === "HEAD" ? null : res.body, {
      status: 404,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex",
        ...cacheHeaders
      }
    })
  } catch {
    return null
  }
}
