import { MATCH_TTL_MS } from "@/lib/swap/config"
import type { MatchStatus } from "@/lib/swap/types"

import { SwapHttpError } from "./errors"
import { DIGEST_DELAY_MS, queueMatch, touchStats } from "./outbox"
import { releasePartners } from "./release"

/**
 * What a student does with a match. Every change is one batch whose conditions
 * are in SQL, so two people clicking at once cannot both win. Side effects come
 * before the status change, each conditioned on the status it changes from.
 */

const REPORT_WINDOW_MS = 7 * 86_400_000
/** Distinct reporters that block an account. */
const REPORTS_TO_BLOCK = 3
const REASONS = ["no_reply", "not_holding", "abuse"]

interface Mine {
  status: MatchStatus
  request_id: string
  is_a: number
  their_id: string
  my_accept: number | null
  expires_at: number
  closed_at: number | null
}

const BOTH = `SELECT a_request FROM matches WHERE id = ?2
  UNION SELECT b_request FROM matches WHERE id = ?2`

/** Closes a live match and puts both requests back to open. */
function closeMatch(
  db: D1Database,
  matchId: string,
  from: "proposed" | "accepted",
  to: "declined" | "failed",
  myRequest: string,
  now: number
) {
  const is = `status = '${from}'`
  return [
    queueMatch(
      db,
      "match_closed",
      now + DIGEST_DELAY_MS,
      `m.id = ?3 AND m.${is} AND mine.id <> ?4`,
      matchId,
      myRequest
    ),
    touchStats(db, BOTH, now, matchId),
    db
      .prepare(
        `UPDATE requests SET status = 'open', updated_at = ?1
         WHERE status = 'matched' AND id IN
           (SELECT a_request FROM matches WHERE id = ?2 AND ${is}
            UNION SELECT b_request FROM matches WHERE id = ?2 AND ${is})`
      )
      .bind(now, matchId),
    db
      .prepare(
        `UPDATE matches SET status = '${to}', closed_at = ?1 WHERE id = ?2 AND ${is}`
      )
      .bind(now, matchId)
  ]
}

function complete(db: D1Database, matchId: string, now: number) {
  const accepted =
    "EXISTS (SELECT 1 FROM matches WHERE id = ?2 AND status = 'accepted')"
  return [
    db
      .prepare(
        `INSERT INTO taken_swaps (sem, a_code, a_index, b_code, b_index, at)
         SELECT m.sem, a.have_code, a.have_index, b.have_code, b.have_index, ?1
         FROM matches m JOIN requests a ON a.id = m.a_request
         JOIN requests b ON b.id = m.b_request
         WHERE m.id = ?2 AND m.status = 'accepted'`
      )
      .bind(now, matchId),
    db
      .prepare(
        `UPDATE index_stats SET taken = taken + 1, taken_at = ?1, updated_at = ?1
         WHERE ${accepted} AND (sem, code, index_key) IN
           (SELECT sem, have_code, have_index FROM requests WHERE id IN (${BOTH}))`
      )
      .bind(now, matchId),
    db
      .prepare(
        `UPDATE requests SET status = 'done', updated_at = ?1
         WHERE ${accepted} AND id IN (${BOTH})`
      )
      .bind(now, matchId),
    db
      .prepare(
        "UPDATE matches SET status = 'completed', closed_at = ?1 WHERE id = ?2 AND status = 'accepted'"
      )
      .bind(now, matchId)
  ]
}

function accept(
  db: D1Database,
  matchId: string,
  isA: boolean,
  now: number
): D1PreparedStatement[] {
  const column = isA ? "a_accept_at" : "b_accept_at"
  return [
    db
      .prepare(
        `UPDATE matches SET ${column} = ?1 WHERE id = ?2 AND status = 'proposed'
         AND expires_at > ?1 AND ${column} IS NULL`
      )
      .bind(now, matchId),
    db
      .prepare(
        `UPDATE matches SET status = 'accepted', expires_at = ?1
         WHERE id = ?2 AND status = 'proposed' AND expires_at > ?3
           AND a_accept_at IS NOT NULL AND b_accept_at IS NOT NULL`
      )
      .bind(now + MATCH_TTL_MS, matchId, now),
    queueMatch(
      db,
      "match_accepted",
      now,
      "m.id = ?3 AND m.status = 'accepted'",
      matchId
    )
  ]
}

async function readMine(db: D1Database, studentId: string, matchId: string) {
  const row = await db
    .prepare(
      `SELECT m.status, mine.id AS request_id, mine.id = m.a_request AS is_a,
         theirs.student_id AS their_id,
         CASE WHEN mine.id = m.a_request THEN m.a_accept_at ELSE m.b_accept_at END AS my_accept,
         m.expires_at, m.closed_at
       FROM matches m
       JOIN requests mine ON mine.id IN (m.a_request, m.b_request) AND mine.student_id = ?2
       JOIN requests theirs ON theirs.id =
         CASE WHEN mine.id = m.a_request THEN m.b_request ELSE m.a_request END
       WHERE m.id = ?1`
    )
    .bind(matchId, studentId)
    .first<Mine>()
  if (!row) throw new SwapHttpError(404, "That match was not found.")
  return row
}

const CLOSED = "This match is closed or has moved on. Refresh to see it."

export async function actOnMatch(
  db: D1Database,
  studentId: string,
  matchId: string,
  body: { action?: unknown; reason?: unknown },
  now: number
) {
  const { action, reason } = body
  const mine = await readMine(db, studentId, matchId)
  const wrong = new SwapHttpError(409, CLOSED)

  if (action === "accept") {
    // Accepting twice is not an error.
    if (mine.my_accept !== null && mine.status === "accepted") return
    if (mine.status !== "proposed" || mine.expires_at <= now) throw wrong
    await db.batch(accept(db, matchId, !!mine.is_a, now))
    const after = await readMine(db, studentId, matchId)
    if (after.status !== "proposed" && after.status !== "accepted") throw wrong
    return
  }

  if (action === "report") {
    if (typeof reason !== "string" || !REASONS.includes(reason))
      throw new SwapHttpError(400, "Choose a reason.")
    const recent =
      mine.closed_at !== null && mine.closed_at > now - REPORT_WINDOW_MS
    if (mine.status !== "accepted" && !recent)
      throw new SwapHttpError(409, "This match can no longer be reported.")
    await report(db, studentId, matchId, mine, reason, now)
    return
  }

  const from = action === "decline" ? "proposed" : "accepted"
  if (action !== "decline" && action !== "completed" && action !== "failed")
    throw new SwapHttpError(400, "Unknown action.")
  if (mine.status !== from || (from === "proposed" && mine.expires_at <= now))
    throw wrong
  const results = await db.batch(
    action === "completed"
      ? complete(db, matchId, now)
      : closeMatch(
          db,
          matchId,
          from,
          action === "decline" ? "declined" : "failed",
          mine.request_id,
          now
        )
  )
  if (results.at(-1)?.meta?.changes) return
  // Both marking it done at once is fine.
  const after = await readMine(db, studentId, matchId)
  if (action !== "completed" || after.status !== "completed") throw wrong
}

async function report(
  db: D1Database,
  studentId: string,
  matchId: string,
  mine: Mine,
  reason: string,
  now: number
) {
  await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO reports (match_id, reporter_id, reported_id, reason, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)`
      )
      .bind(matchId, studentId, mine.their_id, reason, now),
    ...closeMatch(db, matchId, "accepted", "failed", mine.request_id, now),
    db
      .prepare(
        `UPDATE students SET blocked_at = ?1 WHERE id = ?2 AND blocked_at IS NULL
         AND (SELECT COUNT(DISTINCT reporter_id) FROM reports WHERE reported_id = ?2)
           >= ${REPORTS_TO_BLOCK}`
      )
      .bind(now, mine.their_id)
  ])
  const blocked = await db
    .prepare(
      "SELECT 1 AS n FROM students WHERE id = ?1 AND blocked_at IS NOT NULL"
    )
    .bind(mine.their_id)
    .first()
  if (!blocked) return
  // A blocked student cannot answer, so their other partners are freed too.
  await db.batch([
    ...releasePartners(db, [mine.their_id], now),
    touchStats(
      db,
      "SELECT id FROM requests WHERE student_id = ?2",
      now,
      mine.their_id
    ),
    db
      .prepare(
        `UPDATE requests SET status = 'cancelled', updated_at = ?1
         WHERE student_id = ?2 AND status IN ('open','matched','stale')`
      )
      .bind(now, mine.their_id)
  ])
}
