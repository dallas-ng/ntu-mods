/**
 * Build-time data-access layer. One exported function per read: pages and
 * components call these, never read src/data/api directly. Everything here
 * reads through json-source.ts, an in-memory cache over src/data/api. A request
 * reads the site's own built files instead (edge/built-file.ts).
 */

import type { CourseFile } from "@/types/data"

import * as json from "./json-source"
import type { DbExam, DbModule } from "./types"

/**
 * The semester whose exams to show first: the current one, or the newest with
 * an exam timetable until NTU releases it.
 */
export async function getLatestExamSemester(): Promise<{
  year: string
  semester: string
} | null> {
  const [latest] = json.semestersWithExams()
  return latest ? { year: latest.year, semester: latest.semester } : null
}

/** The first semester with exams. Every file before it is empty. */
export async function getEarliestExamSemester(): Promise<{
  year: string
  semester: string
} | null> {
  const earliest = json.semestersWithExams().at(-1)
  return earliest ? { year: earliest.year, semester: earliest.semester } : null
}

/**
 * Every semester with exams in the newest academic year that has any, oldest
 * first. The exam page shows these together, so semester 1 exams still running
 * stay listed once the semester 2 timetable is out.
 */
export async function getCurrentYearExamSemesters(): Promise<
  { year: string; semester: string }[]
> {
  const all = json.semestersWithExams()
  if (!all.length) return []
  return all
    .filter((s) => s.year === all[0].year)
    .sort((a, b) => a.sortKey - b.sortKey)
    .map(({ year, semester }) => ({ year, semester }))
}

/**
 * Every module code that was ever offered: the /mods/[module] getStaticPaths
 * set, and the sitemap's.
 */
export async function getAllModuleCodes(): Promise<string[]> {
  return json.latestOfferings().map((o) => o.code)
}

/**
 * Each module's code and title as of its latest offering. Pass `minYear` (e.g.
 * `moduleYearCutoff()`) to leave out modules last offered before it.
 */
export function getModuleTitles(
  minYear?: number
): Array<{ code: string; title: string }> {
  return json
    .latestOfferings()
    .filter((o) => minYear === undefined || Number(o.year) >= minYear)
    .map((o) => ({ code: o.code, title: o.raw.title }))
}

/** All semesters that offered the module, most recent first. */
export async function getModuleSemesters(
  code: string
): Promise<Array<{ year: string; semester: string }>> {
  return json
    .getModuleSemesters(code)
    .map((s) => ({ year: s.year, semester: s.semester }))
}

/**
 * Every module offered in one semester, keyed by code, for the pages that
 * genuinely enumerate a semester.
 */
export async function getAllModuleMetadata(
  year: string,
  semester: string
): Promise<Record<string, DbModule>> {
  return json.getAllModuleMetadata(year, semester)
}

/**
 * Module and class-index totals for one semester, for page copy that quotes
 * them.
 */
export async function getSemesterCounts(
  year: string,
  semester: string
): Promise<{ modules: number; indexes: number }> {
  const codes = Object.keys(json.getAllModuleMetadata(year, semester))
  const indexes = codes.reduce(
    (sum, code) =>
      sum + Object.keys(json.getModuleIndexesData(code, year, semester)).length,
    0
  )
  return { modules: codes.length, indexes }
}

/**
 * Class schedule indexes for a module in one semester. Returns an empty object
 * when the module was not offered that semester.
 */
export async function getModuleIndexesData(
  code: string,
  year: string,
  semester: string
): Promise<Record<string, Index[]>> {
  return json.getModuleIndexesData(code, year, semester)
}

export async function getSemesterExamsData(
  year: string,
  semester: string
): Promise<Record<string, DbExam>> {
  return json.getSemesterExamsData(year, semester)
}

/** Everything on one course: what its page, card and API answer are made from. */
export async function getCourse(code: string): Promise<CourseFile | null> {
  return json.getCourse(code)
}
