import { getSemesterCalendar } from "@/lib/academic-calendar"
import {
  addDays,
  parseUtcDate,
  toIsoDate
} from "@/lib/academic-calendar-events"

import { RETENTION_DAYS } from "./config"

/**
 * Where a semester's swaps are:
 *
 * - `closed`: before registration. Browse only.
 * - `posting`: registration has opened. Post requests; nothing is matched.
 * - `matching`: add/drop, teaching weeks 1 and 2. Requests are matched.
 * - `ended`: after add/drop. Browse only.
 */
export type SwapPhase = "closed" | "posting" | "matching" | "ended"

/** Same registration window as the vacancy sweep (lib/vacancy/schedule.ts). */
const POSTING_OPENS_DAYS = 42
const ADD_DROP_DAYS = 14

export interface SwapWindow {
  postingOpensAt: number
  matchingOpensAt: number
  closesAt: number
  /** Accounts made for this semester are deleted at this time. */
  purgeAt: number
}

const sgt = (date: string, plusDays: number) =>
  Date.parse(
    `${toIsoDate(addDays(parseUtcDate(date), plusDays))}T00:00:00+08:00`
  )

/** "2026_2" -> its window, or null when NTU has published no dates for it. */
export function swapWindow(sem: string): SwapWindow | null {
  const week1 = getSemesterCalendar(sem.replace("_", ";"))?.teachingWeeks["1"]
  if (!week1) return null
  return {
    postingOpensAt: sgt(week1, -POSTING_OPENS_DAYS),
    matchingOpensAt: sgt(week1, 0),
    closesAt: sgt(week1, ADD_DROP_DAYS),
    purgeAt: sgt(week1, ADD_DROP_DAYS + RETENTION_DAYS)
  }
}

export function swapPhase(window: SwapWindow | null, now: number): SwapPhase {
  if (!window || now < window.postingOpensAt) return "closed"
  if (now < window.matchingOpensAt) return "posting"
  if (now < window.closesAt) return "matching"
  return "ended"
}

/** Students can sign in, post, change requests and watch indexes. */
export const isSwapOpen = (phase: SwapPhase) =>
  phase === "posting" || phase === "matching"
