import { env } from "cloudflare:workers"

import type { DataStatus } from "@/types/data"
import { CURRENT_SEM } from "@/lib/semester-terms"
import { cached } from "@/lib/server/admin/cache"
import { latestReading } from "@/lib/server/pipelines/watchdog"
import { readBreaker, type Breaker } from "@/lib/server/vacancy/sweep"
import { vacancyMode, type VacancyMode } from "@/lib/vacancy/schedule"

type OrError<T> = T | { error: string }

export interface SemesterStats {
  sem: string
  name: string
  offerings: number
  indexes: number
  exams: number
  coursesLoadedAt: string | null
  examsLoadedAt: string | null
}

export interface DataStats {
  /** The six newest. */
  semesters: OrError<SemesterStats[]>
  /** When the course data in this build last changed: "2026-12-24". */
  updated: string | null
  dataVersion: string | null
}

export interface SystemStats {
  tables: { name: string; rows: number }[]
  vacancy: {
    latestAt: number | null
    courses: number
    breaker: Breaker
    leaseHeld: boolean
  }
  articles: { slug: string; views: number }[]
}

interface LoadRow {
  sem: string
  name: string
  sort_key: number
  scope: string
  loaded_at: string
  row_counts: string | null
}

const LOADED = [
  "offerings",
  "offering_programmes",
  "class_indexes",
  "class_slots",
  "prerequisites",
  "exams"
]
const LIVE = ["article_views", "walks", "vacancy_history", "vacancy_latest"]
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)

async function withDb<T>(
  read: (db: D1Database) => Promise<T>
): Promise<OrError<T>> {
  if (!env.DB) return { error: "D1 binding missing" }
  try {
    return await read(env.DB)
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

function parseCounts(raw: string | null): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(raw ?? "{}")
    return Object.fromEntries(
      Object.entries(parsed ?? {}).map(([key, value]) => [key, num(value)])
    )
  } catch {
    return {}
  }
}

async function readLoads(db: D1Database) {
  const { results = [] } = await db
    .prepare(
      "SELECT l.sem, s.name, s.sort_key, l.scope, l.loaded_at, l.row_counts FROM loads l JOIN semesters s ON s.sem = l.sem ORDER BY s.sort_key DESC"
    )
    .all<LoadRow>()
  return results.map(({ row_counts, ...load }) => ({
    ...load,
    counts: parseCounts(row_counts)
  }))
}

async function readSemesters(db: D1Database): Promise<SemesterStats[]> {
  const semesters = new Map<string, SemesterStats>()
  for (const { sem, name, scope, loaded_at, counts } of await readLoads(db)) {
    const row = semesters.get(sem) ?? {
      sem,
      name,
      offerings: 0,
      indexes: 0,
      exams: 0,
      coursesLoadedAt: null,
      examsLoadedAt: null
    }
    semesters.set(sem, row)
    if (scope === "courses") {
      row.offerings = counts.offerings ?? 0
      row.indexes = counts.class_indexes ?? 0
      row.coursesLoadedAt = loaded_at
    } else if (scope === "exams") {
      row.exams = counts.exams ?? 0
      row.examsLoadedAt = loaded_at
    }
  }
  return [...semesters.values()].slice(0, 6)
}

async function readAsset<T>(path: string): Promise<T | null> {
  try {
    const res = await env.ASSETS?.fetch(`https://assets${path}`)
    return res?.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}

export const getDataStats = cached<DataStats>(60_000, async () => {
  const [semesters, status, version] = await Promise.all([
    withDb(readSemesters),
    readAsset<DataStatus>("/data/api/status.json"),
    readAsset<{ version?: string }>("/data-version.json")
  ])
  return {
    semesters,
    updated: status?.updated ?? null,
    dataVersion: version?.version ?? null
  }
})

async function readSystem(db: D1Database): Promise<SystemStats> {
  const [loads, counts, state, articles] = await Promise.all([
    readLoads(db),
    // Counting reads every row, so this runs for the System view only.
    db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM semesters) AS semesters, (SELECT MAX(at) FROM vacancy_latest) AS latest_at, ${LIVE.map((name) => `(SELECT COUNT(*) FROM ${name}) AS ${name}`).join(", ")}`
      )
      .first<Record<string, number | null>>(),
    db
      .prepare(
        "SELECT key, value FROM vacancy_state WHERE key IN ('breaker','lease')"
      )
      .all<{ key: string; value: string }>(),
    db
      .prepare(
        "SELECT slug, COUNT(*) AS views FROM article_views GROUP BY slug ORDER BY views DESC, slug LIMIT 6"
      )
      .all<{ slug: string; views: number }>()
  ])
  const stateValue = (key: string) =>
    state.results?.find((row) => row.key === key)?.value
  return {
    tables: [
      { name: "semesters", rows: num(counts?.semesters) },
      ...LOADED.map((name) => ({
        name,
        rows: loads.reduce((sum, load) => sum + (load.counts[name] ?? 0), 0)
      })),
      ...LIVE.map((name) => ({ name, rows: num(counts?.[name]) }))
    ].sort((a, b) => b.rows - a.rows),
    vacancy: {
      latestAt: counts?.latest_at ?? null,
      courses: num(counts?.vacancy_latest),
      breaker: readBreaker(stateValue("breaker")),
      leaseHeld: num(stateValue("lease")) > Date.now()
    },
    articles: articles.results ?? []
  }
}

export const getSystemStats = cached(60_000, () => withDb(readSystem))

/** When vacancies were last read, and how often they are read now. */
export const getVacancyReading = async (): Promise<{
  at: number | null
  mode: VacancyMode
}> => {
  const at = await withDb(latestReading)
  return {
    at: typeof at === "number" ? at : null,
    mode: vacancyMode(Date.now(), CURRENT_SEM)
  }
}

/** Worker secrets that turn a feature off without a deploy. */
export const killSwitches = () => ({
  mcpDisabled: Boolean(env.MCP_DISABLED),
  vacancySweepDisabled: Boolean(env.VACANCY_SWEEP_DISABLED)
})
