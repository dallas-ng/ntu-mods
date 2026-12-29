import type { APIRoute } from "astro"
import { env, waitUntil } from "cloudflare:workers"

import { jsonError, PUBLIC_API_HEADERS } from "@/lib/server/json"
import { type MetricContext, withApiMetric } from "@/lib/server/metrics"
import { readVacancyFeedResponse } from "@/lib/server/vacancy/feed"

export const prerender = false

// Index vacancies for the current registration semester, as last read from
// NTU by the scheduled sweep (src/worker.ts). Visitors never cause a request to
// NTU: this only reads D1, and the whole feed is one cached response, so a
// location reads D1 at most once a minute however many people are looking.

export const GET: APIRoute = ({ url, request }) =>
  withApiMetric("vacancies", "feed", request, (metric) => serve(url, metric))

async function serve(url: URL, metric: MetricContext) {
  const cacheKey = new Request(`${url.origin}/api/vacancies`)
  const hit = await caches.default.match(cacheKey)
  metric.detail = hit ? "hit" : "miss"
  if (hit) return hit

  let result: Awaited<ReturnType<typeof readVacancyFeedResponse>>
  try {
    result = await readVacancyFeedResponse(env.DB, Date.now())
  } catch (error) {
    console.error("[api/vacancies] read failed", error)
    return jsonError("Temporarily unavailable", 503, {
      ...PUBLIC_API_HEADERS,
      "Retry-After": "30"
    })
  }
  if (result.semester !== null) {
    waitUntil(caches.default.put(cacheKey, result.response.clone()))
  }
  return result.response
}
