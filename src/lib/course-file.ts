import { snapshotFingerprint } from "@/lib/sitemap-policy"
import type { DbExam, DbModule } from "@/lib/server/db/types"
import type { CourseFile, CourseLatestFile, CourseOffering } from "@/types/data"

/**
 * What a page, a card or an API answer needs from one course's file. The build
 * makes the file in memory (json-source.ts) and a request reads it from the
 * site's own files (edge/built-file.ts), and both shape it here, so a page is
 * the same whichever of the two rendered it.
 */

interface Semester {
  year: string
  semester: string
}

/** One semester's offering, as /mods/CODE/YEAR/SEMESTER shows it. */
export interface ModuleOffering extends Semester {
  moduleData: DbModule
  indexes: Record<string, Index[]>
  exam: DbExam | null
  /** The offering /mods/CODE shows, which can be this one. */
  latest: Semester
  /**
   * The offering is this module's latest, or reads the same as it (title,
   * description, AUs, grade type). Google folds those into /mods/CODE anyway
   * ("Google chose different canonical"), so its page declares that canonical.
   */
  canonicalToLatest: boolean
}

/** The latest offering with everything else /mods/CODE shows. */
export interface LatestOffering extends ModuleOffering {
  otherSemesters: Semester[]
  requires: string[]
  requiredBy: string[]
  /** The title of each code above that has a page. The rest stay plain text. */
  titles: Record<string, string>
  related: { code: string; title: string }[]
}

function shape(
  latest: CourseOffering,
  offering: CourseOffering
): ModuleOffering {
  const { year, semester, course, faculty, categories, indexes } = offering
  return {
    moduleData: { ...course, faculty, categories },
    year,
    semester,
    indexes,
    exam: offering.exam ?? null,
    latest: { year: latest.year, semester: latest.semester },
    canonicalToLatest:
      offering === latest ||
      snapshotFingerprint(course) === snapshotFingerprint(latest.course)
  }
}

export function moduleOffering(
  file: CourseFile,
  year: string,
  semester: string
): ModuleOffering | null {
  const offering = file.offerings.find(
    (o) => o.year === year && o.semester === semester
  )
  return offering ? shape(file.offerings[0], offering) : null
}

export function latestOffering(file: CourseFile): LatestOffering {
  const { offerings, requires, requiredBy, titles, related } = file
  const [latest, ...others] = offerings
  return {
    ...shape(latest, latest),
    otherSemesters: others.map(({ year, semester }) => ({ year, semester })),
    requires,
    requiredBy,
    titles,
    related
  }
}

/** The slim `courses-latest/{code}.json` form of a course file. */
export function slimCourse(file: CourseFile): CourseLatestFile {
  const [latest, ...others] = file.offerings
  return {
    latest,
    otherSemesters: others.map(({ year, semester }) => ({ year, semester })),
    requires: file.requires,
    requiredBy: file.requiredBy,
    titles: file.titles,
    related: file.related
  }
}

export function latestOfferingFromSlim(file: CourseLatestFile): LatestOffering {
  const { latest, otherSemesters, requires, requiredBy, titles, related } = file
  return {
    ...shape(latest, latest),
    otherSemesters,
    requires,
    requiredBy,
    titles,
    related
  }
}

export function offeringFromLatest(
  file: CourseLatestFile,
  year: string,
  semester: string
): CourseOffering | undefined {
  return file.latest.year === year && file.latest.semester === semester
    ? file.latest
    : undefined
}
