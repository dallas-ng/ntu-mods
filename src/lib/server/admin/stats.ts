import { env } from "cloudflare:workers"

import type { DataStatus } from "@/types/data"
import { CURRENT_SEM } from "@/lib/semester-terms"
import { cached } from "@/lib/server/admin/cache"
import { readBuiltFile } from "@/lib/server/edge/built-file"
import { latestReading } from "@/lib/server/pipelines/watchdog"
import { currentSwap, isMissingTable } from "@/lib/server/swap/semester"
import { readSwapStats } from "@/lib/server/swap/stats"
import { readBreaker, type Breaker } from "@/lib/server/vacancy/sweep"
import { vacancyMode, type VacancyMode } from "@/lib/vacancy/schedule"

type OrError<T> = T | { error: string }

export interface SemesterStats {
  /** "2026_2" */
  sem: string
  courses: number
  indexes: number
  exams: number
}

export interface DataStats {
  /** The six newest. Empty outside a deployed build. */
  semesters: SemesterStats[]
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

const TABLES = [
  "article_views",
  "pipeline_events",
  "vacancy_history",
  "vacancy_latest",
  "walks"
]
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

export const getDataStats = cached<DataStats>(60_000, async () => {
  const [semesters, status, version] = await Promise.all([
    readBuiltFile<Record<string, { counts: Omit<SemesterStats, "sem"> }>>(
      "/semester-versions.json"
    ),
    readBuiltFile<DataStatus>("/data/api/status.json"),
    readBuiltFile<{ version: string }>("/data-version.json")
  ])
  return {
    semesters: Object.entries(semesters ?? {})
      .map(([sem, { counts }]) => ({ sem, ...counts }))
      .sort((a, b) => (a.sem < b.sem ? 1 : -1))
      .slice(0, 6),
    updated: status?.updated ?? null,
    dataVersion: version?.version ?? null
  }
})

async function readSystem(db: D1Database): Promise<SystemStats> {
  const [counts, state, articles] = await Promise.all([
    // Counting reads every row, so this runs for the System view only.
    db
      .prepare(
        `SELECT (SELECT MAX(at) FROM vacancy_latest) AS latest_at, ${TABLES.map((name) => `(SELECT COUNT(*) FROM ${name}) AS ${name}`).join(", ")}`
      )
      .first<Record<string, number | null>>(),
    db
      .prepare(
        "SELECT key, value FROM vacancy_state WHERE key IN ('breaker','lease')"
      )
      .all<{ key: string; value: string }>(),
    db
      .prepare(
        `SELECT slug, SUM(n) AS views FROM (
           SELECT slug, COUNT(*) AS n FROM article_views GROUP BY slug
           UNION ALL
           SELECT slug, n FROM article_view_baselines
         ) GROUP BY slug ORDER BY views DESC, slug LIMIT 6`
      )
      .all<{ slug: string; views: number }>()
  ])
  const stateValue = (key: string) =>
    state.results?.find((row) => row.key === key)?.value
  return {
    tables: TABLES.map((name) => ({ name, rows: num(counts?.[name]) })).sort(
      (a, b) => b.rows - a.rows
    ),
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

/** Null until the marketplace has its database. */
export const getSwapStats = cached(60_000, async () => {
  if (!env.SWAPS_DB) return null
  const now = Date.now()
  try {
    const stats = await readSwapStats(env.SWAPS_DB, now)
    return { phase: currentSwap(now).phase, ...stats }
  } catch (error) {
    return isMissingTable(error) ? null : { error: String(error) }
  }
})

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
  indexSwapDisabled: Boolean(env.INDEX_SWAP_DISABLED),
  mcpDisabled: Boolean(env.MCP_DISABLED),
  vacancySweepDisabled: Boolean(env.VACANCY_SWEEP_DISABLED)
})
