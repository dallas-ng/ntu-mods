import type { SeasonIndexes } from "@/types/data"
import { timeslotsOverlap } from "@/lib/generate-timetable-combinations"
import { parseTeachingWeeks, weeksOverlap } from "@/lib/teaching-weeks"

/** Keys in `others` with a class at the same time in a shared teaching week. */
export function findClashes(
  slots: Index[],
  others: Record<string, Index[]>
): string[] {
  return Object.entries(others)
    .filter(([, otherSlots]) =>
      slots.some((a) =>
        otherSlots.some(
          (b) =>
            a.day > 0 &&
            timeslotsOverlap(a, b) &&
            weeksOverlap(
              parseTeachingWeeks(a.remarks),
              parseTeachingWeeks(b.remarks)
            )
        )
      )
    )
    .map(([key]) => key)
}

/** The plan's other modules that an index of this one would clash with. */
export const clashesWith = (
  classes: Index[],
  plan: Record<string, string>,
  seasonIndexes: SeasonIndexes,
  code: string
) =>
  findClashes(
    classes,
    Object.fromEntries(
      Object.entries(plan)
        .filter(([other]) => other !== code)
        .map(([other, index]) => [other, seasonIndexes[other]?.[index] ?? []])
    )
  )
