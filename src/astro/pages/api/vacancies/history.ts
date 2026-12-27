import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import { rateLimit } from "@/lib/server/guard"
import { json, jsonError, NOINDEX_HEADER } from "@/lib/server/json"
import { readHistoryPage } from "@/lib/server/vacancy/feed"

export const prerender = false

/** The whole vacancy history in pages, for scripts/vacancy-backup.mjs. */
export const GET: APIRoute = async ({ url, request }) => {
  const limited = await rateLimit("MODULE_API_LIMITER", request, NOINDEX_HEADER)
  if (limited) return limited
  if (!env.DB) return jsonError("Database unavailable", 503)
  try {
    const page = await readHistoryPage(
      env.DB,
      url.searchParams.get("after") ?? ""
    )
    return json(page, 200, { ...NOINDEX_HEADER, "Cache-Control": "no-store" })
  } catch (error) {
    console.error("[api/vacancies/history] read failed", error)
    return jsonError("Temporarily unavailable", 503, {
      ...NOINDEX_HEADER,
      "Retry-After": "30"
    })
  }
}
