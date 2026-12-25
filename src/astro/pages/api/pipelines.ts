import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import { json, jsonError } from "@/lib/server/json"
import { getPipelineStatus, pipelineRows } from "@/lib/server/pipelines/status"

export const prerender = false

/** Read by scripts/pipeline.mjs before every run, and by the live site check. */
export const GET: APIRoute = async () => {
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
          lastOkAt: row.lastOkAt ? new Date(row.lastOkAt).toISOString() : null,
          detail: row.detail ?? null
        }))
      },
      200,
      { "Cache-Control": "no-store" }
    )
  } catch (error) {
    console.error("[api/pipelines]", error)
    return jsonError("Pipeline status unavailable", 503)
  }
}
