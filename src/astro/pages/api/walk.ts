import type { APIRoute } from "astro"
import { env, waitUntil } from "cloudflare:workers"

import { rateLimit } from "@/lib/server/guard"
import { json, jsonError, NOINDEX_HEADER } from "@/lib/server/json"
import { type MetricContext, withApiMetric } from "@/lib/server/metrics"
import { isPipelineOn } from "@/lib/server/pipelines/switches"
import { fetchWalk } from "@/lib/server/walks"
import { pointWalk, reverseWalk, type WalkResult } from "@/lib/venue-map"
import {
  parsePoint,
  pointKey,
  ROUTE_CACHE_VERSION,
  sortPair,
  upstreamQuery
} from "@/lib/walk-route"

export const prerender = false

// Walking route between two places on the NTU campus, via MazeMap's public
// routing service. Proxied (not called from the browser) so answers can be
// cached at the edge and a student's venues are not sent to a third party
// directly.

// The Workers edge cache; the DOM typings do not know `default`.
const edge = () => (caches as unknown as { default: Cache }).default

export const GET: APIRoute = ({ url, request }) =>
  withApiMetric("walk", "route", request, (metric) =>
    serve(url, request, metric)
  )

async function serve(url: URL, request: Request, metric: MetricContext) {
  const a = parsePoint(url.searchParams.get("a"))
  const b = parsePoint(url.searchParams.get("b"))
  if (!a || !b)
    return jsonError("a and b must be lon,lat,z on campus", 400, NOINDEX_HEADER)

  // A to B and B to A share one entry; flip the answer when asked the other way.
  const { s, t, flip, key } = sortPair(a, b)
  const q = upstreamQuery(s, t)
  // Browsers cannot be purged, so they keep it a day; the edge keeps it until
  // the version above changes.
  const headers = {
    ...NOINDEX_HEADER,
    "Cache-Control": "public, max-age=86400, s-maxage=31536000"
  }
  const reply = (r: WalkResult) => json(flip ? reverseWalk(r) : r, 200, headers)

  // Two venues at the same point: MazeMap has no zero-length route.
  if (pointKey(a) === pointKey(b)) return reply(pointWalk(s))

  // Hits skip the rate limit and MazeMap.
  const cacheKey = new Request(
    `${url.origin}/api/walk?v=${ROUTE_CACHE_VERSION}&${q}`
  )
  const hit = await edge().match(cacheKey)
  metric.detail = hit ? "hit" : "miss"
  if (hit) return reply(await hit.json())

  // Then the permanent copy: it outlives edge eviction and is shared by every
  // Cloudflare location. A missing table or binding just means no copy.
  const saved = await env.DB?.prepare(
    "SELECT route FROM walks WHERE key = ?1 AND v = ?2"
  )
    .bind(key, ROUTE_CACHE_VERSION)
    .first<{ route: string }>()
    .catch(() => null)
  if (saved) {
    try {
      const route = JSON.parse(saved.route) as WalkResult
      waitUntil(edge().put(cacheKey, json(route, 200, headers)))
      return reply(route)
    } catch {
      // Malformed cached copy: fall through and recompute from upstream.
    }
  }

  // Switched off on /cmd: only routes already saved are served.
  if (
    env.DB &&
    !(await isPipelineOn(env.DB, "walks").catch(() => {
      // Same as the saved copy above: no table just means no switch.
      return true
    }))
  )
    return jsonError("Walking routes are paused", 503, NOINDEX_HEADER)

  const limited = await rateLimit("WALK_LIMITER", request)
  if (limited) return limited

  let result: WalkResult | null
  try {
    result = await fetchWalk(s, t)
  } catch {
    return jsonError("Walking route service unavailable", 502, NOINDEX_HEADER)
  }
  if (!result) return jsonError("No walking route found", 404, NOINDEX_HEADER)

  waitUntil(edge().put(cacheKey, json(result, 200, headers)))
  if (env.DB)
    waitUntil(
      env.DB.prepare(
        "INSERT OR REPLACE INTO walks (key, v, route) VALUES (?1, ?2, ?3)"
      )
        .bind(key, ROUTE_CACHE_VERSION, JSON.stringify(result))
        .all()
        .catch(() => null)
    )
  return reply(result)
}
