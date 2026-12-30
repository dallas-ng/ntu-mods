import type { SeasonIndexes } from "@/hooks/use-season-indexes"
import { timeslotsOverlap } from "@/lib/generate-timetable-combinations"
import { parseTeachingWeeks, weeksOverlap } from "@/lib/teaching-weeks"

/**
 * Other modules in the plan whose classes overlap these in time on a shared
 * teaching week. Online slots (day 0) and the module itself are left out.
 */
export function clashesWith(
  classes: Index[],
  plan: Record<string, string>,
  seasonIndexes: SeasonIndexes,
  code: string
): string[] {
  if (!classes.length) return []
  const clashes: string[] = []
  for (const [other, index] of Object.entries(plan)) {
    if (other === code) continue
    const otherClasses = seasonIndexes[other]?.[index] ?? []
    const hit = classes.some(
      (a) =>
        a.day !== 0 &&
        otherClasses.some(
          (b) =>
            b.day !== 0 &&
            timeslotsOverlap(a, b) &&
            weeksOverlap(
              parseTeachingWeeks(a.remarks ?? ""),
              parseTeachingWeeks(b.remarks ?? "")
            )
        )
    )
    if (hit) clashes.push(other)
  }
  return clashes
}
