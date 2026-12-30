import SEMESTERS from "@/data/api/semesters.json"

import { formatAcademicYear, formatSemesterLong } from "@/lib/semesters"
import { codeToSem, parseSem } from "@/lib/semester-terms"

/** Renders `backtick` spans in a plain string as inline HTML code. */
export const backtickToCode = (text: string) =>
  text.replace(/`([^`]+)`/g, "<code>$1</code>")

// After the current one, semesters.json is newest first, so the earliest term is the last entry.
const earliest = parseSem(codeToSem(SEMESTERS[SEMESTERS.length - 1].code))

export const EARLIEST_SEMESTER = formatSemesterLong(
  earliest.year,
  earliest.semester
)

export const EARLIEST_YEAR = formatAcademicYear(earliest.year)
