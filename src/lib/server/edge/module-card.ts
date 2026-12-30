import {
  CACHE_TAGS,
  moduleCacheTag,
  ON_DEMAND_CACHE_HEADERS,
  VERSIONED_CARD_CACHE_HEADERS,
  withCacheTags
} from "@/lib/edge-cache"
import { moduleCard } from "@/lib/og/cards"
import { cardVersion, type ModuleCardData } from "@/lib/og/module-card-data"
import type { CourseFile } from "@/types/data"
import { drawCard } from "@/lib/server/edge/draw-card"
import { readCourse } from "@/lib/server/edge/built-file"
import { rateLimit } from "@/lib/server/guard"
import { jsonError, PUBLIC_MISS_HEADERS } from "@/lib/server/json"
import { MODULE_CODE_INPUT } from "@/lib/module-code"

const VERSION = /^\?v=[a-z0-9]{1,7}$/

/**
 * A module's social card, drawn on the first request and then kept at the edge.
 * There are over 30,000 with the single semesters, so the build does not write
 * them. `v` only makes a changed card a new URL (image-url.ts); any other query
 * string is dropped so it cannot force a fresh drawing each time.
 */
export async function moduleCardResponse(
  request: Request,
  url: URL,
  code: string,
  toCard: (course: CourseFile) => ModuleCardData | null
) {
  const limited = await rateLimit("CARD_LIMITER", request)
  if (limited) return limited

  if (!MODULE_CODE_INPUT.test(code)) {
    return jsonError(
      "Invalid module code",
      400,
      withCacheTags(PUBLIC_MISS_HEADERS, CACHE_TAGS.routeOg)
    )
  }
  if (url.search && !VERSION.test(url.search)) {
    return new Response(null, {
      status: 308,
      headers: {
        Location: url.pathname,
        "Cache-Control": "public, max-age=86400",
        "Cache-Tag": CACHE_TAGS.routeOg
      }
    })
  }

  try {
    const course = await readCourse(code)
    const data = course && toCard(course)
    if (!data)
      return jsonError(
        "No such card",
        404,
        withCacheTags(
          PUBLIC_MISS_HEADERS,
          CACHE_TAGS.courseData,
          moduleCacheTag(code),
          CACHE_TAGS.routeOg
        )
      )
    const expected = cardVersion(data)
    if (url.search && url.search !== `?v=${expected}`) {
      // Redirect mismatched/arbitrary ?v= values to the real content hash so
      // bots cannot force WASM redraws and stale mid-deploy URLs are not
      // cached as immutable.
      return new Response(null, {
        status: 308,
        headers: {
          Location: `${url.pathname}?v=${expected}`,
          "Cache-Control": "public, max-age=60",
          "Cache-Tag": `${CACHE_TAGS.courseData},${moduleCacheTag(code)},${CACHE_TAGS.routeOg}`
        }
      })
    }
    const cacheHeaders =
      url.search === `?v=${expected}`
        ? VERSIONED_CARD_CACHE_HEADERS
        : withCacheTags(
            ON_DEMAND_CACHE_HEADERS,
            CACHE_TAGS.courseData,
            moduleCacheTag(code),
            CACHE_TAGS.routeOg
          )
    return await drawCard(url.origin, cacheHeaders, (logo) =>
      moduleCard({ ...data, logo })
    )
  } catch (error) {
    console.error("[og/mods] card failed", error)
    return jsonError("Temporarily unavailable", 503, { "Retry-After": "30" })
  }
}
