/** The data files under /data/api. `pnpm data` writes them. */

import type { AllModule } from "@/types/mods"

/** `modules.json`: every course, from its latest offering. */
export interface ModulesFile {
  modules: AllModule[]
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
  au: string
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
