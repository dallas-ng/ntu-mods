/**
 * The optional fields of a course record, in the order pages show them: each
 * one's column in D1 and, for a row of "Additional information", its label. The
 * loader, both readers and every page work from this list, so a new field needs
 * an entry here, a line in CourseRecord and a D1 migration.
 *
 * Plain `node` runs this file as is, so it uses relative imports and only types
 * that can be stripped.
 */
import type { CourseRecord } from "./server/db/types.ts"

type CourseField = Exclude<
  keyof CourseRecord,
  "code" | "title" | "au" | "searchKeys" | "prerequisite"
>

const FIELDS = {
  description: { column: "description" },
  gradeType: { column: "grade_type" },
  notAvailableToProgramme: {
    column: "not_available_to_programme",
    label: "Not Available To Programme"
  },
  notAvailableToAllProgrammeWith: {
    column: "not_available_to_all_programme_with",
    label: "Not Available To All Programme With"
  },
  notAvailableAsBdeueToProgramme: {
    column: "not_available_as_bdeue_to_programme",
    label: "Not Available As BDE/UE To Programme"
  },
  notAvailableAsCoreToProgramme: {
    column: "not_available_as_core_to_programme",
    label: "Not Available As Core To Programme"
  },
  notAvailableAsPeToProgramme: {
    column: "not_available_as_pe_to_programme",
    label: "Not Available As PE To Programme"
  },
  mutuallyExclusiveWith: {
    column: "mutually_exclusive_with",
    label: "Mutually Exclusive With",
    json: true
  },
  // NTU sets these two to "true" or leaves them out.
  notOfferedAsBde: {
    column: "not_offered_as_bde",
    label: "Not Offered As BDE"
  },
  notOfferedAsUe: {
    column: "not_offered_as_ue",
    label: "Not Offered As Unrestricted Elective"
  },
  extras: { column: "extras", json: true }
} as const satisfies Record<
  CourseField,
  { column: string; label?: string; json?: true }
>

export type CourseColumn = (typeof FIELDS)[CourseField]["column"]
type CourseRow = Partial<Record<CourseColumn, string | null>>

const fields = Object.keys(FIELDS) as CourseField[]

export const COURSE_COLUMNS = fields.map((field) => FIELDS[field].column)

/** What the loader writes to COURSE_COLUMNS, in the same order. */
export const toCourseColumns = (course: Partial<CourseRecord>) =>
  fields.map((field) => {
    const value = course[field] ?? null
    return value === null || typeof value === "string"
      ? value
      : JSON.stringify(value)
  })

/** Leaves out what is absent, as NTU's own records do. */
const present = (read: (field: CourseField) => unknown) =>
  Object.fromEntries(
    fields.flatMap((field) => {
      const value = read(field) ?? null
      return value === null ? [] : [[field, value]]
    })
  ) as Pick<CourseRecord, CourseField>

/** The optional fields of a record in src/data/api/metadata. */
export const courseFields = (course: CourseRecord) =>
  present((field) => course[field])

/** The same fields from its row in D1. */
export const courseFieldsFromRow = (row: CourseRow) =>
  present((field) => {
    const { column, ...rest } = FIELDS[field]
    const value = row[column]
    return value && "json" in rest ? JSON.parse(value) : value
  })

/**
 * The rows of "Additional information", with no `value` where NTU gives none.
 * Any extra rows NTU added to the course come last.
 */
export function additionalInfo(
  course: Partial<CourseRecord>
): { label: string; value?: string }[] {
  const rows = fields.flatMap((field) => {
    const info = FIELDS[field]
    if (!("label" in info)) return []
    const value = course[field]
    const text = Array.isArray(value)
      ? value.join(", ")
      : value === "true"
        ? "Yes"
        : (value as string | undefined)
    return [{ label: info.label, value: text || undefined }]
  })
  const extras = Object.entries(course.extras ?? {})
  return [...rows, ...extras.map(([label, value]) => ({ label, value }))]
}
