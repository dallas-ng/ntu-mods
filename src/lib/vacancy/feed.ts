import type { VacancyCounts } from "./parse"
import type { VacancyMode } from "./schedule"

export interface CourseVacancies {
  /** When NTU was asked, epoch milliseconds. */
  at: number
  indexes: Record<string, VacancyCounts>
  /**
   * How long each index took to fill, in milliseconds. Only when one course is
   * asked for: /api/vacancies/CODE.
   */
  timeToFull?: Record<string, number>
}

/** What /api/vacancies returns, and /api/vacancies/CODE for one course. */
export interface VacancyFeed {
  /** "2026_2", or null before the first sweep. */
  semester: string | null
  /** The cadence right now, for the "Updated" info text. */
  mode: VacancyMode
  intervalMinutes: number
  courses: Record<string, CourseVacancies>
}
