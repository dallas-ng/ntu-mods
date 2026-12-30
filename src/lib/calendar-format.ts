/**
 * Dates for the academic calendar, read from the ISO string itself so the
 * prerendered HTML and the browser agree whatever the visitor's timezone (see
 * formatDate in format.ts).
 */

import { dayNumber, SHORT_MONTHS, shortDayName } from "@/lib/format"

const parts = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number)
  return {
    year,
    month,
    day,
    weekday: dayNumber(new Date(Date.UTC(year, month - 1, day)))
  }
}

/** "2027-03-01" -> "Mon 1 Mar 2027" */
export const formatDayShort = (iso: string) => {
  const { year, month, day, weekday } = parts(iso)
  return `${shortDayName(weekday)} ${day} ${SHORT_MONTHS[month - 1]} ${year}`
}

/** "2027-03-01" -> "1 Mar" */
export const formatDayMonth = (iso: string) => {
  const { month, day } = parts(iso)
  return `${day} ${SHORT_MONTHS[month - 1]}`
}

/**
 * A range, dropping what both ends share: "1 to 5 Mar 2027", "28 Sep to 2 Oct
 * 2026", "28 Dec 2026 to 2 Jan 2027". One day is just that day. Pass MONTHS for
 * whole month names.
 */
export const formatRange = (
  start: string,
  end: string,
  months: readonly string[] = SHORT_MONTHS
) => {
  const a = parts(start)
  const b = parts(end)
  const last = `${b.day} ${months[b.month - 1]} ${b.year}`
  if (start === end) return last
  if (a.year !== b.year)
    return `${a.day} ${months[a.month - 1]} ${a.year} to ${last}`
  if (a.month !== b.month) return `${a.day} ${months[a.month - 1]} to ${last}`
  return `${a.day} to ${last}`
}

/** Without the year, for lists under a dated heading: "Mon 1 Mar", "1 to 5 Mar". */
export const formatRangeInYear = (start: string, end: string) =>
  (start === end ? formatDayShort(start) : formatRange(start, end)).replace(
    / \d{4}/g,
    ""
  )

/** Weekday name of an ISO date: "Mon". */
export const weekdayShort = (iso: string) => shortDayName(parts(iso).weekday)
