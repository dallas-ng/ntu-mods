import { env, waitUntil } from "cloudflare:workers"

import { reportServerError } from "@/lib/posthog-server"
import {
  isCrossSite,
  isJsonContentType,
  rateLimit,
  readTextLimited
} from "@/lib/server/guard"
import { json } from "@/lib/server/json"
import { CONSENT_VERSION } from "@/lib/swap/config"
import { isSwapOpen } from "@/lib/swap/phase"

import { logActivity, type Activity } from "./activity"
import { BlockedError, markActive, readSession, type Student } from "./auth"
import { SwapHttpError } from "./errors"
import { currentSwap, isMissingTable, type CurrentSwap } from "./semester"

/** The checks every swap route shares. */

const MAX_BODY_BYTES = 4096
const PRIVATE = "private, no-store"

export const reply = (body: unknown, status = 200, headers?: HeadersInit) =>
  json(body, status, { "Cache-Control": PRIVATE, ...headers })

export type Body = Record<string, unknown>

export interface RouteContext {
  request: Request
  db: D1Database
  data: D1Database
  body: Body
  swap: CurrentSwap
  now: number
}

export interface StudentContext extends RouteContext {
  student: Student
}

export interface RouteOptions {
  limiter?: "SWAP_LIMITER" | "SWAP_AUTH_LIMITER"
  /** Refused outside posting and add/drop when this is true. */
  open?: boolean | ((body: Body) => boolean)
  /** Allowed before the student has opted in. */
  anyConsent?: boolean
  /** Allowed for a blocked student: only deleting their own data. */
  anyBlocked?: boolean
}

export interface StudentOptions extends RouteOptions {
  /** What the activity log says once the change has gone through. */
  log: (body: Body, student: Student) => Activity
}

const NOT_SET_UP = "Index Marketplace is not set up yet."

function fail(error: unknown): Response {
  if (error instanceof SwapHttpError)
    return reply({ error: error.message }, error.status)
  if (isMissingTable(error)) return reply({ error: NOT_SET_UP }, 503)
  reportServerError(env.PUBLIC_POSTHOG_TOKEN, waitUntil, "swaps", error)
  return reply({ error: "Something went wrong. Try again." }, 503)
}

async function limit(
  name: NonNullable<RouteOptions["limiter"]>,
  request: Request
) {
  const limited = await rateLimit(name, request)
  limited?.headers.set("Cache-Control", PRIVATE)
  return limited
}

/** A change from the page, with or without a session. */
export async function mutation(
  request: Request,
  options: RouteOptions,
  run: (context: RouteContext) => Promise<Response>
): Promise<Response> {
  try {
    if (isCrossSite(request)) throw new SwapHttpError(403, "Forbidden.")
    // A cross-site DELETE is preflighted, and carries no body.
    const hasBody = request.method !== "DELETE"
    if (hasBody && !isJsonContentType(request))
      throw new SwapHttpError(415, "Send application/json.")
    let body: Body = {}
    if (hasBody) {
      const text = await readTextLimited(request, MAX_BODY_BYTES)
      if (text === null) throw new SwapHttpError(413, "Request too large.")
      try {
        body = JSON.parse(text)
      } catch {
        throw new SwapHttpError(400, "Invalid JSON.")
      }
      if (!body || typeof body !== "object")
        throw new SwapHttpError(400, "Invalid JSON.")
    }
    const limited = await limit(options.limiter ?? "SWAP_LIMITER", request)
    if (limited) return limited
    if (env.INDEX_SWAP_DISABLED)
      throw new SwapHttpError(
        503,
        "Index Marketplace is paused. Try again later."
      )
    const { SWAPS_DB: db, DB: data } = env
    if (!db || !data) throw new SwapHttpError(503, NOT_SET_UP)
    const now = Date.now()
    const swap = await currentSwap(data, now)
    const needsOpen =
      typeof options.open === "function" ? options.open(body) : options.open
    if (needsOpen && !isSwapOpen(swap.phase))
      throw new SwapHttpError(409, "Index Marketplace is closed right now.")
    return await run({ request, db, data, body, swap, now })
  } catch (error) {
    return fail(error)
  }
}

/** A change by a signed-in student, opted in unless `anyConsent`. */
export const studentMutation = (
  request: Request,
  options: StudentOptions,
  run: (context: StudentContext) => Promise<Response>
) =>
  mutation(request, options, async (context) => {
    const student = await readSession(context.db, request, context.now)
    if (!student) throw new SwapHttpError(401, "Sign in again.")
    if (student.blocked_at !== null && !options.anyBlocked)
      throw new BlockedError()
    if (!options.anyConsent && student.consent_version !== CONSENT_VERSION)
      throw new SwapHttpError(403, "Agree to the terms first.")
    // The reply `run` builds must already count this change as activity.
    const response = await run({
      ...context,
      student: { ...student, active_at: context.now, auto_hold: 0 }
    })
    const { db, body, now } = context
    await db.batch([
      markActive(db, student.id, now),
      logActivity(db, student.id, options.log(body, student), now)
    ])
    return response
  })

/** A read of the caller's own state. */
export async function read(
  request: Request,
  run: () => Promise<Response>
): Promise<Response> {
  try {
    return (await limit("SWAP_LIMITER", request)) ?? (await run())
  } catch (error) {
    return fail(error)
  }
}
