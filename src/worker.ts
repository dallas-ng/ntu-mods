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
const INGEST_METHODS = new Set(["GET", "POST", "HEAD", "OPTIONS"])

const JUNK_PREFIXES = ["/wp-admin", "/wp-content", "/wp-includes", "/wp-json"]
const PHP_SUFFIX = /\.php(?:\.(?:bak|old|save|swp|txt)|~)?$/i
const JUNK_NOT_FOUND_CACHE = "public, max-age=300, s-maxage=3600"
const ASSET_NOT_FOUND_CACHE = "public, max-age=60"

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
      "X-Content-Type-Options": "nosniff"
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

function notFoundResponse(method: string, cacheControl: string): Response {
  return new Response(method === "HEAD" ? null : "Not found", {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex",
      "Cache-Control": cacheControl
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

// Built files are immutable for the lifetime of a deployed isolate; memoise
// them so cron runs do not re-parse JSON on every tick.
let cachedVacancyCodes: Promise<string[]> | undefined
let cachedClassKeys:
  Promise<Record<string, Record<string, true>> | null> | undefined

/** The current semester's courses with classes (scripts/build-static-data.mts). */
function vacancyCodes(): Promise<string[]> {
  return (cachedVacancyCodes ??= readBuiltFile<string[]>(
    "/data/api/vacancy-codes.json"
  )
    .then((codes) => {
      if (!codes)
        throw new Error("vacancy-codes.json is missing from this build")
      return codes
    })
    .catch((error) => {
      cachedVacancyCodes = undefined
      throw error
    }))
}

/**
 * Only course -> index keys, dropping class slot payloads after the first
 * parse.
 */
function currentClassKeys(): Promise<Record<
  string,
  Record<string, true>
> | null> {
  return (cachedClassKeys ??= readBuiltFile<
    Record<string, Record<string, unknown>>
  >(`/data/api/indexes/${CURRENT_SEM}.json`)
    .then((indexes) => {
      if (!indexes) return null
      const keys: Record<string, Record<string, true>> = {}
      for (const [code, byIndex] of Object.entries(indexes)) {
        const entry: Record<string, true> = {}
        for (const index of Object.keys(byIndex)) entry[index] = true
        keys[code] = entry
      }
      return keys
    })
    .catch((error) => {
      cachedClassKeys = undefined
      throw error
    }))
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
    if (
      (request.method === "GET" || request.method === "HEAD") &&
      isJunkPath(pathname)
    ) {
      return notFoundResponse(request.method, JUNK_NOT_FOUND_CACHE)
    }
    if (pathname.startsWith("/ingest/") && INGEST_METHODS.has(request.method)) {
      const { GET } = await import("@/astro/pages/ingest/[...path]")
      const response = await GET({
        params: { path: pathname.slice("/ingest/".length) },
        request,
        url
      } as unknown as Parameters<typeof GET>[0])
      return withNosniff(response)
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
        const { GET } = await import("@/astro/pages/api/article-views")
        return GET({ request, url } as unknown as Parameters<typeof GET>[0])
      }
      if (request.method === "POST") {
        const { POST } = await import("@/astro/pages/api/article-views")
        return POST({ request, url } as unknown as Parameters<typeof POST>[0])
      }
    }
    if (request.method === "GET") {
      if (pathname === "/api/consent-region") {
        const { GET } = await import("@/astro/pages/api/consent-region")
        return GET({ request, url } as unknown as Parameters<typeof GET>[0])
      }
      if (pathname === "/api/vacancies") {
        const { GET } = await import("@/astro/pages/api/vacancies")
        return GET({ request, url } as unknown as Parameters<typeof GET>[0])
      }
      if (pathname.startsWith("/api/vacancies/")) {
        const code = pathname.slice("/api/vacancies/".length)
        if (code && !code.includes("/") && code !== "history") {
          const { GET } = await import("@/astro/pages/api/vacancies/[code]")
          return GET({
            params: { code },
            request,
            url
          } as unknown as Parameters<typeof GET>[0])
        }
      }
      if (pathname.startsWith("/api/modules/")) {
        const code = pathname.slice("/api/modules/".length)
        if (code && !code.includes("/")) {
          const { GET } = await import("@/astro/pages/api/modules/[code]")
          return GET({
            params: { code },
            request,
            url
          } as unknown as Parameters<typeof GET>[0])
        }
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
        return notFoundResponse(request.method, ASSET_NOT_FOUND_CACHE)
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
