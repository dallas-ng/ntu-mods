/**
 * The one reader of NTU's times, for the site, the build and the database
 * scripts. The scraper's own is `duration_units` in scraper/convert.py; both
 * are tested against tests/fixtures/times.json. Plain `node` runs this file as
 * is, so it only uses types that can be stripped.
 */

/** 1330 -> 810 (minutes since midnight). */
export const hhmmToMinutes = (hhmm: number) =>
  Math.floor(hhmm / 100) * 60 + (hhmm % 100)

/** A class's "0830-0950" as 830 and 950. NaN when it has no time. */
export const parseTimeNumber = ({ time }: Pick<Index, "time">) => {
  const [, start, end] = /^(\d{4})-(\d{4})$/.exec(time) ?? []
  return { startTime: Number(start), endTime: Number(end) }
}

/**
 * A class's "0830-0950" as 510 and 590, minutes since midnight. NaN when it has
 * no time.
 */
export const parseTimeRange = (slot: Pick<Index, "time">) => {
  const { startTime, endTime } = parseTimeNumber(slot)
  return { start: hhmmToMinutes(startTime), end: hhmmToMinutes(endTime) }
}

/** The same as Dates on 1 January 1970, UTC. */
export const parseTime = (slot: Pick<Index, "time">) => {
  const { start, end } = parseTimeRange(slot)
  return {
    startTime: new Date(start * 60_000),
    endTime: new Date(end * 60_000)
  }
}

/** An exam's "9.00 am" as 540, minutes since midnight. NaN for anything else. */
export const parseClock = (time: string) => {
  const m = /^(\d{1,2})[.:](\d{2})\s*(am|pm)$/i.exec(time.trim())
  if (!m) return NaN
  const hour = (Number(m[1]) % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0)
  return hour * 60 + Number(m[2])
}

/** An hour someone typed, "2pm" or "14", as 14. NaN for anything else. */
export const parseHour = (word: string) => {
  const m = /^(\d{1,2})(am|pm)?$/.exec(word)
  if (!m || Number(m[1]) > 23) return NaN
  return m[2] === "pm" && Number(m[1]) < 12 ? Number(m[1]) + 12 : Number(m[1])
}
