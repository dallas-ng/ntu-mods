export const TOTAL_TEACHING_WEEKS = 13

export const ALL_TEACHING_WEEKS = Array.from(
  { length: TOTAL_TEACHING_WEEKS },
  (_, i) => i + 1
)

const ODD_WEEKS = ALL_TEACHING_WEEKS.filter((week) => week % 2 === 1).join()
const EVEN_WEEKS = ALL_TEACHING_WEEKS.filter((week) => week % 2 === 0).join()

/**
 * The week list in NTU's remarks, and any note after it: "Teaching Wk1,3-13" or
 * "Teaching Wk3 Online Course".
 */
const WEEK_LIST = /^Teaching Wk([\d,-]+)(?:\s+(.*))?$/

const expandWeeks = (list: string): number[] => {
  const weeks = new Set<number>()
  for (const token of list.split(",").filter(Boolean)) {
    const [start, end]: number[] = token.split("-").map(Number)
    for (let week = start; week <= (end ?? start); week++) weeks.add(week)
  }
  return [...weeks].sort((a, b) => a - b)
}

/**
 * Parse a remarks string (e.g. "Teaching Wk1,3-13") into the sorted list of
 * teaching week numbers (1-13) an index slot actually runs on.
 */
export const parseTeachingWeeks = (remarks: string): number[] => {
  const trimmed = remarks.trim()
  // Some carry a note, such as "... Recess week only".
  if (trimmed.startsWith("Not conducted during Teaching Weeks")) return []
  const list = WEEK_LIST.exec(trimmed)?.[1]
  return list ? expandWeeks(list) : [...ALL_TEACHING_WEEKS]
}

/**
 * Remarks as a class block shows them: "Odd Weeks" or "Even Weeks" when the
 * class runs in every odd or even week, else the list itself ("Wk2,4,6,9,12").
 * A class that skips one of them keeps its list, because the short name would
 * send someone to a week with no class.
 */
export const formatRemarks = (remarks: string): string =>
  remarks
    // Merged slots carry several remarks: "Teaching Wk1-9, Teaching Wk10".
    .split(", ")
    .map((remark) => {
      const [, list, note] = WEEK_LIST.exec(remark.trim()) ?? []
      if (!list) return remark
      const weeks = expandWeeks(list).join()
      const label =
        weeks === ODD_WEEKS
          ? "Odd Weeks"
          : weeks === EVEN_WEEKS
            ? "Even Weeks"
            : `Wk${list}`
      return note ? `${label} ${note}` : label
    })
    .join(", ")

/** [1, 2, 3, 5] to "Wk1-3, 5". */
export const formatWeeks = (weeks: number[]) => {
  if (weeks.length === 0) return "Outside teaching weeks"
  if (weeks.length === TOTAL_TEACHING_WEEKS) return "Every week"
  const ranges: [number, number][] = []
  for (const week of weeks) {
    const last = ranges.at(-1)
    if (last && week === last[1] + 1) last[1] = week
    else ranges.push([week, week])
  }
  return `Wk${ranges.map(([a, b]) => (a === b ? a : `${a}-${b}`)).join(", ")}`
}

/** True when two week lists share at least one teaching week. */
export const weeksOverlap = (a: number[], b: number[]): boolean => {
  if (!a.length || !b.length) return false
  const set = new Set(a)
  return b.some((w) => set.has(w))
}
