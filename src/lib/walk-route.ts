import routes from "../data/venues/routes.json" with { type: "json" }

export interface WalkResult {
  metres: number
  seconds: number
  /** One piece of the path per level; `pts` is flat [lon,lat,lon,lat,...]. */
  segments: { z: number; pts: number[] }[]
  /** Stairs/lift hops between consecutive segments. */
  changes: {
    lon: number
    lat: number
    from: number
    to: number
    stairs: boolean
  }[]
}

export interface Place {
  lon: number
  lat: number
  z: number
}

/** The same walk the other way round: same time and distance, path reversed. */
export const reverseWalk = (w: WalkResult): WalkResult => ({
  ...w,
  segments: w.segments
    .map((s) => {
      const pts: number[] = []
      for (let i = s.pts.length - 2; i >= 0; i -= 2)
        pts.push(s.pts[i], s.pts[i + 1])
      return { z: s.z, pts }
    })
    .reverse(),
  changes: w.changes.map((c) => ({ ...c, from: c.to, to: c.from })).reverse()
})

/** A walk from a point to itself: two venues can share one map point. */
export const pointWalk = (p: Place): WalkResult => ({
  metres: 0,
  seconds: 0,
  segments: [{ z: p.z, pts: [p.lon, p.lat, p.lon, p.lat] }],
  changes: []
})

/**
 * MazeMap's pedestrian router, and how its answer becomes a WalkResult. Shared
 * by /api/walk and scripts/db/seed-walks.mts so a seeded route is exactly what
 * the endpoint would have computed.
 */
export const UPSTREAM = "https://routing.mazemap.com/routing/path/"

/**
 * Routes only change when the map does: scraper/venues.py writes a new version
 * when buildings, corridors, stairs or lifts change. Routes saved under an
 * older one are never read again, and the Worker's cron deletes them.
 */
export const ROUTE_CACHE_VERSION: string = routes.version

export interface RoutePoint {
  lon: number
  lat: number
  z: number
}

/** "lon,lat,z" inside the campus box, or null. */
export const parsePoint = (raw: string | null): RoutePoint | null => {
  const [lon, lat, z] = (raw ?? "").split(",").map(Number)
  const ok =
    lon > 103.67 &&
    lon < 103.7 &&
    lat > 1.33 &&
    lat < 1.36 &&
    z >= -8 &&
    z <= 15
  return ok ? { lon, lat, z: Math.round(z) } : null
}

/** A point rounded to ~1 m, so near-identical requests share an entry. */
export const pointKey = (p: RoutePoint) =>
  `${p.lon.toFixed(5)},${p.lat.toFixed(5)},${p.z}`

/** A to B and B to A share one entry: always ask and store in sorted order. */
export const sortPair = (a: RoutePoint, b: RoutePoint) => {
  const flip = pointKey(a) > pointKey(b)
  const [s, t] = flip ? [b, a] : [a, b]
  return { s, t, flip, key: `${pointKey(s)}>${pointKey(t)}` }
}

export const upstreamQuery = (s: RoutePoint, t: RoutePoint) =>
  new URLSearchParams({
    srid: "4326",
    hc: "false",
    lang: "en",
    distanceunitstype: "metric",
    mode: "PEDESTRIAN",
    sourcelon: s.lon.toFixed(5),
    sourcelat: s.lat.toFixed(5),
    sourcez: String(s.z),
    targetlon: t.lon.toFixed(5),
    targetlat: t.lat.toFixed(5),
    targetz: String(t.z)
  })

export interface Feature {
  geometry: { coordinates: [number, number][] }
  properties: {
    m: number
    z: number
    timeEstimateSeconds: number
    flags: string[]
  }
}

/**
 * Group consecutive path pieces by level; a change of level is a stairs/lift
 * hop. Changing the persisted `WalkResult` payload produced here requires
 * bumping `version` in `src/data/venues/routes.json` so D1 stops serving old
 * cached rows.
 */
export const buildWalk = (features: Feature[]): WalkResult => {
  const result: WalkResult = {
    metres: 0,
    seconds: 0,
    segments: [],
    changes: []
  }
  for (const f of features) {
    const { z, m, timeEstimateSeconds, flags } = f.properties
    const pts = f.geometry.coordinates
    result.metres += m
    result.seconds += timeEstimateSeconds
    const last = result.segments.at(-1)
    if (last && last.z === z) {
      last.pts.push(
        ...pts
          .slice(1)
          .flat()
          .map((c) => +c.toFixed(6))
      )
      continue
    }
    if (last) {
      const [lon, lat] = pts[0]
      result.changes.push({
        lon,
        lat,
        from: last.z,
        to: z,
        stairs: flags.includes("STAIR")
      })
    }
    result.segments.push({ z, pts: pts.flat().map((c) => +c.toFixed(6)) })
  }
  result.metres = Math.round(result.metres)
  result.seconds = Math.round(result.seconds)
  return result
}
