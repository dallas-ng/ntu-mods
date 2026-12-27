import registry from "../../pipelines/registry.json"

import { dayName } from "@/lib/format"

/** One entry of pipelines/registry.json, the list of every data pipeline. */
export interface Pipeline {
  id: string
  name: string
  source: string
  /** Off here is off everywhere; /cmd cannot turn it back on. */
  enabled: boolean
  runsOn: "github" | "worker" | "manual"
  workflow: string | null
  /** Cron in UTC, or null when something else starts it. */
  schedule: string | null
  /** Alert when the last good run is older than this. */
  maxAgeHours: number | null
  command: string[] | null
  approval: "pull-request" | "merged-data" | "none"
  /** The branch its pull requests come from. */
  branch: string | null
  hosts: string[]
  writes: string[]
  tables: string[]
}

export const PIPELINES = registry.pipelines as Pipeline[]

/** 510 -> "8:30 am" */
const clock = (minutes: number) => {
  const hour = Math.floor(minutes / 60) % 24
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${hour < 12 ? "am" : "pm"}`
}

/** The registry's schedule, a cron in UTC, in words and Singapore time. */
export function describeSchedule({
  runsOn,
  schedule,
  approval
}: Pick<Pipeline, "runsOn" | "schedule" | "approval">): string {
  if (runsOn === "manual") return "By hand"
  if (schedule === null)
    return approval === "merged-data"
      ? "After each merge"
      : runsOn === "worker"
        ? "When a student needs it"
        : "Not scheduled"
  const fixed = /^(\d+) (\d+) \* \* (\*|[0-6])$/.exec(schedule)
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
