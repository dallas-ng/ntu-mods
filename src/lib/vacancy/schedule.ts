import {
  getSemesterCalendar,
  type SemesterCalendar
} from "@/lib/academic-calendar"
import { addIsoDays } from "@/lib/academic-calendar-events"
import { ADD_DROP_WEEKS } from "@/lib/semesters"
import { semToCode } from "@/lib/semester-terms"

/**
 * How often the sweep reads NTU's vacancy page, by where we are in the
 * semester. NTU publishes no registration dates, so the window is derived from
 * the teaching weeks: registration from six weeks before week 1, add/drop until
 * the end of week 2. Shared by the sweep and the "Updated" info text.
 */
export type VacancyMode = "registration" | "term" | "off"

export const VACANCY_INTERVAL_MINUTES: Record<VacancyMode, number> = {
  registration: 10,
  term: 60,
  off: 0
}

const REGISTRATION_OPENS_DAYS = 42

/** "2027-01-11" -> midnight that day in Singapore. */
const sgt = (date: string) => Date.parse(`${date}T00:00:00+08:00`)

export function vacancyModeFor(
  now: number,
  calendar: SemesterCalendar | undefined
): VacancyMode {
  const week1 = calendar?.teachingWeeks["1"]
  // No published calendar (special terms, an unpublished year): read hourly
  // rather than guess a registration window.
  if (!week1) return "term"
  const registrationOpens = sgt(addIsoDays(week1, -REGISTRATION_OPENS_DAYS))
  const addDropEnds = sgt(addIsoDays(week1, ADD_DROP_WEEKS * 7))
  const examsStart = calendar.revisionAndExams?.start
  const termEnd = examsStart ? sgt(examsStart) : sgt(addIsoDays(week1, 15 * 7))
  if (now < registrationOpens) return "off"
  if (now < addDropEnds) return "registration"
  if (now < termEnd) return "term"
  return "off"
}

/**
 * NTU's vacancy page only answers from 9am to 10pm Singapore time. Outside that
 * it replies with a notice saying so, which is not a fault.
 */
export const NTU_VACANCY_HOURS = { open: 9, close: 22 }

export function ntuVacancyPageOpen(now: number): boolean {
  const hour = new Date(now + 8 * 3_600_000).getUTCHours()
  return hour >= NTU_VACANCY_HOURS.open && hour < NTU_VACANCY_HOURS.close
}

const SGT_OFFSET_MS = 8 * 3_600_000
const DAY_MS = 24 * 3_600_000

/** Milliseconds until NTU's vacancy page next opens at 9:00 am SGT (0 if open). */
export function msUntilVacancyOpen(now: number): number {
  if (ntuVacancyPageOpen(now)) return 0
  const sgtMs = now + SGT_OFFSET_MS
  const startOfDay = sgtMs - (sgtMs % DAY_MS)
  const openToday = startOfDay + NTU_VACANCY_HOURS.open * 3_600_000
  const nextOpen = sgtMs < openToday ? openToday : openToday + DAY_MS
  return Math.max(0, nextOpen - sgtMs)
}

/** Epoch ms of the most recent 10:00 pm SGT closing time at or before `now`. */
export function lastVacancyClose(now: number): number {
  const sgtMs = now + SGT_OFFSET_MS
  const startOfDay = sgtMs - (sgtMs % DAY_MS)
  const closeToday = startOfDay + NTU_VACANCY_HOURS.close * 3_600_000
  const lastCloseSgt = sgtMs >= closeToday ? closeToday : closeToday - DAY_MS
  return lastCloseSgt - SGT_OFFSET_MS
}

/** "2026_2" -> the cadence for that semester right now. */
export const vacancyMode = (now: number, sem: string): VacancyMode =>
  vacancyModeFor(now, getSemesterCalendar(semToCode(sem)))

/** FNV-1a: a stable, well-spread number for a course code. */
export function hashCode(code: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < code.length; i++) {
    h ^= code.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/**
 * The cron runs every minute and reads one slice of the courses, so a full pass
 * takes `interval` minutes and NTU sees a steady trickle instead of a burst.
 * Each course always lands in the same minute of the cycle.
 */
export const inSlice = (code: string, now: number, interval: number) =>
  hashCode(code) % interval === Math.floor(now / 60_000) % interval
