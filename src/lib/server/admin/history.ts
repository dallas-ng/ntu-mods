import { env } from "cloudflare:workers"

import { PIPELINES } from "@/lib/pipelines"
import { cached } from "@/lib/server/admin/cache"
import { githubGet, type WorkflowRun } from "@/lib/server/pipelines/github"
import {
  readSwitchLog,
  type PipelineEvent
} from "@/lib/server/pipelines/switches"

/** Every pipeline's runs on GitHub over the last two weeks, for /cmd. */

const HOUR = 3_600_000
export const HISTORY_DAYS = 14

/** "off": it started, saw it was switched off, and did nothing. */
export type RunResult = "finished" | "failed" | "running" | "off"

export interface Run {
  id: number
  pipeline: string
  url: string
  result: RunResult
  byHand: boolean
  startedAt: number
  /** Null while it is running. */
  durationMs: number | null
}

export interface RunHistory {
  /** Newest first. */
  runs: Run[]
  error: string | null
}

/** "2026-12-27" in Singapore. */
const sgDay = (at: number) => new Date(at + 8 * HOUR).toISOString().slice(0, 10)

/** `log` holds on and off events, newest first. */
const wasOff = (log: PipelineEvent[], pipeline: string, at: number) =>
  log.find((event) => event.pipeline === pipeline && event.at <= at)?.action ===
  "off"

export function toRuns(raw: WorkflowRun[], log: PipelineEvent[]): Run[] {
  const seen = new Map<number, Run>()
  for (const run of raw) {
    const file = run.path.split("/").pop()
    const pipeline = PIPELINES.find((p) => p.workflow === file)?.id
    const done = run.status === "completed"
    if (
      !pipeline ||
      (done && ["cancelled", "skipped"].includes(run.conclusion ?? ""))
    )
      continue
    const startedAt = Date.parse(run.run_started_at)
    seen.set(run.id, {
      id: run.id,
      pipeline,
      url: run.html_url,
      result: !done
        ? "running"
        : wasOff(log, pipeline, startedAt)
          ? "off"
          : run.conclusion === "success"
            ? "finished"
            : "failed",
      byHand: run.event === "workflow_dispatch",
      startedAt,
      durationMs: done ? Date.parse(run.updated_at) - startedAt : null
    })
  }
  return [...seen.values()].sort((a, b) => b.startedAt - a.startedAt)
}

/** One entry per day, oldest first, each with that day's runs. */
export function runDays(
  runs: Run[],
  pipeline: string,
  now: number
): { at: number; runs: Run[] }[] {
  return Array.from({ length: HISTORY_DAYS }, (_, i) => {
    const at = now - (HISTORY_DAYS - 1 - i) * 24 * HOUR
    return {
      at,
      runs: runs.filter(
        (run) => run.pipeline === pipeline && sgDay(run.startedAt) === sgDay(at)
      )
    }
  })
}

// Three questions cover every pipeline: what the clock started, what a person
// started, and publishing, which a merge starts. Asking for all runs instead
// would mostly return the checks on pull requests.
const SOURCES = [
  "/actions/runs?event=schedule&",
  "/actions/runs?event=workflow_dispatch&",
  "/actions/workflows/data-publish.yml/runs?"
]

export const getRunHistory = cached<RunHistory>(2 * 60_000, async () => {
  const since = sgDay(Date.now() - (HISTORY_DAYS - 1) * 24 * HOUR)
  const from = encodeURIComponent(`>=${since}T00:00:00+08:00`)
  try {
    const [log, ...pages] = await Promise.all([
      env.DB ? readSwitchLog(env.DB) : [],
      ...SOURCES.map((source) =>
        githubGet<{ workflow_runs?: WorkflowRun[] }>(
          `${source}branch=main&per_page=100&created=${from}`
        )
      )
    ])
    const raw = pages.flatMap((page) => page.workflow_runs ?? [])
    return { runs: toRuns(raw, log), error: null }
  } catch (error) {
    return {
      runs: [],
      error: error instanceof Error ? error.message : String(error)
    }
  }
})
