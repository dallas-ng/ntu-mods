/**
 * Semester names, order and the site's current semester, for the site, the
 * build and the database scripts. The term list is
 * src/config/semester-terms.json, which the scraper reads too
 * (scraper/semesters.py).
 *
 * Plain `node` runs this file as is, so it uses relative imports and only types
 * that can be stripped.
 */
import TERMS from "../config/semester-terms.json" with { type: "json" }
import CURRENT from "../data/api/current-semester.json" with { type: "json" }

const BY_CODE = new Map(TERMS.map((term) => [term.code, term]))

function term(code: string) {
  const found = BY_CODE.get(code)
  if (!found) throw new Error(`Unknown semester type: ${code}`)
  return found
}

/**
 * Chronological ordering key. Special terms run after Semester 2 of the same
 * academic year. Never derive ordering from the portal's list position, which
 * is not self-consistent (AY2025 lists 2,1,S while AY2024 lists 1,2,S).
 */
export const semesterSortKey = (year: string, semester: string): number =>
  Number(year) * 10 + term(semester).order

/** Every term code: "1", "2", "S", "T". */
export const TERM_CODES = TERMS.map((term) => term.code)

/** The same codes for a pattern: "1|2|S|T". */
export const TERM_PATTERN = TERM_CODES.join("|")

/** "2026", "2" -> "2026_2", as in file names, the database and the API. */
export const semKey = (year: string, semester: string): string =>
  `${year}_${semester}`

/** "2026", "2" -> "2026;2", as NTU writes it. */
export const semCode = (year: string, semester: string): string =>
  `${year};${semester}`

/** "2026;2" -> "2026_2". */
export const codeToSem = (code: string): string => code.replace(";", "_")

/** "2026_2" -> "2026;2". */
export const semToCode = (sem: string): string => sem.replace("_", ";")

const SEMESTER_CODE = new RegExp(`^(\\d{4})[;_](${TERM_PATTERN})$`)

/** Splits "2026;2" or "2026_2", or gives null when it is not a semester. */
export function parseSemesterCode(
  code: string
): { year: string; semester: string } | null {
  const match = SEMESTER_CODE.exec(code)
  return match && { year: match[1], semester: match[2] }
}

/** "1" -> "Semester 1"; "S"/"T" -> "Special Term". */
export const termNameLong = (semester: string): string =>
  BY_CODE.get(semester)?.name ?? `Semester ${semester}`

export interface SemesterKey {
  /** "2026_2", as in file names and the database. */
  sem: string
  /** "2026;2", as NTU writes it. */
  code: string
  year: string
  semester: string
  sortKey: number
}

/** Splits "2026_2". */
export function parseSem(sem: string): SemesterKey {
  const [year, semester] = sem.split("_")
  const sortKey = semesterSortKey(year, semester)
  return { sem, code: semToCode(sem), year, semester, sortKey }
}

/** Name for a semester that NTU's own list does not name yet. */
export const portalSemesterName = (year: string, semester: string): string =>
  `Acad Yr ${year} ${term(semester).portalName}`

/**
 * The semester the site opens on, as "2026;2". A committed file rather than
 * "the newest one": a special term is published while Semester 2 is still
 * running. The scraper updates it, so a switch arrives as a data pull request.
 *
 * Everything below is worked out from it, and docs/semesters.md says what each
 * page does with it. Never take the newest semester as the current one.
 */
export const CURRENT_SEMESTER_CODE = CURRENT.code

/** The same semester as "2026_2". */
export const CURRENT_SEM = codeToSem(CURRENT_SEMESTER_CODE)

/** The same semester, split up. */
export const CURRENT_SEMESTER = parseSem(CURRENT_SEM)

/**
 * Where a semester stands next to the current one. "upcoming" is a special term
 * that NTU has published while Semester 2 is still running.
 */
export type SemesterStatus = "past" | "current" | "upcoming"

export function semesterStatus(year: string, semester: string): SemesterStatus {
  const distance = semesterSortKey(year, semester) - CURRENT_SEMESTER.sortKey
  if (distance === 0) return "current"
  return distance < 0 ? "past" : "upcoming"
}

export const isCurrentSemester = (year: string, semester: string): boolean =>
  semesterStatus(year, semester) === "current"

/** Sorts the current semester first, then newest first. */
export const currentFirst = (
  a: { sem: string; sortKey: number },
  b: { sem: string; sortKey: number }
): number =>
  Number(b.sem === CURRENT_SEM) - Number(a.sem === CURRENT_SEM) ||
  b.sortKey - a.sortKey
