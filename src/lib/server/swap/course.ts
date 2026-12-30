import { moduleOffering } from "@/lib/course-file"
import { CURRENT_SEMESTER } from "@/lib/semester-terms"
import { readCourse } from "@/lib/server/edge/built-file"

/** The module this semester, or null unless it has all of these indexes. */
export async function readOffered(code: string, indexes: string[]) {
  const file = await readCourse(code)
  const { year, semester } = CURRENT_SEMESTER
  const offering = file && moduleOffering(file, year, semester)
  return offering &&
    indexes.every((index) => Object.hasOwn(offering.indexes, index))
    ? offering
    : null
}
