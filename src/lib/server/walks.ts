import type { WalkResult } from "@/lib/venue-map"
import {
  buildWalk,
  ROUTE_CACHE_VERSION,
  UPSTREAM,
  upstreamQuery,
  type Feature,
  type RoutePoint
} from "@/lib/walk-route"

/** MazeMap's route from s to t, or null when it has none. Throws when down. */
export async function fetchWalk(
  s: RoutePoint,
  t: RoutePoint
): Promise<WalkResult | null> {
  const res = await fetch(`${UPSTREAM}?${upstreamQuery(s, t)}`, {
    signal: AbortSignal.timeout(8000)
  })
  if (!res.ok) throw new Error(`MazeMap ${res.status}`)
  const { path } = (await res.json()) as { path?: { features?: Feature[] } }
  return path?.features?.length ? buildWalk(path.features) : null
}

// LT1 to LHS-LT: 769 m in September 2026, across several buildings.
const LT1 = { lon: 103.68052, lat: 1.34689, z: 1 }
const LHS_LT = { lon: 103.68253, lat: 1.34311, z: 1 }

/** Throws when MazeMap is down or answers a known route with nonsense. */
export async function checkRouter(): Promise<void> {
  const walk = await fetchWalk(LT1, LHS_LT)
  if (!walk) throw new Error("MazeMap found no route from LT1 to LHS-LT.")
  if (walk.metres < 400 || walk.metres > 1500 || !(walk.seconds > 0))
    throw new Error(
      `MazeMap says LT1 to LHS-LT is ${walk.metres} m and ${walk.seconds} s.`
    )
}

/** Routes saved under an older map are never read again. */
export async function clearOldRoutes(db: D1Database): Promise<number> {
  const { meta } = await db
    .prepare("DELETE FROM walks WHERE v <> ?1")
    .bind(ROUTE_CACHE_VERSION)
    .run()
  return meta.changes
}
