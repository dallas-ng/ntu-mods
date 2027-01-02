import { MISS_CACHE_HEADERS } from "@/lib/edge-cache"
import { MODULE_PAGE_PATH } from "@/lib/module-url"
import { DAILY, lastDue } from "@/lib/pipelines"
import { SWAP_CRON } from "@/lib/swap/config"
import { CURRENT_SEM } from "@/lib/semester-terms"
import { ntuVacancyPageOpen, vacancyMode } from "@/lib/vacancy/schedule"
import { readBuiltFile } from "@/lib/server/edge/built-file"
import {
  ARCHIVE_OFFERING_PATH,
  proxyArchiveRequest,
  shouldProxyToArchive
} from "@/lib/server/edge/worker-archive"
import {
  hasCourseAsset,
  isDynamicAstroPath,
  isJunkPath,
  notFoundResponse,
  staticNotFoundResponse
} from "@/lib/server/edge/worker-not-found"
import { matchWorkerRedirect } from "@/lib/server/edge/worker-redirects"

export { isJunkPath, shouldProxyToArchive }

/**
 * The Worker entry (`main` in wrangler.jsonc). High-frequency lightweight
 * routes (/mcp, /ingest/_, /api/consent-region, /api/vacancies_,
 * /api/modules/*), redirects, junk 404s and archive proxies are handled here
 * before Astro is loaded, so isolates serving them or running cron triggers
 * never pay the Astro/React SSR cold start. Everything else falls through to
 * Astro's adapter, loaded lazily on first use.
 */

const MODULE_MD_PATH = /^\/mods\/([^/]+)\.md$/
const OG_MODULE_PATH = /^\/og\/mods\/([^/]+)\.png$/
const OG_OFFERING_PATH = /^\/og\/mods\/([^/]+)\/([^/]+)\/([^/]+)\.png$/
const INGEST_METHODS = new Set(["GET", "POST", "HEAD", "OPTIONS"])

let astroEntry:
  | Promise<{
      fetch: (
        req: Request,
        env: WorkerEnv,
        ctx: ExecutionContext
      ) => Promise<Response>
    }>
  | undefined
const loadAstro = () => {
  astroEntry ??= import("@astrojs/cloudflare/entrypoints/server").then(
    (m) => m.default,
    (error) => {
      astroEntry = undefined
      throw error
    }
  )
  return astroEntry
}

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

/** When the refreshes are due, then hourly while the page is open. */
const isWatchdogTime = ({ scheduledTime }: ScheduledController) => {
  const minute = Math.floor(scheduledTime / 60_000)
  return minute % 60 === 5 || lastDue(DAILY, scheduledTime) === minute * 60_000
}

// Built files are immutable for the lifetime of a deployed isolate; cache
// resolved values (never in-flight promises, which could wedge if a run is
// terminated mid-read) so cron ticks do not re-parse JSON.
let cachedVacancyCodes: string[] | undefined
let cachedClassKeys: Record<string, Record<string, true>> | undefined

/** The current semester's courses (scripts/build-static-data.mts). */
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
      { checkRouter },
      { backUpHistory }
    ] = await Promise.all([
      import("@/lib/server/pipelines/github"),
      import("@/lib/server/pipelines/status"),
      import("@/lib/server/pipelines/match"),
      import("@/lib/server/pipelines/watchdog"),
      import("@/lib/server/walks"),
      import("@/lib/server/vacancy/backup")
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
        checkRouter,
        backUp: (due, now) => backUpHistory(db, env.BACKUPS, due, now)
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

async function rollupArticleViews(db: D1Database) {
  try {
    const { rollupOldArticleViews } =
      await import("@/astro/pages/api/article-views")
    const rolled = await rollupOldArticleViews(db)
    if (rolled) console.log(JSON.stringify({ articleViewsRolledUp: rolled }))
  } catch (error) {
    console.error(
      JSON.stringify({ articleViewsRollup: "error", error: String(error) })
    )
  }
}

async function sweepVacancies(db: D1Database, now: number) {
  // Off-season and overnight ticks do no work, so skip the switch read too.
  if (vacancyMode(now, CURRENT_SEM) === "off") return
  if (!ntuVacancyPageOpen(now)) return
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
    else if (
      result.status === "off" ||
      result.status === "closed" ||
      result.status === "paused" ||
      result.status === "switched-off" ||
      (result.status === "done" && !result.fetched)
    ) {
      // Routine no-op: stay quiet.
    } else console.log(line)
  } catch (error) {
    console.error(
      JSON.stringify({ vacancySweep: "error", error: String(error) })
    )
  }
}

async function runSwapJob(
  env: WorkerEnv,
  now: number,
  options?: { checkVacancies?: boolean }
) {
  try {
    const { scheduledSwapJob } = await import("@/lib/server/swap/job")
    await scheduledSwapJob(env, now, options)
  } catch (error) {
    console.error(JSON.stringify({ swapJob: "error", error: String(error) }))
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
    const redirected = matchWorkerRedirect(request.method, pathname, url.search)
    if (redirected) return redirected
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
    if (pathname.startsWith("/api/swaps/") && !pathname.includes("%")) {
      const method = request.method
      if (pathname === "/api/swaps/board" && method === "GET") {
        return runDirect(async () => {
          const { GET } = await import("@/astro/pages/api/swaps/board")
          return GET({ request, url } as unknown as Parameters<typeof GET>[0])
        })
      }
      if (pathname === "/api/swaps/me") {
        if (method === "GET") {
          return runDirect(async () => {
            const { GET } = await import("@/astro/pages/api/swaps/me")
            return GET({ request, url } as unknown as Parameters<typeof GET>[0])
          })
        }
        if (method === "POST") {
          return runDirect(async () => {
            const { POST } = await import("@/astro/pages/api/swaps/me")
            return POST({ request, url } as unknown as Parameters<
              typeof POST
            >[0])
          })
        }
      }
      if (pathname === "/api/swaps/answer" && method === "POST") {
        return runDirect(async () => {
          const { POST } = await import("@/astro/pages/api/swaps/answer")
          return POST({ request, url } as unknown as Parameters<typeof POST>[0])
        })
      }
      if (pathname === "/api/swaps/auth/code" && method === "POST") {
        return runDirect(async () => {
          const { POST } = await import("@/astro/pages/api/swaps/auth/code")
          return POST({ request, url } as unknown as Parameters<typeof POST>[0])
        })
      }
      if (pathname === "/api/swaps/auth/logout" && method === "POST") {
        return runDirect(async () => {
          const { POST } = await import("@/astro/pages/api/swaps/auth/logout")
          return POST({ request, url } as unknown as Parameters<typeof POST>[0])
        })
      }
      if (pathname === "/api/swaps/auth/verify" && method === "POST") {
        return runDirect(async () => {
          const { POST } = await import("@/astro/pages/api/swaps/auth/verify")
          return POST({ request, url } as unknown as Parameters<typeof POST>[0])
        })
      }
      if (pathname === "/api/swaps/requests" && method === "POST") {
        return runDirect(async () => {
          const { POST } =
            await import("@/astro/pages/api/swaps/requests/index")
          return POST({ request, url } as unknown as Parameters<typeof POST>[0])
        })
      }
      if (pathname.startsWith("/api/swaps/requests/") && method === "POST") {
        const id = pathname.slice("/api/swaps/requests/".length)
        if (id && !id.includes("/")) {
          return runDirect(async () => {
            const { POST } =
              await import("@/astro/pages/api/swaps/requests/[id]")
            return POST({
              params: { id },
              request,
              url
            } as unknown as Parameters<typeof POST>[0])
          })
        }
      }
      if (pathname.startsWith("/api/swaps/matches/") && method === "POST") {
        const id = pathname.slice("/api/swaps/matches/".length)
        if (id && !id.includes("/")) {
          return runDirect(async () => {
            const { POST } =
              await import("@/astro/pages/api/swaps/matches/[id]")
            return POST({
              params: { id },
              request,
              url
            } as unknown as Parameters<typeof POST>[0])
          })
        }
      }
      if (pathname === "/api/swaps/telegram") {
        if (method === "POST") {
          return runDirect(async () => {
            const { POST } =
              await import("@/astro/pages/api/swaps/telegram/index")
            return POST({ request, url } as unknown as Parameters<
              typeof POST
            >[0])
          })
        }
        if (method === "DELETE") {
          return runDirect(async () => {
            const { DELETE } =
              await import("@/astro/pages/api/swaps/telegram/index")
            return DELETE({ request, url } as unknown as Parameters<
              typeof DELETE
            >[0])
          })
        }
      }
      if (pathname === "/api/swaps/telegram/finish" && method === "POST") {
        return runDirect(async () => {
          const { POST } =
            await import("@/astro/pages/api/swaps/telegram/finish")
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
        if (code && !code.includes("/")) {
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
      const proxied = await proxyArchiveRequest(request, pathname, env.ARCHIVE)
      if (proxied.response) return proxied.response
      archiveFallback = proxied.fallback
      // Fall through to Astro below.
    }
    // Serve the prerendered /not-found shell directly from ASSETS for unknown
    // GET/HEAD URLs (and nonexistent module codes) so typos and scanners never
    // load the ~1.6 MB Astro/React SSR runtime.
    if (
      env.ASSETS &&
      (request.method === "GET" || request.method === "HEAD") &&
      !pathname.includes("%") &&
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
    ctx.waitUntil(
      runSwapJob(env, controller.scheduledTime, {
        checkVacancies: controller.cron !== SWAP_CRON
      })
    )
    if (!env.DB || controller.cron === SWAP_CRON) return
    if (isWatchdogTime(controller)) {
      ctx.waitUntil(checkPipelines(env.DB, env, controller.scheduledTime))
      if (
        lastDue(DAILY, controller.scheduledTime) ===
        Math.floor(controller.scheduledTime / 60_000) * 60_000
      ) {
        ctx.waitUntil(clearOldWalks(env.DB))
        ctx.waitUntil(rollupArticleViews(env.DB))
      }
    }
    if (env.VACANCY_SWEEP_DISABLED) return
    ctx.waitUntil(sweepVacancies(env.DB, controller.scheduledTime))
  }
}
