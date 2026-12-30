import type { APIRoute } from "astro"

import {
  CACHE_TAGS,
  moduleCacheTag,
  ON_DEMAND_CACHE_HEADERS,
  withCacheTags
} from "@/lib/edge-cache"
import { swapCard } from "@/lib/og/cards"
import { CURRENT_SEMESTER } from "@/lib/semester-terms"
import { formatSemesterLong } from "@/lib/semesters"
import { drawCard } from "@/lib/server/edge/draw-card"
import { rateLimit } from "@/lib/server/guard"
import { jsonError, PUBLIC_MISS_HEADERS } from "@/lib/server/json"
import { readShared } from "@/lib/server/swap/share"

export const prerender = false

/** The card of a shared swap: the indexes and when their classes are. */
export const GET: APIRoute = async ({ params, url, request }) => {
  const limited = await rateLimit("CARD_LIMITER", request)
  if (limited) return limited
  // Query strings are dropped so they cannot force a fresh drawing each time.
  if (url.search)
    return new Response(null, {
      status: 308,
      headers: {
        Location: url.pathname,
        "Cache-Control": "public, max-age=86400",
        "Cache-Tag": CACHE_TAGS.routeOg
      }
    })
  try {
    const shared = await readShared(params)
    if (!shared)
      return jsonError(
        "No such card",
        404,
        withCacheTags(
          PUBLIC_MISS_HEADERS,
          CACHE_TAGS.courseData,
          CACHE_TAGS.routeOg
        )
      )
    const { have, wants, offering } = shared
    return await drawCard(
      url.origin,
      withCacheTags(
        ON_DEMAND_CACHE_HEADERS,
        CACHE_TAGS.courseData,
        moduleCacheTag(have.code),
        CACHE_TAGS.routeOg
      ),
      (logo) =>
        swapCard({
          code: have.code,
          title: offering.moduleData.title,
          semester: formatSemesterLong(
            CURRENT_SEMESTER.year,
            CURRENT_SEMESTER.semester
          ),
          have: have.index,
          wants,
          indexes: offering.indexes,
          logo
        })
    )
  } catch (error) {
    console.error("[og/index-marketplace] card failed", error)
    return jsonError("Temporarily unavailable", 503, { "Retry-After": "30" })
  }
}
