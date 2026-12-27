/**
 * The optional fields of a course record, in the order pages show them, each
 * with its label if it is a row of "Additional information". The build and
 * every page work from this list, so a new field needs an entry here and a line
 * in CourseRecord.
 */
import type { CourseRecord } from "@/lib/server/db/types"

type CourseField = Exclude<
  keyof CourseRecord,
  "code" | "title" | "au" | "searchKeys" | "prerequisite"
>

const FIELDS: Record<CourseField, string | null> = {
  description: null,
  gradeType: null,
  notAvailableToProgramme: "Not Available To Programme",
  notAvailableToAllProgrammeWith: "Not Available To All Programme With",
  notAvailableAsBdeueToProgramme: "Not Available As BDE/UE To Programme",
  notAvailableAsCoreToProgramme: "Not Available As Core To Programme",
  notAvailableAsPeToProgramme: "Not Available As PE To Programme",
  mutuallyExclusiveWith: "Mutually Exclusive With",
  // NTU sets these two to "true" or leaves them out.
  notOfferedAsBde: "Not Offered As BDE",
  notOfferedAsUe: "Not Offered As Unrestricted Elective",
  extras: null
}

const fields = Object.keys(FIELDS) as CourseField[]

/**
 * The optional fields of a record in src/data/api/metadata, without the absent
 * ones.
 */
export const courseFields = (course: CourseRecord) =>
  Object.fromEntries(
    fields.flatMap((field) => {
      const value = course[field] ?? null
      return value === null ? [] : [[field, value]]
    })
  ) as Pick<CourseRecord, CourseField>

/**
 * The rows of "Additional information", with no `value` where NTU gives none.
 * Any extra rows NTU added to the course come last.
 */
export function additionalInfo(
  course: Partial<CourseRecord>
): { label: string; value?: string }[] {
  const rows = fields.flatMap((field) => {
    const label = FIELDS[field]
    if (label === null) return []
    const value = course[field]
    const text = Array.isArray(value)
      ? value.join(", ")
      : value === "true"
        ? "Yes"
        : (value as string | undefined)
    return [{ label, value: text || undefined }]
  })
  const extras = Object.entries(course.extras ?? {})
  return [...rows, ...extras.map(([label, value]) => ({ label, value }))]
}
