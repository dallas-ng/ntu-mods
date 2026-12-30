import {
  ARCHIVE_CACHE_HEADERS,
  CACHE_TAGS,
  MISS_CACHE_HEADERS,
  moduleCacheTag,
  withCacheTags
} from "@/lib/edge-cache"
import { MODULE_PAGE_PATH } from "@/lib/module-url"
import { DAILY } from "@/lib/pipelines"
import { CURRENT_SEM, TERM_PATTERN } from "@/lib/semester-terms"
import { readBuiltFile } from "@/lib/server/edge/built-file"
import { trailingSlashRedirect } from "@/lib/trailing-slash"

/**
 * The Worker entry (`main` in wrangler.jsonc). High-frequency lightweight
 * routes (/mcp, /ingest/_, /api/consent-region, /api/vacancies_,
 * /api/modules/*), redirects, junk 404s and archive proxies are handled here
 * before Astro is loaded, so isolates serving them or running cron triggers
 * never pay the Astro/React SSR cold start. Everything else falls through to
 * Astro's adapter, loaded lazily on first use.
 */

const ARCHIVE_OFFERING_PATH = new RegExp(
  `^/mods/[A-Z0-9]+/\\d{4}/(?:${TERM_PATTERN})(?:\\.md)?$`
)
const ARCHIVE_ASSET_PATH = /^\/_astro\//
const MODULE_PATH = /^\/mods\/([A-Za-z0-9]+)((?:\/[A-Za-z0-9]+)*)$/
const MODULE_MD_PATH = /^\/mods\/([^/]+)\.md$/
const OG_MODULE_PATH = /^\/og\/mods\/([^/]+)\.png$/
const OG_OFFERING_PATH = /^\/og\/mods\/([^/]+)\/([^/]+)\/([^/]+)\.png$/
const INGEST_METHODS = new Set(["GET", "POST", "HEAD", "OPTIONS"])

const JUNK_PREFIXES = ["/wp-admin", "/wp-content", "/wp-includes", "/wp-json"]
const PHP_SUFFIX = /\.php(?:\.(?:bak|old|save|swp|txt)|~)?$/i
const ASSET_NOT_FOUND_HEADERS = {
  "Cache-Control": "public, max-age=60"
} as const

let astroEntry:
  | Promise<{
      fetch: (
        req: Request,
        env: WorkerEnv,
        ctx: ExecutionContext
      ) => Promise<Response>
    }>
  | undefined
const loadAstro = () =>
  (astroEntry ??= import("@astrojs/cloudflare/entrypoints/server").then(
    (m) => m.default
  ))

function withNosniff(response: Response): Response {
  if (response.headers.has("X-Content-Type-Options")) return response
  const headers = new Headers(response.headers)
  headers.set("X-Content-Type-Options", "nosniff")
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  })
}

function redirectResponse(location: string, status: number): Response {
  return new Response(null, {
    status,
    headers: {
      Location: location,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=86400",
      "Cache-Tag": CACHE_TAGS.redirects
    }
  })
}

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

const DYNAMIC_ASTRO_PREFIXES = [
  "/api/",
  "/og/",
  "/.well-known/",
  "/_server-islands/"
]

function isDynamicAstroPath(pathname: string): boolean {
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

async function staticNotFoundResponse(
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

async function hasCourseAsset(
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
    return res.ok
  } catch {
    return true
  }
}

function notFoundResponse(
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

export function shouldProxyToArchive(
  method: string,
  pathname: string
): boolean {
  if (method !== "GET" && method !== "HEAD") return false
  return (
    ARCHIVE_OFFERING_PATH.test(pathname) || ARCHIVE_ASSET_PATH.test(pathname)
  )
}

/** When the refreshes are due, then twice an hour while the page is open. */
const isWatchdogTime = ({ cron, scheduledTime }: ScheduledController) =>
  cron === DAILY || Math.floor(scheduledTime / 60_000) % 30 === 5

// Built files are immutable for the lifetime of a deployed isolate; cache
// resolved values (never in-flight promises, which could wedge if a run is
// terminated mid-read) so cron ticks do not re-parse JSON.
let cachedVacancyCodes: string[] | undefined
let cachedClassKeys: Record<string, Record<string, true>> | undefined

/** The current semester's courses with classes (scripts/build-static-data.mts). */
async function vacancyCodes(): Promise<string[]> {
  if (cachedVacancyCodes) return cachedVacancyCodes
  const codes = await readBuiltFile<string[]>("/data/api/vacancy-codes.json")
  if (!codes) throw new Error("vacancy-codes.json is missing from this build")
  cachedVacancyCodes = codes
  return codes
}

/**
 * Only course -> index keys, dropping class slot payloads after the first
 * parse.
 */
async function currentClassKeys(): Promise<Record<
  string,
  Record<string, true>
> | null> {
  if (cachedClassKeys) return cachedClassKeys
  const indexes = await readBuiltFile<Record<string, Record<string, unknown>>>(
    `/data/api/indexes/${CURRENT_SEM}.json`
  )
  if (!indexes) return null
  const keys: Record<string, Record<string, true>> = {}
  for (const [code, byIndex] of Object.entries(indexes)) {
    const entry: Record<string, true> = {}
    for (const index of Object.keys(byIndex)) entry[index] = true
    keys[code] = entry
  }
  cachedClassKeys = keys
  return keys
}

async function checkPipelines(db: D1Database, env: WorkerEnv, now: number) {
  try {
    const [
      { githubGet, startWorkflow },
      { sendAlert },
      { readVersions },
      { runWatchdog },
      { checkRouter }
    ] = await Promise.all([
      import("@/lib/server/pipelines/github"),
      import("@/lib/server/pipelines/status"),
      import("@/lib/server/pipelines/match"),
      import("@/lib/server/pipelines/watchdog"),
      import("@/lib/server/walks")
    ])
    const state = await runWatchdog(
      {
        db,
        github: githubGet,
        send: sendAlert,
        sem: CURRENT_SEM,
        vacancySweepDisabled: Boolean(env.VACANCY_SWEEP_DISABLED),
        start: env.GITHUB_RUN_TOKEN ? startWorkflow : undefined,
        classes: currentClassKeys,
        versions: () => readVersions(env.ARCHIVE),
        checkRouter
      },
      now
    )
    const { problems, emailError, starts } = state
    const line = JSON.stringify({ watchdog: { problems, emailError, starts } })
    if (problems.length || emailError) console.error(line)
    else console.log(line)
  } catch (error) {
    console.error(JSON.stringify({ watchdog: "error", error: String(error) }))
  }
}

async function clearOldWalks(db: D1Database) {
  try {
    const { clearOldRoutes } = await import("@/lib/server/walks")
    const cleared = await clearOldRoutes(db)
    if (cleared) console.log(JSON.stringify({ oldWalksCleared: cleared }))
  } catch (error) {
    console.error(JSON.stringify({ oldWalks: "error", error: String(error) }))
  }
}

async function sweepVacancies(db: D1Database, now: number) {
  try {
    const [{ isPipelineOn }, { runVacancySweep }] = await Promise.all([
      import("@/lib/server/pipelines/switches"),
      import("@/lib/server/vacancy/sweep")
    ])
    const result = (await isPipelineOn(db, "vacancies"))
      ? await runVacancySweep({ db, codes: vacancyCodes }, now)
      : { status: "switched-off" as const }
    const line = JSON.stringify({ vacancySweep: result })
    // An alert is a standing problem, not routine: Workers Logs shows it
    // as an error so it can be filtered and flagged.
    if ("alert" in result && result.alert) console.error(line)
    else if (result.status === "db-busy") console.warn(line)
    else console.log(line)
  } catch (error) {
    console.error(
      JSON.stringify({ vacancySweep: "error", error: String(error) })
    )
  }
}

interface ScheduledController {
  scheduledTime: number
  cron: string
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void
  cache?: WorkersCache
}

async function runDirect(
  fn: () => Response | Promise<Response>
): Promise<Response> {
  try {
    return withNosniff(await fn())
  } catch (error) {
    console.error("[worker] direct route error", error)
    return new Response("Internal Server Error", {
      status: 500,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store"
      }
    })
  }
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url)
    const pathname = url.pathname
    if (pathname === "/mcp") {
      const { handleMcpRequest } = await import("@/lib/server/mcp/runtime")
      return handleMcpRequest(request, url.origin)
    }
    if (pathname === "/api/cache-purge" && request.method === "POST") {
      return runDirect(async () => {
        const { handleCachePurge } =
          await import("@/astro/pages/api/cache-purge")
        return handleCachePurge(request, ctx.cache)
      })
    }
    if (
      (request.method === "GET" || request.method === "HEAD") &&
      isJunkPath(pathname)
    ) {
      return notFoundResponse(request.method, MISS_CACHE_HEADERS)
    }
    if (pathname.startsWith("/ingest/") && INGEST_METHODS.has(request.method)) {
      return runDirect(async () => {
        const { GET } = await import("@/astro/pages/ingest/[...path]")
        return GET({
          params: { path: pathname.slice("/ingest/".length) },
          request,
          url
        } as unknown as Parameters<typeof GET>[0])
      })
    }
    const slashless = trailingSlashRedirect(pathname, url.search)
    if (slashless) {
      return redirectResponse(slashless, request.method === "GET" ? 301 : 308)
    }
    const moduleMatch = MODULE_PATH.exec(pathname)
    if (moduleMatch) {
      const [, code, rest] = moduleMatch
      if (code !== code.toUpperCase()) {
        return redirectResponse(
          `/mods/${code.toUpperCase()}${rest}${url.search}`,
          301
        )
      }
    }
    if (pathname === "/api/article-views") {
      if (request.method === "GET") {
        return runDirect(async () => {
          const { GET } = await import("@/astro/pages/api/article-views")
          return GET({ request, url } as unknown as Parameters<typeof GET>[0])
        })
      }
      if (request.method === "POST") {
        return runDirect(async () => {
          const { POST } = await import("@/astro/pages/api/article-views")
          return POST({ request, url } as unknown as Parameters<typeof POST>[0])
        })
      }
    }
    // Percent-encoded paths fall through to Astro for consistent decoding.
    if (request.method === "GET" && !pathname.includes("%")) {
      if (pathname === "/api/consent-region") {
        return runDirect(async () => {
          const { GET } = await import("@/astro/pages/api/consent-region")
          return GET({ request, url } as unknown as Parameters<typeof GET>[0])
        })
      }
      if (pathname === "/api/vacancies") {
        return runDirect(async () => {
          const { GET } = await import("@/astro/pages/api/vacancies")
          return GET({ request, url } as unknown as Parameters<typeof GET>[0])
        })
      }
      if (pathname.startsWith("/api/vacancies/")) {
        const code = pathname.slice("/api/vacancies/".length)
        if (code && !code.includes("/") && code !== "history") {
          return runDirect(async () => {
            const { GET } = await import("@/astro/pages/api/vacancies/[code]")
            return GET({
              params: { code },
              request,
              url
            } as unknown as Parameters<typeof GET>[0])
          })
        }
      }
      if (pathname.startsWith("/api/modules/")) {
        const code = pathname.slice("/api/modules/".length)
        if (code && !code.includes("/")) {
          return runDirect(async () => {
            const { GET } = await import("@/astro/pages/api/modules/[code]")
            return GET({
              params: { code },
              request,
              url
            } as unknown as Parameters<typeof GET>[0])
          })
        }
      }
      if (pathname === "/api/walk") {
        return runDirect(async () => {
          const { GET } = await import("@/astro/pages/api/walk")
          return GET({ request, url } as unknown as Parameters<typeof GET>[0])
        })
      }
      if (pathname === "/api/programme-au") {
        return runDirect(async () => {
          const { GET } = await import("@/astro/pages/api/programme-au")
          return GET({ request, url } as unknown as Parameters<typeof GET>[0])
        })
      }
      if (pathname === "/og/calendar.png") {
        return runDirect(async () => {
          const { GET } = await import("@/astro/pages/og/calendar.png")
          return GET({ request, url } as unknown as Parameters<typeof GET>[0])
        })
      }
      const ogMod = OG_MODULE_PATH.exec(pathname)
      if (ogMod) {
        return runDirect(async () => {
          const { GET } = await import("@/astro/pages/og/mods/[code].png")
          return GET({
            params: { code: ogMod[1] },
            request,
            url
          } as unknown as Parameters<typeof GET>[0])
        })
      }
      const ogOff = OG_OFFERING_PATH.exec(pathname)
      if (ogOff) {
        return runDirect(async () => {
          const { GET } =
            await import("@/astro/pages/og/mods/[code]/[year]/[semester].png")
          return GET({
            params: { code: ogOff[1], year: ogOff[2], semester: ogOff[3] },
            request,
            url
          } as unknown as Parameters<typeof GET>[0])
        })
      }
      const modMd = MODULE_MD_PATH.exec(pathname)
      if (modMd) {
        return runDirect(async () => {
          const { GET } = await import("@/astro/pages/mods/[module].md")
          return GET({
            params: { module: modMd[1] },
            request,
            url
          } as unknown as Parameters<typeof GET>[0])
        })
      }
    }
    const isOfferingPath = ARCHIVE_OFFERING_PATH.test(pathname)
    let archiveFallback = false
    if (env.ARCHIVE && shouldProxyToArchive(request.method, pathname)) {
      let res: Response | undefined
      let err: unknown
      try {
        res = await env.ARCHIVE.fetch(request)
        if (res.ok || res.status === 304) {
          const headers = new Headers(res.headers)
          headers.set("X-Archive-Hit", "1")
          if (res.ok && isOfferingPath) {
            for (const [name, value] of Object.entries(ARCHIVE_CACHE_HEADERS)) {
              headers.set(name, value)
            }
          }
          return new Response(res.status === 304 ? null : res.body, {
            status: res.status,
            statusText: res.statusText,
            headers
          })
        }
      } catch (error) {
        err = error
      }
      void res?.body?.cancel?.()
      // Static assets are served before the Worker, so a missing /_astro/*
      // file is final; do not repeat the lookup inside Astro.
      if (res?.status === 404 && ARCHIVE_ASSET_PATH.test(pathname)) {
        return notFoundResponse(request.method, ASSET_NOT_FOUND_HEADERS)
      }
      archiveFallback = true
      if (isOfferingPath) {
        const log =
          err || (res && res.status >= 500) ? console.error : console.warn
        log(
          JSON.stringify({
            archiveFallback: true,
            pathname,
            status: res?.status ?? "error",
            error: err ? String(err) : undefined
          })
        )
      }
      // Fall through to Astro below.
    }
    // Serve the prerendered /not-found shell directly from ASSETS for unknown
    // GET/HEAD URLs (and nonexistent module codes) so typos and scanners never
    // load the ~1.6 MB Astro/React SSR runtime.
    if (
      env.ASSETS &&
      (request.method === "GET" || request.method === "HEAD") &&
      !isDynamicAstroPath(pathname)
    ) {
      const modPage = MODULE_PAGE_PATH.exec(pathname)
      const needsAstro = modPage
        ? await hasCourseAsset(modPage[1], env.ASSETS)
        : false
      if (!needsAstro) {
        const html404 = await staticNotFoundResponse(
          request.method,
          env.ASSETS,
          modPage?.[1]
        )
        if (html404) return html404
      }
    }
    const astro = await loadAstro()
    const response = await astro.fetch(request, env, ctx)
    if (archiveFallback && isOfferingPath) {
      const headers = new Headers(response.headers)
      headers.set("X-Archive-Fallback", "1")
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers
      })
    }
    return response
  },

  async scheduled(
    controller: ScheduledController,
    env: WorkerEnv,
    ctx: ExecutionContext
  ) {
    if (!env.DB) return
    if (isWatchdogTime(controller)) {
      ctx.waitUntil(checkPipelines(env.DB, env, controller.scheduledTime))
      ctx.waitUntil(clearOldWalks(env.DB))
    }
    if (env.VACANCY_SWEEP_DISABLED) return
    ctx.waitUntil(sweepVacancies(env.DB, controller.scheduledTime))
  }
}
