import { logStudents } from "./activity"
import { touchStats } from "./outbox"
import { idsIn, LIVE_MATCH, SIDES } from "./sql"

/**
 * Closes every live match involving these students, before they are deleted or
 * blocked: the other side goes back to open. Run in one batch.
 */
export function releasePartners(
  db: D1Database,
  studentIds: string[],
  now: number
): D1PreparedStatement[] {
  const ids = JSON.stringify(studentIds)
  // Requests on the other side of a live match with one of these students.
  const partners = `SELECT theirs.id FROM matches m ${SIDES}
     WHERE m.${LIVE_MATCH} AND mine.student_id IN ${idsIn(2)}`
  return [
    touchStats(db, partners, now, ids),
    db
      .prepare(
        `UPDATE requests SET status = 'open', updated_at = ?1
         WHERE status = 'matched' AND student_id NOT IN ${idsIn(2)}
           AND id IN (${partners})`
      )
      .bind(now, ids),
    db
      .prepare(
        `UPDATE matches SET status = 'failed', closed_at = ?1 WHERE ${LIVE_MATCH}
         AND EXISTS (SELECT 1 FROM requests r WHERE r.id IN (a_request, b_request)
           AND r.student_id IN ${idsIn(2)})`
      )
      .bind(now, ids)
  ]
}

/**
 * Deletes everything about these students, live partners released first.
 * Anonymous counts (index_stats, taken_swaps) and activity_log stay, and
 * contact_log for 30 days.
 */
export async function deleteStudents(
  db: D1Database,
  studentIds: string[],
  now: number
) {
  const ids = JSON.stringify(studentIds)
  await db.batch([
    ...releasePartners(db, studentIds, now),
    logStudents(db, "account_expired", now, `id IN ${idsIn(3)}`, ids),
    // Codes hang off the address, not the student row.
    db
      .prepare(
        `DELETE FROM login_codes WHERE email IN
         (SELECT email FROM students WHERE id IN ${idsIn(1)})`
      )
      .bind(ids),
    db.prepare(`DELETE FROM students WHERE id IN ${idsIn(1)}`).bind(ids)
  ])
}
