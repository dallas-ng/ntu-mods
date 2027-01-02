import { singaporeToday } from "@/lib/singapore-time"

/**
 * How many emails a Singapore day may use, sign-in codes included. Keeps a
 * month below Cloudflare Email Service's 3,000 included emails on Workers
 * Paid.
 */
export const SWAP_EMAIL_DAILY_CAP = 500
/** Codes stop here, so match emails still go out if someone floods sign-in. */
export const SWAP_CODE_DAILY_CAP = 400

export const emailCountKey = (now: number) =>
  `emails:${singaporeToday(new Date(now))}`

export async function emailsToday(db: D1Database, now: number) {
  const row = await db
    .prepare("SELECT value FROM swap_state WHERE key = ?1")
    .bind(emailCountKey(now))
    .first<{ value: string }>()
  return Number(row?.value ?? 0)
}

export const addEmails = (db: D1Database, now: number, count: number) =>
  db
    .prepare(
      `INSERT INTO swap_state (key, value) VALUES (?1, ?2)
       ON CONFLICT (key) DO UPDATE
       SET value = CAST(swap_state.value AS INTEGER) + CAST(excluded.value AS INTEGER)`
    )
    .bind(emailCountKey(now), count)
    .run()

/** Counts one sign-in code if the day has room, in one statement. */
export async function takeCodeEmail(db: D1Database, now: number) {
  const { meta } = await db
    .prepare(
      `INSERT INTO swap_state (key, value) VALUES (?1, 1)
       ON CONFLICT (key) DO UPDATE SET value = CAST(swap_state.value AS INTEGER) + 1
       WHERE CAST(swap_state.value AS INTEGER) < ?2`
    )
    .bind(emailCountKey(now), SWAP_CODE_DAILY_CAP)
    .run()
  return meta.changes > 0
}
