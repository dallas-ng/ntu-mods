import registry from "../../pipelines/registry.json"

import { dayName } from "@/lib/format"

/** One entry of pipelines/registry.json, the list of every data pipeline. */
export interface RegistryEntry {
  /** Also names its workflow, its branch and its script. */
  id: string
  name: string
  source: string
  /** Off here is off everywhere; /cmd cannot turn it back on. */
  enabled: boolean
  runsOn: "github" | "worker" | "manual"
  /** Cron in UTC, or null when something else starts it. */
  schedule: string | null
  /** Alert when the last good run is older than this. */
  maxAgeHours: number | null
  command: string[] | null
  approval: "pull-request" | "none"
  hosts: string[]
  writes: string[]
  tables: string[]
}

export interface Pipeline extends RegistryEntry {
  /** Its file in .github/workflows. */
  workflow: string | null
  /** The branch its pull requests come from. */
  branch: string | null
}

export const PIPELINES = (registry.pipelines as RegistryEntry[]).map(
  (entry): Pipeline => {
    const onGithub = entry.runsOn === "github"
    return {
      ...entry,
      workflow: onGithub ? `${entry.id}.yml` : null,
      branch:
        onGithub && entry.approval === "pull-request"
          ? `data/${entry.id}`
          : null
    }
  }
)

/**
 * 9:15 am in Singapore, when every scheduled pipeline is due. NTU's vacancy
 * page opens at 9, so each one starts with all of its sources open.
 */
export const DAILY = "15 1 * * *"
/** The same time on Mondays. */
export const WEEKLY = "15 1 * * 1"

/** A cron at one time of the day, every day or on one weekday. */
const FIXED_TIME = /^(\d+) (\d+) \* \* (\*|[0-6])$/

/** When such a schedule last came round, or null for any other. */
export function lastDue(schedule: string | null, now: number): number | null {
  const fixed = FIXED_TIME.exec(schedule ?? "")
  if (!fixed) return null
  const [, minute, hour, weekday] = fixed
  const due = new Date(now)
  due.setUTCHours(Number(hour), Number(minute), 0, 0)
  while (
    due.getTime() > now ||
    (weekday !== "*" && due.getUTCDay() !== Number(weekday))
  )
    due.setUTCDate(due.getUTCDate() - 1)
  return due.getTime()
}

/** When such a schedule comes round next, or null for any other. */
export const nextDue = (schedule: string | null, now: number) =>
  lastDue(schedule, now + (schedule?.endsWith("*") ? 1 : 7) * 24 * 3_600_000)

/** Whether the site starts it (src/lib/server/pipelines/start.ts). */
export const startedBySite = (pipeline: Pipeline): boolean =>
  pipeline.workflow !== null &&
  pipeline.schedule !== null &&
  pipeline.approval === "pull-request"

/** Whether a run the site starts has worked since it was last due. */
export function alreadyRan(
  pipeline: Pipeline,
  lastOkAt: number | null,
  now: number
): boolean {
  const due = startedBySite(pipeline) ? lastDue(pipeline.schedule, now) : null
  return due !== null && (lastOkAt ?? 0) >= due
}

/** 510 -> "8:30 am" */
const clock = (minutes: number) => {
  const hour = Math.floor(minutes / 60) % 24
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`
}

/** The registry's schedule, a cron in UTC, in words and Singapore time. */
export function describeSchedule({
  runsOn,
  schedule
}: Pick<Pipeline, "runsOn" | "schedule">): string {
  if (runsOn === "manual") return "By hand"
  if (schedule === null)
    return runsOn === "worker" ? "When a student needs it" : "Not scheduled"
  const fixed = FIXED_TIME.exec(schedule)
  if (fixed) {
    const minutes = Number(fixed[2]) * 60 + Number(fixed[1]) + 8 * 60
    const day =
      fixed[3] === "*"
        ? "Daily"
        : `${dayName((Number(fixed[3]) + Math.floor(minutes / 1440)) % 7 || 7)}s`
    return `${day}, ${clock(minutes % 1440)}`
  }
  const hours = /^\* (\d+)-(\d+) \* \* \*$/.exec(schedule)
  if (hours)
    return `Daily, ${clock((Number(hours[1]) + 8) * 60)} to ${clock((Number(hours[2]) + 9) * 60)}`
  return schedule
}
