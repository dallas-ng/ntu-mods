import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import { json, jsonError } from "@/lib/server/json"
import { getPipelineStatus } from "@/lib/server/pipelines/status"

export const prerender = false

/** Read by `pnpm pipeline status` and the daily live site check. */
export const GET: APIRoute = async () => {
  if (!env.DB) return jsonError("Database unavailable", 503)
  try {
    const { state, emailError } = await getPipelineStatus(env.DB)
    return json(
      {
        watchdogAt: state ? new Date(state.at).toISOString() : null,
        emailWorking: emailError === null,
        pipelines: (state?.health ?? []).map((h) => ({
          id: h.id,
          state: h.state,
          lastOkAt: h.lastOkAt ? new Date(h.lastOkAt).toISOString() : null,
          detail: h.detail ?? null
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
