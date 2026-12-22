import { emailCountKey } from "./cap"

/** The counts /cmd shows. No addresses or names. */
export interface SwapStats {
  requests: { status: string; n: number }[]
  matches: { status: string; n: number }[]
  completed: number
  /** Closed as swapped on silence, not yet purged. */
  assumed: number
  reports: number
  reported: number
  blocked: number
  emailsToday: number
  unsent: number
}

export async function readSwapStats(
  db: D1Database,
  now: number
): Promise<SwapStats> {
  const results = await db.batch([
    db.prepare(
      `SELECT status, COUNT(*) AS n FROM requests
       WHERE status IN ('open','matched','stale') GROUP BY status`
    ),
    db.prepare("SELECT status, COUNT(*) AS n FROM matches GROUP BY status"),
    db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM taken_swaps) AS completed,
           (SELECT COUNT(*) FROM matches WHERE assumed = 1) AS assumed,
           (SELECT COUNT(*) FROM contact_log WHERE kind <> 'contact') AS reports,
           (SELECT COUNT(DISTINCT student_id) FROM contact_log WHERE kind <> 'contact') AS reported,
           (SELECT COUNT(*) FROM students WHERE blocked_at IS NOT NULL) AS blocked,
           (SELECT value FROM swap_state WHERE key = ?1) AS emailsToday,
           (SELECT COUNT(*) FROM outbox WHERE sent_at IS NULL) AS unsent`
      )
      .bind(emailCountKey(now))
  ])
  const counts = (results[2].results?.[0] ?? {}) as Record<string, unknown>
  return {
    requests: (results[0].results ?? []) as SwapStats["requests"],
    matches: (results[1].results ?? []) as SwapStats["matches"],
    completed: Number(counts.completed ?? 0),
    assumed: Number(counts.assumed ?? 0),
    reports: Number(counts.reports ?? 0),
    reported: Number(counts.reported ?? 0),
    blocked: Number(counts.blocked ?? 0),
    emailsToday: Number(counts.emailsToday ?? 0),
    unsent: Number(counts.unsent ?? 0)
  }
}
