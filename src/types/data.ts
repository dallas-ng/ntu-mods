/** The data files under /data/api. `pnpm data` writes them. */

import type { CourseRecord } from "@/lib/server/db/types"
import type { AllModule } from "@/types/mods"

/** `modules.json`: every course, from its latest offering. */
export interface ModulesFile {
  modules: AllModule[]
}

/** One semester of a course, in its file. */
export interface CourseOffering {
  year: string
  semester: string
  course: CourseRecord
  faculty: ModuleFaculty | ""
  categories: ModuleType[]
  indexes: Record<string, Index[]>
  exam?: Exam
}

/** `courses/{code}.json`: all we have on one course, for the Worker. */
export interface CourseFile {
  /** The offering /mods/CODE shows first, then the newest first. */
  offerings: CourseOffering[]
  /** Course codes its latest prerequisites name. */
  requires: string[]
  /** Courses whose latest prerequisites name it. */
  requiredBy: string[]
  /** The title of each code in the two lists above that has a page. */
  titles: Record<string, string>
  /** Courses with the same letters in their code. */
  related: { code: string; title: string }[]
}

/**
 * `courses-latest/{code}.json`: one course's latest offering and links, without
 * the older semesters' offerings, for current-semester reads.
 */
export interface CourseLatestFile {
  latest: CourseOffering
  otherSemesters: { year: string; semester: string }[]
  requires: string[]
  requiredBy: string[]
  titles: Record<string, string>
  related: { code: string; title: string }[]
}

/** `exams/{semester}.json`: every course's exam. */
export type SeasonExams = Record<string, Exam>

/** `indexes/{semester}.json`: every course's classes, by index number. */
export type SeasonIndexes = Record<string, Record<string, Index[]>>

/** Course code to its title and description. */
export type SearchDescriptions = Record<
  string,
  [title: string, description: string]
>

/** `search/{semester}.json`, for the current semester. */
export interface SearchFile {
  semester: string
  modules: SearchDescriptions
}

/** One entry of `random-samples.json`. */
export interface RandomSample {
  code: string
  title: string
  au: number
  indexKey: string
  index: Index
}

/** `status.json`: what the site covers today. */
export interface DataStatus {
  year: string
  semester: string
  modules: number
  indexes: number
  exams: { year: string; semester: string; count: number }[]
  /** When the course data last changed (YYYY-MM-DD), if the build knew. */
  updated?: string
  /** This semester's modules per type, keyed like MODULE_CATEGORY. */
  categories: Record<string, number>
}
