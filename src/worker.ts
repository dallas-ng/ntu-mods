import astro from "@astrojs/cloudflare/entrypoints/server"

import { DAILY } from "@/lib/pipelines"
import { CURRENT_SEM, TERM_PATTERN } from "@/lib/semester-terms"
import { readBuiltFile } from "@/lib/server/edge/built-file"
import { githubGet, startWorkflow } from "@/lib/server/pipelines/github"
import { sendAlert } from "@/lib/server/pipelines/status"
import { readVersions } from "@/lib/server/pipelines/match"
import { isPipelineOn } from "@/lib/server/pipelines/switches"
import { runWatchdog } from "@/lib/server/pipelines/watchdog"
import { runVacancySweep } from "@/lib/server/vacancy/sweep"
import { checkRouter, clearOldRoutes } from "@/lib/server/walks"

/**
 * The Worker entry (`main` in wrangler.jsonc). Astro's adapter handles every
 * request, except historical offering HTML/Markdown and fallback `/_astro/*`
 * assets, which are proxied to the `ntu-mods-archive` worker via the ARCHIVE
 * service binding when present. This file also adds the cron trigger, which
 * runs one slice of the vacancy sweep a minute while NTU's vacancy page is
 * open. At 8:30 am, and each half hour while that runs, it checks every data
 * pipeline, starts the ones that are due and deletes walking routes saved under
 * an older map.
 */

const ARCHIVE_OFFERING_PATH = new RegExp(
  `^/mods/[A-Z0-9]+/\\d{4}/(?:${TERM_PATTERN})(?:\\.md)?$`
)
const ARCHIVE_ASSET_PATH = /^\/_astro\//

const JUNK_PREFIXES = ["/wp-admin", "/wp-content", "/wp-includes", "/wp-json"]
const PHP_SUFFIX = /\.php(?:\.(?:bak|old|save|swp|txt)|~)?$/i
const JUNK_NOT_FOUND_CACHE = "public, max-age=300, s-maxage=3600"
const ASSET_NOT_FOUND_CACHE = "public, max-age=60"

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

async function checkPipelines(db: D1Database, env: WorkerEnv, now: number) {
  try {
    const state = await runWatchdog(
      {
        db,
        github: githubGet,
        send: sendAlert,
        sem: CURRENT_SEM,
        vacancySweepDisabled: Boolean(env.VACANCY_SWEEP_DISABLED),
        start: env.GITHUB_RUN_TOKEN ? startWorkflow : undefined,
        classes: () => readBuiltFile(`/data/api/indexes/${CURRENT_SEM}.json`),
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
    const cleared = await clearOldRoutes(db)
    if (cleared) console.log(JSON.stringify({ oldWalksCleared: cleared }))
  } catch (error) {
    console.error(JSON.stringify({ oldWalks: "error", error: String(error) }))
  }
}

/** The current semester's courses with classes (scripts/build-static-data.mts). */
async function vacancyCodes() {
  const codes = await readBuiltFile<string[]>("/data/api/vacancy-codes.json")
  if (!codes) throw new Error("vacancy-codes.json is missing from this build")
  return codes
}

async function sweepVacancies(db: D1Database, now: number) {
  try {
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
