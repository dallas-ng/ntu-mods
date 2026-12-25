/** Shared return types for db/repo.ts and edge/get-module-snapshot.ts. */

/** A course as src/data/api/metadata holds it, one record a semester. */
export interface CourseRecord {
  code: string
  title: string
  au: string
  /**
   * Raw programme keys ("CSC;;1;F"). Server-side only — the client gets the
   * precomputed faculty/categories below instead, and never re-derives them.
   */
  searchKeys: string[]
  prerequisite?: string[][]
  description?: string
  gradeType?: string
  mutuallyExclusiveWith?: string[]
  notAvailableToProgramme?: string
  notAvailableToAllProgrammeWith?: string
  notAvailableAsBdeueToProgramme?: string
  notAvailableAsCoreToProgramme?: string
  notAvailableAsPeToProgramme?: string
  notOfferedAsBde?: string
  notOfferedAsUe?: string
  extras?: Record<string, string>
}

/** The course record with what the site works out from it. */
export interface DbModule extends CourseRecord {
  faculty?: ModuleFaculty | ""
  categories?: ModuleType[]
  isCurrentSemester?: boolean
  latestYear?: string
  latestSemester?: string
}

export type DbExam = Exam

export interface DbPrerequisiteNode {
  title: string
  requires: string[]
  requiredBy: string[]
}
