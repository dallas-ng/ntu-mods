import { useBoundState } from "@/state/bound.state"
import { CURRENT_SEMESTER_CODE } from "@/state/timetable.state"

const NO_PLAN: Record<string, string> = {}

/**
 * The open timetable plan (module code -> index held). Empty for a plan built
 * for another semester, which holds none of this one's indexes.
 */
export const useCurrentPlan = (): Record<string, string> =>
  useBoundState((s) => {
    const semester = s.planSemesters?.[s.timetableIndex]
    return !semester || semester === CURRENT_SEMESTER_CODE
      ? (s.timetables[s.timetableIndex] ?? NO_PLAN)
      : NO_PLAN
  })
