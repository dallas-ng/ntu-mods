import { waitUntil } from "cloudflare:workers"

import { VACANCY_CACHE_HEADERS } from "@/lib/edge-cache"
import { noTable } from "@/lib/server/db/no-table"
import { readSession } from "@/lib/server/db/read-session"
import { json, NOINDEX_HEADER, PUBLIC_API_HEADERS } from "@/lib/server/json"
import type { VacancyFeed } from "@/lib/vacancy/feed"
import { type HistoryRow, timeToFull } from "@/lib/vacancy/history"
import type { VacancyCounts } from "@/lib/vacancy/parse"
import {
  VACANCY_INTERVAL_MINUTES,
  vacancyMode,
  type VacancyMode
} from "@/lib/vacancy/schedule"

/** The cached HTTP response for `/api/vacancies`. */
export const vacancyFeedResponse = (feed: VacancyFeed) =>
  json(feed, 200, {
    ...PUBLIC_API_HEADERS,
    ...VACANCY_CACHE_HEADERS
  })

const FEED_RESPONSE_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "X-Content-Type-Options": "nosniff",
  ...PUBLIC_API_HEADERS,
  ...VACANCY_CACHE_HEADERS
} as const

/**
 * Serialises `/api/vacancies` directly from D1 rows, splicing each row's
 * already-JSON `data` payload instead of parsing and re-stringifying ~1,150
 * course objects on every edge cache miss.
 */
export async function readVacancyFeedResponse(
  db: D1Database | undefined,
  now: number
): Promise<{ semester: string | null; response: Response }> {
  if (!db) {
    return { semester: null, response: vacancyFeedResponse(toFeed([], now)) }
  }
  let rows: LatestRow[]
  try {
    const { results } = await readSession(db).prepare(FEED_SQL).all<LatestRow>()
    rows = results ?? []
  } catch (error) {
    if (noTable(error)) {
      return { semester: null, response: vacancyFeedResponse(toFeed([], now)) }
    }
    throw error
  }
  if (rows.length === 0) {
    return { semester: null, response: vacancyFeedResponse(toFeed([], now)) }
  }
  const { sem } = rows[0]
  const mode = vacancyMode(now, sem)
  const parts: string[] = []
  for (const { code, at, data } of rows) {
    if (code === null || at === null || data === null) continue
    if (!data.startsWith("{") || !data.endsWith("}")) {
      console.error(`[vacancy] skipping malformed feed row ${code}`)
      continue
    }
    parts.push(`${JSON.stringify(code)}:{"at":${at},"indexes":${data}}`)
  }
  const body = `{"semester":${JSON.stringify(sem)},"mode":${JSON.stringify(mode)},"intervalMinutes":${VACANCY_INTERVAL_MINUTES[mode]},"courses":{${parts.join(",")}}}`
  return {
    semester: sem,
    response: new Response(body, {
      status: 200,
      headers: FEED_RESPONSE_HEADERS
    })
  }
}

/** A course's newest reading. All but `sem` are null when NTU lists none. */
interface LatestRow {
  sem: string
  code: string | null
  at: number | null
  data: string | null
}

/** The semester the sweep last read. */
const NEWEST = "SELECT sem FROM vacancy_latest ORDER BY at DESC LIMIT 1"
const FEED_SQL = `SELECT sem, code, at, data FROM vacancy_latest WHERE sem = (${NEWEST})`
// Joined, so the semester still comes back for a course NTU does not list.
const COURSE_SQL = `SELECT newest.sem, l.code, l.at, l.data
  FROM (${NEWEST}) newest
  LEFT JOIN vacancy_latest l ON l.sem = newest.sem AND l.code = ?1`
const HISTORY_SQL = `SELECT index_key AS "index", at, vacancies, waitlist
  FROM vacancy_history WHERE sem = (${NEWEST}) AND code = ?1`

function toFeed(rows: LatestRow[], now: number): VacancyFeed {
  if (rows.length === 0)
    return { semester: null, mode: "off", intervalMinutes: 0, courses: {} }
  const { sem } = rows[0]
  const mode = vacancyMode(now, sem)
  const courses: VacancyFeed["courses"] = {}
  for (const { code, at, data } of rows) {
    if (code === null || at === null || data === null) continue
    try {
      courses[code] = {
        at,
        indexes: JSON.parse(data) as Record<string, VacancyCounts>
      }
    } catch (error) {
      console.error(`[vacancy] skipping malformed feed row ${code}`, error)
    }
  }
  return {
    semester: sem,
    mode,
    intervalMinutes: VACANCY_INTERVAL_MINUTES[mode],
    courses
  }
}

/**
 * Every course's newest reading for the semester the sweep last read. No table
 * yet means no sweep has run, which reads as an empty feed.
 */
export async function readVacancyFeed(
  db: D1Database | undefined,
  now: number
): Promise<VacancyFeed> {
  if (!db) return toFeed([], now)
  try {
    const { results } = await readSession(db).prepare(FEED_SQL).all<LatestRow>()
    return toFeed(results ?? [], now)
  } catch (error) {
    if (noTable(error)) return toFeed([], now)
    throw error
  }
}

/**
 * The newest readings for several courses in one D1 statement, without history.
 * The semester still comes back when none of the codes are listed.
 */
export async function readCoursesVacancies(
  db: D1Database | undefined,
  codes: string[],
  now: number
): Promise<VacancyFeed> {
  if (!db || codes.length === 0) return toFeed([], now)
  const placeholders = codes.map((_, i) => `?${i + 1}`).join(", ")
  const sql = `SELECT newest.sem, l.code, l.at, l.data
  FROM (${NEWEST}) newest
  LEFT JOIN vacancy_latest l ON l.sem = newest.sem AND l.code IN (${placeholders})`
  try {
    const { results } = await readSession(db)
      .prepare(sql)
      .bind(...codes)
      .all<LatestRow>()
    return toFeed(results ?? [], now)
  } catch (error) {
    if (noTable(error)) return toFeed([], now)
    throw error
  }
}

/**
 * The same feed with one course in it, plus how long its indexes took to fill.
 * One trip to D1, and only that course's rows are read.
 */
export async function readCourseVacancies(
  db: D1Database | undefined,
  code: string,
  now: number
): Promise<VacancyFeed> {
  if (!db) return toFeed([], now)
  const session = readSession(db)
  let latest: D1Result<unknown>
  let history: D1Result<unknown>
  try {
    ;[latest, history] = await session.batch([
      session.prepare(COURSE_SQL).bind(code),
      session.prepare(HISTORY_SQL).bind(code)
    ])
  } catch (error) {
    if (noTable(error)) return toFeed([], now)
    throw error
  }
  const feed = toFeed((latest.results ?? []) as LatestRow[], now)
  const course = feed.courses[code]
  if (course)
    course.timeToFull = timeToFull((history.results ?? []) as HistoryRow[])
  return feed
}

// One key per course and code revision, whoever asks: the module page and the
// MCP tool share it so a location reads D1 at most once per sweep window for a
// course, while code deploys immediately move to a fresh key so caches.default
// never re-poisons Workers Cache after a `vacancies` purge.
const courseKey = (origin: string, code: string) => {
  const version = import.meta.env.VACANCY_CACHE_VERSION
  return new Request(
    version
      ? `${origin}/api/vacancies/${code}?v=${version}`
      : `${origin}/api/vacancies/${code}`
  )
}

/**
 * How long caches.default keeps one course's copy, by sweep cadence. The copy
 * stays fresh for half the sweep interval (or a minute when off), then serves
 * stale while revalidating in the background until the hard max-age.
 */
export const vacancyCourseCacheTtl = (
  mode: VacancyMode
): { freshSeconds: number; maxAgeSeconds: number } => {
  switch (mode) {
    case "registration":
      return { freshSeconds: 300, maxAgeSeconds: 900 }
    case "term":
      return { freshSeconds: 1800, maxAgeSeconds: 3600 }
    case "off":
      return { freshSeconds: 60, maxAgeSeconds: 300 }
  }
}

export interface CourseVacanciesRefresh {
  db: D1Database | undefined
  now: number
}

/** This location's copy of a course's feed. `code` is in capitals. */
export async function cachedCourseVacancies(
  origin: string,
  code: string,
  refresh?: CourseVacanciesRefresh
): Promise<Response | undefined> {
  const hit = await caches.default.match(courseKey(origin, code))
  if (!hit) return undefined
  if (refresh) {
    const rawFreshUntil = hit.headers.get("X-Vacancy-Fresh-Until")
    const freshUntil =
      rawFreshUntil === null ? Number.NaN : Number(rawFreshUntil)
    if (Number.isFinite(freshUntil) && refresh.now >= freshUntil) {
      waitUntil(
        freshCourseVacancies(refresh.db, origin, code, refresh.now).catch(
          (error) => console.error("[vacancy] swr refresh failed", error)
        )
      )
    }
  }
  const headers = new Headers(hit.headers)
  headers.delete("X-Vacancy-Fresh-Until")
  for (const [key, value] of Object.entries({
    ...NOINDEX_HEADER,
    ...VACANCY_CACHE_HEADERS
  }))
    headers.set(key, value)
  return new Response(hit.body, {
    status: hit.status,
    statusText: hit.statusText,
    headers
  })
}

/** The same from D1, kept for its sweep-aligned TTL with background refresh. */
export async function freshCourseVacancies(
  db: D1Database | undefined,
  origin: string,
  code: string,
  now: number
): Promise<Response> {
  const feed = await readCourseVacancies(db, code, now)
  // Before the first sweep there is nothing worth keeping.
  if (feed.semester === null)
    return json(feed, 200, { ...NOINDEX_HEADER, "Cache-Control": "no-store" })
  const response = json(feed, 200, {
    ...NOINDEX_HEADER,
    ...VACANCY_CACHE_HEADERS
  })
  const { freshSeconds, maxAgeSeconds } = vacancyCourseCacheTtl(feed.mode)
  const cacheHeaders = new Headers(response.headers)
  cacheHeaders.set("Cache-Control", `public, max-age=${maxAgeSeconds}`)
  cacheHeaders.set("X-Vacancy-Fresh-Until", String(now + freshSeconds * 1000))
  waitUntil(
    caches.default.put(
      courseKey(origin, code),
      new Response(response.clone().body, {
        status: response.status,
        headers: cacheHeaders
      })
    )
  )
  return response
}

const PAGE_ROWS = 10_000
const PAGE_SQL = `SELECT sem, code, index_key, at, vacancies, waitlist
  FROM vacancy_history WHERE (sem, code, index_key, at) > (?1, ?2, ?3, ?4)
  ORDER BY sem, code, index_key, at LIMIT ${PAGE_ROWS}`
const SEMESTER_PAGE_SQL = `SELECT sem, code, index_key, at, vacancies, waitlist
  FROM vacancy_history WHERE sem = ?1 AND (code, index_key, at) > (?2, ?3, ?4)
  ORDER BY code, index_key, at LIMIT ${PAGE_ROWS}`

type HistoryPageRow = {
  sem: string
  code: string
  index_key: string
} & HistoryRow

const historyRows = (results: HistoryPageRow[]) =>
  results.map((row) =>
    [
      row.sem,
      row.code,
      row.index_key,
      row.at,
      row.vacancies,
      row.waitlist
    ].join(",")
  )

/**
 * The history after one row, as "sem,code,index,at", with where to go on. Not
 * from a replica: each page could come from a different one.
 */
export async function readHistoryPage(
  db: D1Database,
  after: string
): Promise<{ rows: string[]; next: string | null }> {
  const [sem = "", code = "", index = "", at] = after.split(",")
  const { results = [] } = await db
    .prepare(PAGE_SQL)
    .bind(sem, code, index, Number(at) || 0)
    .all<HistoryPageRow>()
  const rows = historyRows(results)
  return {
    rows,
    next:
      rows.length === PAGE_ROWS
        ? (rows.at(-1) ?? "").split(",").slice(0, 4).join(",")
        : null
  }
}

/**
 * One semester's history after one row, as "code,index,at", with where to go
 * on. Not from a replica: each page could come from a different one.
 */
export async function readSemesterHistoryPage(
  db: D1Database,
  sem: string,
  after: string
): Promise<{ rows: string[]; next: string | null }> {
  const [code = "", index = "", at] = after.split(",")
  const { results = [] } = await db
    .prepare(SEMESTER_PAGE_SQL)
    .bind(sem, code, index, Number(at) || 0)
    .all<HistoryPageRow>()
  const rows = historyRows(results)
  return {
    rows,
    next:
      rows.length === PAGE_ROWS
        ? (rows.at(-1) ?? "").split(",").slice(1, 4).join(",")
        : null
  }
}
