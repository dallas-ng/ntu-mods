import type { APIRoute } from "astro"

import {
  CACHE_TAGS,
  moduleCacheTag,
  ON_DEMAND_CACHE_HEADERS,
  withCacheTags
} from "@/lib/edge-cache"
import { latestOffering } from "@/lib/course-file"
import { toModuleJson } from "@/lib/module-json"
import { readCourse } from "@/lib/server/edge/built-file"
import { rateLimit } from "@/lib/server/guard"
import {
  json,
  jsonError,
  PUBLIC_API_HEADERS,
  PUBLIC_MISS_HEADERS
} from "@/lib/server/json"
import { withApiMetric } from "@/lib/server/metrics"
import { MODULE_CODE_INPUT } from "@/lib/module-code"

export const prerender = false

/**
 * One module as JSON: the record behind /mods/CODE. Read by the WebMCP
 * get_module tool and listed in ai-catalog.json. Read-only, no personal data.
 *
 * Public and built on by third parties, so it is hardened: one canonical URL
 * per module (uppercase code, no query string) so the edge cache key cannot be
 * varied to force misses, cached 404s, a per-IP limit on what does reach the
 * worker, and a 503 rather than an uncaught error if the read fails. A miss is
 * one read of the course's own file. Edge cache hits never reach here, so
 * metrics see misses only.
 */
export const GET: APIRoute = ({ params, url, request }) =>
  withApiMetric("module_api", "get_module", request, () =>
    serve(params.code ?? "", url, request)
  )

async function serve(raw: string, url: URL, request: Request) {
  const code = raw.toUpperCase()

  // Before the cheap branches too, so a flood of unique junk URLs (each one a
  // cache miss that still costs a worker run) is counted. Cached responses
  // never reach here.
  const limited = await rateLimit(
    "MODULE_API_LIMITER",
    request,
    PUBLIC_API_HEADERS
  )
  if (limited) return limited

  if (!MODULE_CODE_INPUT.test(code)) {
    return jsonError(
      "Invalid module code",
      400,
      withCacheTags(PUBLIC_MISS_HEADERS, CACHE_TAGS.routeModuleApi)
    )
  }

  if (url.search || raw !== code) {
    return new Response(null, {
      status: 308,
      headers: {
        Location: `/api/modules/${encodeURIComponent(code)}`,
        "Cache-Control": "public, max-age=86400",
        "Cache-Tag": CACHE_TAGS.routeModuleApi,
        ...PUBLIC_API_HEADERS
      }
    })
  }

  let course
  try {
    course = await readCourse(code)
  } catch (error) {
    console.error("[api/modules] read failed", error)
    return jsonError("Temporarily unavailable", 503, {
      ...PUBLIC_API_HEADERS,
      "Retry-After": "30"
    })
  }

  if (!course) {
    return jsonError(
      `No module ${code}`,
      404,
      withCacheTags(
        PUBLIC_MISS_HEADERS,
        CACHE_TAGS.courseData,
        moduleCacheTag(code),
        CACHE_TAGS.routeModuleApi
      )
    )
  }

  return json(
    toModuleJson(latestOffering(course)),
    200,
    withCacheTags(
      { ...PUBLIC_API_HEADERS, ...ON_DEMAND_CACHE_HEADERS },
      CACHE_TAGS.courseData,
      moduleCacheTag(code),
      CACHE_TAGS.routeModuleApi
    )
  )
}
