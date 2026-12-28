import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import { alreadyRan } from "@/lib/pipelines"
import { rateLimit } from "@/lib/server/guard"
import { json, jsonError, NOINDEX_HEADER } from "@/lib/server/json"
import { getPipelineStatus, pipelineRows } from "@/lib/server/pipelines/status"

export const prerender = false

/**
 * Read by scripts/pipeline.mjs before every run, and by the live site check.
 * Public, so it leaves out what went wrong; /cmd shows that.
 */
export const GET: APIRoute = async ({ request }) => {
  const limited = await rateLimit("MODULE_API_LIMITER", request, NOINDEX_HEADER)
  if (limited) return limited
  if (!env.DB) return jsonError("Database unavailable", 503)
  try {
    const status = await getPipelineStatus(env.DB)
    const { state, emailError } = status
    return json(
      {
        watchdogAt: state ? new Date(state.at).toISOString() : null,
        emailWorking: emailError === null,
        pipelines: pipelineRows(status).map((row) => ({
          id: row.pipeline.id,
          enabled: row.on,
          state: row.state,
          // GitHub's late schedule then has nothing left to do.
          alreadyRan: alreadyRan(row.pipeline, row.lastOkAt, Date.now()),
          lastOkAt: row.lastOkAt ? new Date(row.lastOkAt).toISOString() : null
        }))
      },
      200,
      { "Cache-Control": "no-store", ...NOINDEX_HEADER }
    )
  } catch (error) {
    console.error("[api/pipelines]", error)
    return jsonError("Pipeline status unavailable", 503)
  }
}
