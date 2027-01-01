import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import { CACHE_TAGS } from "@/lib/edge-cache"
import { rateLimit } from "@/lib/server/guard"
import { jsonError, NOINDEX_HEADER } from "@/lib/server/json"
import { type MetricContext, withApiMetric } from "@/lib/server/metrics"
import {
  cachedCourseVacancies,
  freshCourseVacancies
} from "@/lib/server/vacancy/feed"
import { MODULE_CODE_INPUT } from "@/lib/module-code"

export const prerender = false

// One course's vacancies and how long each index took to fill, for its module
// page: one small answer instead of the whole feed (/api/vacancies) and a
// second request. Visitors never cause a request to NTU: each course is one
// cached response, so a location reads D1 at most once a minute for it however
// many people are looking.

export const GET: APIRoute = ({ params, url, request }) =>
  withApiMetric("vacancies", "course", request, (metric) =>
    serve(params.code ?? "", url, request, metric)
  )

async function serve(
  raw: string,
  url: URL,
  request: Request,
  metric: MetricContext
) {
  // One canonical Workers Cache key per course: uppercase code, no query string.
  const code = raw.toUpperCase()
  if (!MODULE_CODE_INPUT.test(code))
    return jsonError("Invalid module code", 400, NOINDEX_HEADER)
  if (url.search || raw !== code) {
    return new Response(null, {
      status: 308,
      headers: {
        Location: `/api/vacancies/${encodeURIComponent(code)}`,
        "Cache-Control": "public, max-age=86400",
        "Cache-Tag": CACHE_TAGS.vacancies,
        ...NOINDEX_HEADER
      }
    })
  }

  const hit = await cachedCourseVacancies(url.origin, code, {
    db: env.DB,
    now: Date.now()
  })
  metric.detail = hit ? "hit" : "miss"
  if (hit) return hit

  // Hits skip this; only cache misses count. Any well-formed code misses once,
  // so a stream of made-up codes would otherwise be a D1 read each. Its own
  // generous limit because many students can share one campus IP.
  const limited = await rateLimit("COURSE_VACANCIES_LIMITER", request)
  if (limited) return limited

  try {
    return await freshCourseVacancies(env.DB, url.origin, code, Date.now())
  } catch (error) {
    console.error("[api/vacancies/code] read failed", error)
    return jsonError("Temporarily unavailable", 503, {
      ...NOINDEX_HEADER,
      "Retry-After": "30"
    })
  }
}
