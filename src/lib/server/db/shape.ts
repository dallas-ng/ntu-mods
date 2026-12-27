/**
 * Row -> app shape mappers, shared by the build-time `node:sqlite` reader and
 * the request-time D1 reader.
 *
 * The app's existing types (DbModule, Index, DbExam) are the contract these
 * must satisfy exactly — every consumer downstream of them is unchanged by the
 * migration, and scripts/db/verify-parity.mjs asserts the reconstruction is
 * byte-identical to the JSON it replaces.
 */

import { courseFieldsFromRow, type CourseColumn } from "@/lib/course-fields"
import type { DbExam, DbModule } from "@/lib/server/db/types"

export interface DbOfferingRow extends Partial<
  Record<CourseColumn, string | null>
> {
  code: string
  sem: string
  title: string
  au: string
  faculty: string | null
  categories: string | null
  search_keys?: string | null
}

export interface DbSlotRow {
  index_key: string
  slot_no: number
  type: string | null
  grp: string | null
  day: number | null
  time: string | null
  venue: string | null
  remarks: string | null
  duration: number | null
}

export interface DbPrerequisiteRow {
  group_no: number
  item_no: number
  raw_text: string
}

export interface DbExamRow {
  code: string
  date: string | null
  day: number | null
  start_time: string | null
  end_time: string | null
  name: string | null
  duration: number | null
}

export interface DbSemesterRow {
  sem: string
  code: string
  year: string
  semester: string
  name: string
}

const parseJson = <T>(value: string | null | undefined): T | undefined =>
  value == null ? undefined : (JSON.parse(value) as T)

export function toDbModule(
  row: DbOfferingRow,
  prerequisites: DbPrerequisiteRow[]
): DbModule {
  const module: DbModule = {
    searchKeys: parseJson<string[]>(row.search_keys) ?? [],
    code: row.code,
    title: row.title,
    au: row.au,
    // Precomputed at load. Callers use these rather than re-deriving them from
    // searchKeys — see src/lib/course-rules.ts.
    faculty: (row.faculty ?? "") as DbModule["faculty"],
    categories: parseJson<ModuleType[]>(row.categories) ?? [],
    ...courseFieldsFromRow(row)
  }

  if (prerequisites.length > 0) {
    const groups: string[][] = []
    for (const p of prerequisites) {
      while (groups.length <= p.group_no) groups.push([])
      groups[p.group_no].push(p.raw_text)
    }
    module.prerequisite = groups
  }

  return module
}

/**
 * Rebuilds `{ [indexKey]: Index[] }`.
 *
 * `indexKeys` must come from class_indexes, not from the slot rows: 24
 * offerings across the corpus have an index with no slots, and dropping them
 * would silently change the shape the app sees.
 */
export function toIndexes(
  slots: DbSlotRow[],
  indexKeys: string[]
): Record<string, Index[]> {
  const result: Record<string, Index[]> = {}
  for (const key of indexKeys) result[key] = []
  for (const s of slots) {
    ;(result[s.index_key] ??= []).push({
      key: s.index_key,
      type: s.type,
      group: s.grp,
      day: s.day,
      time: s.time,
      venue: s.venue,
      remarks: s.remarks,
      duration: s.duration
    } as unknown as Index)
  }
  return result
}

export function toDbExam(row: DbExamRow): DbExam {
  return {
    date: row.date,
    day: row.day,
    start_time: row.start_time,
    end_time: row.end_time,
    key: row.code,
    name: row.name,
    duration: row.duration
  } as unknown as DbExam
}
