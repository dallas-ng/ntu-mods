import type { RunResult } from "@/lib/server/admin/history"
import type { Health } from "@/lib/server/pipelines/watchdog"
import { SINGAPORE_TIME_ZONE } from "@/lib/singapore-time"

/** How /cmd colours a status. The icon and the words always say it too. */
export type Tone = "good" | "bad" | "warn" | "idle"

export const STATES: Record<Health["state"], [string, Tone]> = {
  ok: ["Working", "good"],
  "ntu-down": ["Source was down", "warn"],
  failed: ["Failed", "bad"],
  stale: ["Overdue", "bad"],
  mismatch: ["Out of step", "bad"],
  waiting: ["Waiting", "idle"],
  manual: ["Run by hand", "idle"],
  off: ["Off", "warn"],
  unknown: ["Unknown", "warn"]
}

export const RESULTS: Record<RunResult, [string, Tone]> = {
  finished: ["Finished", "good"],
  failed: ["Failed", "bad"],
  running: ["Running", "idle"],
  off: ["Off, did nothing", "warn"]
}

const sg = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-SG", {
    timeZone: SINGAPORE_TIME_ZONE,
    ...options
  })
const DATE_TIME = sg({
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit"
})
const DATE = sg({ day: "numeric", month: "short", year: "numeric" })
const DAY = sg({ weekday: "short", day: "numeric", month: "short" })

const format = (formatter: Intl.DateTimeFormat) => (at: string | number) => {
  const date = new Date(at)
  return Number.isNaN(date.getTime()) ? "Unknown" : formatter.format(date)
}
export const dateTime = format(DATE_TIME)
export const dateOnly = format(DATE)
export const dayOnly = format(DAY)

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`

export function relativeTime(at: number, now = Date.now()): string {
  const mins = Math.max(0, Math.floor((now - at) / 60_000))
  if (mins < 1) return "Just now"
  if (mins < 60) return `${mins} min ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} hr ago`
  return `${plural(Math.floor(hours / 24), "day")} ago`
}

export function duration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  if (total < 60) return `${total} s`
  const mins = Math.round(total / 60)
  if (mins < 60) return `${mins} min`
  return mins % 60
    ? `${Math.floor(mins / 60)} hr ${mins % 60} min`
    : `${mins / 60} hr`
}
