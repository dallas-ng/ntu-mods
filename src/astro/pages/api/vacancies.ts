import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import { CACHE_TAGS } from "@/lib/edge-cache"
import { jsonError, PUBLIC_API_HEADERS } from "@/lib/server/json"
import { type MetricContext, withApiMetric } from "@/lib/server/metrics"
import { readVacancyFeedResponse } from "@/lib/server/vacancy/feed"

export const prerender = false

// Index vacancies for the current registration semester, as last read from
// NTU by the scheduled sweep (src/worker.ts). Visitors never cause a request to
// NTU: this only reads D1, and Workers Caching sits in front with tiered cache,
// request collapsing and SWR, so a cache tier reads D1 at most once a minute.

export const GET: APIRoute = ({ url, request }) =>
  withApiMetric("vacancies", "feed", request, (metric) => serve(url, metric))

async function serve(url: URL, metric: MetricContext) {
  // One cache key: arbitrary query strings would bypass Workers Caching and
  // re-run the D1 query.
  if (url.search) {
    return new Response(null, {
      status: 308,
      headers: {
        Location: url.pathname,
        "Cache-Control": "public, max-age=86400",
        "Cache-Tag": CACHE_TAGS.vacancies,
        ...PUBLIC_API_HEADERS
      }
    })
  }

  metric.detail = "miss"
  try {
    const result = await readVacancyFeedResponse(env.DB, Date.now())
    return result.response
  } catch (error) {
    console.error("[api/vacancies] read failed", error)
    return jsonError("Temporarily unavailable", 503, {
      ...PUBLIC_API_HEADERS,
      "Retry-After": "30"
    })
  }
}
