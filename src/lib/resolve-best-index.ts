import { timeslotsOverlap } from "./generate-timetable-combinations"
import { parseTeachingWeeks, weeksOverlap } from "./teaching-weeks"

export function resolveBestIndex(
  moduleIndexes: Record<string, Index[]>,
  timetable: Timetable,
  seasonIndexes: Record<string, Record<string, Index[]>>,
  /** Slots already occupied outside the timetable, e.g. custom blocks. */
  extraOccupiedSlots: Index[] = []
): string {
  const existingSlots: Index[] = [...extraOccupiedSlots]
  for (const code of Object.keys(timetable)) {
    const selectedKey = timetable[code]
    const slots = selectedKey ? seasonIndexes[code]?.[selectedKey] : undefined
    if (slots) existingSlots.push(...slots)
  }

  const clashes = (slot: Index) =>
    slot.day > 0 &&
    existingSlots.some(
      (ext) =>
        timeslotsOverlap(slot, ext) &&
        weeksOverlap(
          parseTeachingWeeks(slot.remarks ?? ""),
          parseTeachingWeeks(ext.remarks ?? "")
        )
    )

  // Group slots by index key, preserving the order indexes first appear.
  const indexesByKey = new Map<string, Index[]>()
  for (const slots of Object.values(moduleIndexes)) {
    for (const slot of slots) {
      const group = indexesByKey.get(slot.key)
      if (group) group.push(slot)
      else indexesByKey.set(slot.key, [slot])
    }
  }

  const keys = [...indexesByKey.keys()]
  if (keys.length === 0) {
    return Object.keys(moduleIndexes)[0] ?? ""
  }

  for (const [key, slots] of indexesByKey) {
    if (!slots.some(clashes)) return key
  }

  return keys[0]
}
