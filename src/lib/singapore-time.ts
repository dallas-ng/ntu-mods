export const SINGAPORE_TIME_ZONE = "Asia/Singapore"

const singaporeDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: SINGAPORE_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
})

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/
const OFFSET_LESS_DATETIME_RE =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/

export function singaporeDateParts(now = new Date()): {
  year: number
  month: number
  day: number
  iso: string
} {
  const iso = singaporeDateFormatter.format(now)
  const [year, month, day] = iso.split("-").map(Number)
  return { year, month, day, iso }
}

export const singaporeToday = (now = new Date()): string =>
  singaporeDateParts(now).iso

export const singaporeYear = (now = new Date()): number =>
  singaporeDateParts(now).year

/** How long today has left in Singapore, which is always UTC+8. */
export const secondsToSingaporeMidnight = (now = new Date()): number =>
  86400 - (Math.floor(now.getTime() / 1000 + 8 * 3600) % 86400)

export function singaporeWeekday(now = new Date()): number {
  const { year, month, day } = singaporeDateParts(now)
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() || 7
}

/**
 * Converts a Date or ISO timestamp into its Singapore calendar date
 * (`YYYY-MM-DD`). Bare date-only strings are preserved unchanged; datetime
 * strings without an explicit timezone offset (`Z` or `±HH:MM`) are rejected as
 * `null` so they never depend on the host timezone.
 */
export function toSingaporeIsoDate(input: Date | string): string | null {
  if (typeof input === "string") {
    const trimmed = input.trim()
    if (DATE_ONLY_RE.test(trimmed)) return trimmed
    if (OFFSET_LESS_DATETIME_RE.test(trimmed)) return null
  }
  const date = input instanceof Date ? input : new Date(input)
  if (Number.isNaN(date.getTime())) return null
  return singaporeToday(date)
}

const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: SINGAPORE_TIME_ZONE
})

const TIME = new Intl.DateTimeFormat("en-GB", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: SINGAPORE_TIME_ZONE
})

/** "11 Jan". */
export const sgtDay = (at: number) => DAY.format(at)
/**
 * "11 Jan, 9:00 am". Joined here: browsers differ on what goes between a day
 * and a time.
 */
export const sgtDayTime = (at: number) =>
  `${DAY.format(at)}, ${TIME.format(at)}`
