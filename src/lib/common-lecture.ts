import { getIndexType } from "@/lib/get-index-type"

/**
 * NTU lists a class once per venue (LT1A most weeks, ONLINE in week 10): one
 * row per class, with its venues together.
 */
export const mergeVenues = (classes: Index[]): Index[] => [
  ...classes
    .reduce((byClass, item) => {
      const key = `${item.day}|${item.time}|${item.type}|${item.group}`
      const seen = byClass.get(key)
      byClass.set(
        key,
        seen && !seen.venue.split(", ").includes(item.venue)
          ? { ...seen, venue: `${seen.venue}, ${item.venue}` }
          : (seen ?? item)
      )
      return byClass
    }, new Map<string, Index>())
    .values()
]

const isLecture = (item: Index) => getIndexType(item.type) === "LEC"

/** The lectures every index of a module shares, or none when they differ. */
export function commonLectures(indexes: Record<string, Index[]>): Index[] {
  const all = Object.values(indexes)
  const first = all.find((classes) => classes.some(isLecture)) ?? []
  const lectures = first.filter(isLecture)
  const shared = all
    .flat()
    .filter(isLecture)
    .every((item) =>
      lectures.some((x) => x.day === item.day && x.time === item.time)
    )
  return shared ? mergeVenues(lectures) : []
}

const sessionKey = (s: Index) => `${s.type} ${s.day} ${s.time}`

/**
 * The classes that tell an index apart: every session except those all indexes
 * share (usually the lectures). A module with one index keeps them all.
 */
export function ownSessions(indexes: Record<string, Index[]>) {
  const lists = Object.values(indexes)
  const shared = new Set(
    lists.length > 1
      ? lists[0]
          .map(sessionKey)
          .filter((k) => lists.every((l) => l.some((s) => sessionKey(s) === k)))
      : []
  )
  const out: Record<string, Index[]> = {}
  for (const [key, list] of Object.entries(indexes)) {
    // NTU lists a class once per set of weeks; show each slot once.
    const seen = new Set<string>()
    out[key] = list
      .filter((s) => !shared.has(sessionKey(s)))
      .filter((s) => {
        const k = sessionKey(s)
        if (seen.has(k)) return false
        seen.add(k)
        return true
      })
      .sort((a, b) => a.day - b.day || a.time.localeCompare(b.time))
  }
  return out
}
