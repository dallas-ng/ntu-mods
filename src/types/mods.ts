import type { ModuleLevel } from "@/lib/module-code"

export type SearchModuleFaculty = ModuleFaculty | "all"

export type SearchModuleLevel = ModuleLevel | "all"

export type SearchModuleType = ModuleType | "all"

export type ModsGroupBy = "none" | "level" | "au" | "faculty" | "type"

export type Semester = "s1" | "s2" | "all"

export interface AllModule {
  code: string
  title: string
  au: number
  /**
   * Precomputed at load from the offering's own programmes, replacing the raw
   * `searchKeys` array that used to ship to the browser and be re-parsed on
   * every card render and every filter pass.
   */
  faculty: ModuleFaculty | ""
  categories: ModuleType[]
  notAvailableToProgramme?: string
  /** Raw `notOfferedAsBde` was "true": NTU does not count this module as a BDE. */
  notOfferedAsBde?: true
  /**
   * Latest offering's semester has a released exam timetable for its courses,
   * with no entry for it.
   */
  noExam?: true
  /**
   * Latest offering's semester has a released exam timetable with an entry for
   * it. The exact complement of `noExam`; neither is set when no timetable is
   * released yet, because then we do not know.
   */
  hasExam?: true
  /** The raw record has no `prerequisite` field at all. */
  noPrerequisites?: true
  /** Raw `gradeType`, e.g. "Pass/Fail". */
  gradeType?: string
  /**
   * The current semester offers fewer than two indexes, so nobody can swap into
   * it.
   */
  oneIndex?: true
  /**
   * The semester this row is from: the current one when the module runs now,
   * else its newest. That is almost always a past one, and an upcoming one for
   * a special term published early (semesterStatus tells which).
   */
  latestYear: string
  latestSemester: string
  /** The row is from the site's current semester. */
  isCurrentSemester: boolean
}
