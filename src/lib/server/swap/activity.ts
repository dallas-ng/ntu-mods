/**
 * Who did what, for analytics (table `activity_log`). Never deleted, not even
 * with the account, so a detail may hold ids, indexes and settings but never an
 * email address, a name or a Telegram username. What happens to a match is
 * logged by triggers in the migration, whoever or whatever caused it.
 */
type ActivityAction =
  | "registered"
  | "signed_in"
  | "signed_out"
  | "set_up"
  | "settings_saved"
  | "telegram_started"
  | "telegram_connected"
  | "telegram_removed"
  | "request_posted"
  | "request_changed"
  | "match_answered"
  | "blocked"
  | "account_deleted"
  /** Purged after add/drop, or never set up. */
  | "account_expired"

export type Activity = [
  action: ActivityAction,
  detail?: Record<string, unknown>
]

export const logActivity = (
  db: D1Database,
  studentId: string,
  [action, detail]: Activity,
  now: number
) =>
  db
    .prepare(
      "INSERT INTO activity_log (at, student_id, action, detail) VALUES (?1, ?2, ?3, ?4)"
    )
    .bind(now, studentId, action, detail ? JSON.stringify(detail) : null)

/** A student did something: noted, and it lifts any pause on auto accept. */
export const recordChange = (
  db: D1Database,
  studentId: string,
  activity: Activity,
  now: number
) =>
  db.batch([
    db
      .prepare(
        "UPDATE students SET active_at = ?1, auto_hold = 0 WHERE id = ?2"
      )
      .bind(now, studentId),
    logActivity(db, studentId, activity, now)
  ])

/** Logs `action` for every student `where` picks. Its parameters start at ?3. */
export const logStudents = (
  db: D1Database,
  action: ActivityAction,
  now: number,
  where: string,
  ...params: unknown[]
) =>
  db
    .prepare(
      `INSERT INTO activity_log (at, student_id, action)
       SELECT ?1, id, ?2 FROM students WHERE ${where}`
    )
    .bind(now, action, ...params)
