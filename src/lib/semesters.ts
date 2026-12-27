import {
  CURRENT_SEMESTER,
  type SemesterStatus,
  parseSemesterCode,
  termNameLong
} from "@/lib/semester-terms"

export { parseSemesterCode, termNameLong }

/** The two halves of the current semester, the one the site opens on. */
export const { year: currentYear, semester: currentSemester } = CURRENT_SEMESTER

/** What to call a module's offering, by where its semester stands. */
export const OFFERING_LABEL: Record<SemesterStatus, string> = {
  past: "Last offered",
  current: "Current offering",
  upcoming: "Next offered"
}

/** Special terms are coded `S` or `T` in NTU data. */
export const isSpecialTermCode = (semester: string): boolean =>
  semester === "S" || semester === "T"

/** "1" -> "S1"; "S"/"T" -> "Special Term". */
export const termNameShort = (semester: string): string =>
  isSpecialTermCode(semester) ? "Special Term" : `S${semester}`

/**
 * Academic year label: "AY2026" by default or with "short", "AY2026/2027" with
 * "full", and "AY26/27" with "compact".
 */
export const formatAcademicYear = (
  year: string,
  style: "full" | "short" | "compact" | "cohort" = "short"
): string => {
  if (style === "short") return `AY${year}`
  const next = String(Number(year) + 1)
  if (style === "full") return `AY${year}/${next}`
  if (style === "cohort") return `AY${year}-${next.slice(2)}`
  return `AY${year.slice(2)}/${next.slice(2)}`
}

/** "2026" -> "AY2026/27". */
export const formatAcademicYearSlash = (year: string): string =>
  `AY${year}/${String(Number(year) + 1).slice(2)}`

/** "2026", "2" -> "AY2026/27 Semester 2"; "S"/"T" -> "AY2026/27 Special Term". */
export const formatSemesterSlash = (year: string, semester: string): string =>
  `${formatAcademicYearSlash(year)} ${termNameLong(semester)}`

/** "2026", "2" -> "AY2026 Semester 2"; "S"/"T" -> "AY2026 Special Term". */
export const formatSemesterLong = (year: string, semester: string): string =>
  `${formatAcademicYear(year)} ${termNameLong(semester)}`

/** "2026", "2" -> "AY2026 S2"; "S"/"T" -> "AY2026 Special Term". */
export const formatSemesterShort = (year: string, semester: string): string =>
  `${formatAcademicYear(year)} ${termNameShort(semester)}`

/** "2026", "2" -> "AY26/27 S2"; "S"/"T" -> "AY26/27 Special Term". */
export const formatSemesterCompact = (year: string, semester: string): string =>
  `${formatAcademicYear(year, "compact")} ${termNameShort(semester)}`

/** Semesters of one academic year: "AY2026 Semester 1 and Semester 2". */
export const formatSemesterList = (
  semesters: { year: string; semester: string }[],
  termName: (semester: string) => string = termNameLong
): string =>
  `${formatAcademicYear(semesters[0].year)} ${semesters.map((s) => termName(s.semester)).join(" and ")}`

/** Add/drop runs to the end of Teaching Week 2; NTU publishes no dates. */
export const ADD_DROP_WEEKS = 2

export const CURRENT_SEMESTER_LABEL = formatSemesterLong(
  currentYear,
  currentSemester
)

export const CURRENT_SEMESTER_LABEL_SHORT = formatSemesterShort(
  currentYear,
  currentSemester
)

/**
 * Two-digit academic year, e.g. "AY26/27 S2", for tight spots like filter
 * chips.
 */
export const CURRENT_SEMESTER_LABEL_COMPACT = formatSemesterCompact(
  currentYear,
  currentSemester
)
