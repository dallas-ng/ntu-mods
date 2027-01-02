import type { APIRoute } from "astro"
import { env, waitUntil } from "cloudflare:workers"

import { CACHE_TAGS, WALK_CACHE_HEADERS } from "@/lib/edge-cache"
import { readSession } from "@/lib/server/db/read-session"
import { rateLimit } from "@/lib/server/guard"
import { json, jsonError, NOINDEX_HEADER } from "@/lib/server/json"
import { type MetricContext, withApiMetric } from "@/lib/server/metrics"
import { isPipelineOn } from "@/lib/server/pipelines/switches"
import { fetchWalk } from "@/lib/server/walks"
import {
  parsePoint,
  pointKey,
  pointWalk,
  reverseWalk,
  ROUTE_CACHE_VERSION,
  sortPair,
  type WalkResult
} from "@/lib/walk-route"

export const prerender = false

// Walking route between two places on the NTU campus, via MazeMap's public
// routing service. Proxied (not called from the browser) so answers can be
// cached in Workers Cache and D1 without exposing a student's venues to a third
// party directly. Workers Cache owns the edge copy (purged via Cache-Tag: walk),
// so this route deliberately avoids `caches.default`, which cannot be purged by
// `ctx.cache.purge()`.

export const GET: APIRoute = ({ url, request }) =>
  withApiMetric("walk", "route", request, (metric) =>
    serve(url, request, metric)
  )

async function serve(url: URL, request: Request, metric: MetricContext) {
  const rawA = url.searchParams.get("a")
  const rawB = url.searchParams.get("b")
  const a = parsePoint(rawA)
  const b = parsePoint(rawB)
  if (!a || !b)
    return jsonError("a and b must be lon,lat,z on campus", 400, NOINDEX_HEADER)

  // Canonical query order (`?a=...&b=...` only) so swapped parameter order or
  // extra tracking parameters share one Workers Cache entry.
  const canonicalSearch = `?a=${a.lon},${a.lat},${a.z}&b=${b.lon},${b.lat},${b.z}`
  if (url.search !== canonicalSearch) {
    return new Response(null, {
      status: 308,
      headers: {
        Location: `${url.pathname}${canonicalSearch}`,
        "Cache-Control": "public, max-age=86400",
        "Cache-Tag": CACHE_TAGS.walk,
        ...NOINDEX_HEADER
      }
    })
  }

  // A to B and B to A share one D1 row; flip the answer when asked the other way.
  const { s, t, flip, key } = sortPair(a, b)
  // Browsers cannot be purged, so they keep it a day; the edge keeps it a year.
  const headers = {
    ...NOINDEX_HEADER,
    ...WALK_CACHE_HEADERS
  }
  const reply = (r: WalkResult) => json(flip ? reverseWalk(r) : r, 200, headers)

  // Two venues at the same point: MazeMap has no zero-length route.
  if (pointKey(a) === pointKey(b)) return reply(pointWalk(s))

  const limited = await rateLimit("WALK_LIMITER", request)
  if (limited) return limited

  // Permanent D1 copy: outlives edge eviction and is shared by every location.
  // A missing table or binding just means no copy.
  const saved = await (env.DB ? readSession(env.DB) : null)
    ?.prepare("SELECT route FROM walks WHERE key = ?1 AND v = ?2")
    .bind(key, ROUTE_CACHE_VERSION)
    .first<{ route: string }>()
    .catch(() => null)
  if (saved) {
    try {
      const route = JSON.parse(saved.route) as WalkResult
      metric.detail = "hit"
      return reply(route)
    } catch {
      // Malformed cached copy: fall through and recompute from upstream.
    }
  }
  metric.detail = "miss"

  // Switched off on /cmd: only routes already saved are served.
  if (
    env.DB &&
    !(await isPipelineOn(env.DB, "walks").catch(() => {
      // Same as the saved copy above: no table just means no switch.
      return true
    }))
  )
    return jsonError("Walking routes are paused", 503, NOINDEX_HEADER)

  let result: WalkResult | null
  try {
    result = await fetchWalk(s, t)
  } catch {
    return jsonError("Walking route service unavailable", 502, NOINDEX_HEADER)
  }
  if (!result) return jsonError("No walking route found", 404, NOINDEX_HEADER)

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
