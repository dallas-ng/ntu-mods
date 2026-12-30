import { getSemesterCalendar } from "@/lib/academic-calendar"
import {
  addDays,
  parseUtcDate,
  toIsoDate
} from "@/lib/academic-calendar-events"
import { semToCode } from "@/lib/semester-terms"

import {
  HOUR_MS,
  SWAP_BANNER_LIVE,
  SWAP_DATES,
  SWAP_DEFAULT_DAYS,
  SWAP_TIMING,
  type SwapDates
} from "./config"

/**
 * Where a semester's swaps are. The dates are in config.ts.
 *
 * - `closed`: not open yet. Browse only.
 * - `early`: the days before add/drop. Requests are matched and accepted, but
 *   STARS does not swap indexes yet.
 * - `add_drop`: the same, and students can swap.
 * - `ended`: after add/drop. Browse only.
 */
export type SwapPhase = "closed" | "early" | "add_drop" | "ended"

export interface SwapWindow {
  opensAt: number
  addDropAt: number
  /** The last minute for swaps accepted before add/drop. */
  earlyUntil: number
  /** Midnight after the last day. */
  closesAt: number
  /** Accounts made for this semester are deleted at this time. */
  purgeAt: number
}

const plusDays = (date: string, days: number) =>
  toIsoDate(addDays(parseUtcDate(date), days))

const sgt = (date: string, days = 0) =>
  Date.parse(`${plusDays(date, days)}T00:00:00+08:00`)

function defaultDates(sem: string): SwapDates | null {
  const week1 = getSemesterCalendar(semToCode(sem))?.teachingWeeks["1"]
  if (!week1) return null
  const { opensBefore, earlySwaps, addDrop } = SWAP_DEFAULT_DAYS
  return {
    opens: plusDays(week1, -opensBefore),
    addDropStarts: week1,
    earlySwapsUntil: plusDays(week1, earlySwaps - 1),
    closes: plusDays(week1, addDrop - 1)
  }
}

/** "2026_2" -> its window, or null when there are no dates for it. */
export function swapWindow(sem: string): SwapWindow | null {
  const dates = SWAP_DATES[sem] ?? defaultDates(sem)
  if (!dates) return null
  return {
    opensAt: sgt(dates.opens),
    addDropAt: sgt(dates.addDropStarts),
    earlyUntil: sgt(dates.earlySwapsUntil, 1) - 60_000,
    closesAt: sgt(dates.closes, 1),
    purgeAt: sgt(dates.closes, 1 + SWAP_TIMING.retentionDays)
  }
}

/**
 * When the site stops pointing students to the marketplace (the banner and the
 * landing page), or null if it does not now.
 */
export function swapPromoClosesAt(sem: string, now: number): number | null {
  const closesAt = swapWindow(sem)?.closesAt ?? 0
  return SWAP_BANNER_LIVE && now < closesAt ? closesAt : null
}

export function swapPhase(window: SwapWindow | null, now: number): SwapPhase {
  if (!window || now < window.opensAt) return "closed"
  if (now < window.addDropAt) return "early"
  if (now < window.closesAt) return "add_drop"
  return "ended"
}

/** Students can sign in, post, change and be matched. */
export const isSwapOpen = (phase: SwapPhase) =>
  phase === "early" || phase === "add_drop"

type Deadlines = Pick<SwapWindow, "addDropAt" | "earlyUntil" | "closesAt">

/** When a match made now has to be accepted by. Never after add/drop. */
export function acceptBy(window: Deadlines, now: number) {
  const { acceptHours, earlyAcceptHours } = SWAP_TIMING
  const hours = now < window.addDropAt ? earlyAcceptHours : acceptHours
  return Math.min(now + hours * HOUR_MS, window.closesAt)
}

/**
 * When to ask two students who both accepted now, or are still arranging,
 * whether they swapped. Before add/drop, late enough that the time to answer
 * runs out with `earlyUntil`.
 */
export function askAt(window: Deadlines | null, now: number) {
  const at = now + SWAP_TIMING.askAfterHours * HOUR_MS
  return window && now < window.addDropAt
    ? Math.max(at, window.earlyUntil - SWAP_TIMING.answerHours * HOUR_MS)
    : at
}
