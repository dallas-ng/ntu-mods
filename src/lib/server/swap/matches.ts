import { DAY_MS, SWAP_TIMING } from "@/lib/swap/config"
import { askAt, type SwapWindow } from "@/lib/swap/phase"
import type { MatchStatus, RequestStatus } from "@/lib/swap/types"

import { sgtDay } from "@/components/swap/utils"

import { logStudents } from "./activity"
import { SwapHttpError } from "./errors"
import { logContacts, queueMatch, touchStats } from "./outbox"
import { releasePartners } from "./release"

/**
 * What a student does with a match. Every change is one batch whose conditions
 * are in SQL, so two people clicking at once cannot both win. Side effects come
 * before the status change, each conditioned on the status it changes from.
 */

const REPORT_WINDOW_MS = SWAP_TIMING.reportDays * DAY_MS
const UNDO_WINDOW_MS = SWAP_TIMING.undoDays * DAY_MS
/** Distinct reporters that block an account. */
const REPORTS_TO_BLOCK = 3
const REASONS = ["not_holding", "abuse"]

interface Mine {
  status: MatchStatus
  request_id: string
  is_a: number
  their_id: string
  my_accept: number | null
  expires_at: number
  closed_at: number | null
  assumed: number
  request_status: RequestStatus
}

const BOTH = `SELECT a_request FROM matches WHERE id = ?2
  UNION SELECT b_request FROM matches WHERE id = ?2`

/** Closes a live match and puts both requests back to open. */
function closeMatch(
  db: D1Database,
  matchId: string,
  from: "proposed" | "accepted",
  to: "declined" | "failed",
  now: number
) {
  const is = `status = '${from}'`
  return [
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

/**
 * They never replied: their auto accept stops until they next do something, so
 * nobody else is left waiting. If that is wrong, accepting a match undoes it.
 */
const holdAuto = (db: D1Database, matchId: string, studentId: string) =>
  db
    .prepare(
      `UPDATE students SET auto_hold = 1 WHERE id = ?1
       AND EXISTS (SELECT 1 FROM matches WHERE id = ?2 AND status = 'accepted')`
    )
    .bind(studentId, matchId)

/** Not yet counted: still accepted, or closed only because nobody answered. */
const unconfirmed = (m: string) =>
  `(${m}status = 'accepted' OR (${m}status = 'completed' AND ${m}assumed = 1))`

/** The swap happened: counted as taken once. */
function complete(db: D1Database, matchId: string, now: number) {
  const due = `EXISTS (SELECT 1 FROM matches WHERE id = ?2 AND ${unconfirmed("")})`
  return [
    db
      .prepare(
        `INSERT INTO taken_swaps (sem, a_code, a_index, b_code, b_index, at)
         SELECT m.sem, a.have_code, a.have_index, b.have_code, b.have_index, ?1
         FROM matches m JOIN requests a ON a.id = m.a_request
         JOIN requests b ON b.id = m.b_request
         WHERE m.id = ?2 AND ${unconfirmed("m.")}`
      )
      .bind(now, matchId),
    db
      .prepare(
        `UPDATE index_stats SET taken = taken + 1, taken_at = ?1, updated_at = ?1
         WHERE ${due} AND (sem, code, index_key) IN
           (SELECT sem, have_code, have_index FROM requests WHERE id IN (${BOTH}))`
      )
      .bind(now, matchId),
    db
      .prepare(
        `UPDATE requests SET status = 'done', updated_at = ?1
         WHERE ${due} AND id IN (${BOTH})`
      )
      .bind(now, matchId),
    db
      .prepare(
        `UPDATE matches SET status = 'completed', assumed = 0, closed_at = ?1
         WHERE id = ?2 AND ${unconfirmed("")}`
      )
      .bind(now, matchId)
  ]
}

export const canUndo = (
  match: {
    status: MatchStatus
    closed_at: number | null
    request_status: RequestStatus
  },
  now: number
) =>
  (match.status === "completed" || match.status === "failed") &&
  match.closed_at !== null &&
  match.closed_at > now - UNDO_WINDOW_MS &&
  match.request_status === "done"

/**
 * "It did not happen": only my request reopens. A confirmed swap is uncounted,
 * which the first such answer does by moving the match to failed.
 */
function undo(
  db: D1Database,
  matchId: string,
  myRequest: string,
  now: number
): D1PreparedStatement[] {
  const since = now - UNDO_WINDOW_MS
  const guard = (and: string) =>
    `EXISTS (SELECT 1 FROM matches m JOIN requests r ON r.id = ?2
       WHERE m.id = ?1 AND r.status = 'done' AND m.closed_at > ?3 AND ${and})`
  const confirmed = guard("m.status = 'completed' AND m.assumed = 0")
  return [
    db
      .prepare(
        `DELETE FROM taken_swaps WHERE id = (
           SELECT t.id FROM matches x
           JOIN requests a ON a.id = x.a_request
           JOIN requests b ON b.id = x.b_request
           JOIN taken_swaps t ON t.sem = x.sem AND t.at = x.closed_at
             AND t.a_code = a.have_code AND t.a_index = a.have_index
             AND t.b_code = b.have_code AND t.b_index = b.have_index
           WHERE x.id = ?1 AND ${confirmed} LIMIT 1)`
      )
      .bind(matchId, myRequest, since),
    db
      .prepare(
        `UPDATE index_stats SET taken = max(taken - 1, 0), updated_at = ?4,
           taken_at = (SELECT max(at) FROM taken_swaps t
             WHERE t.sem = index_stats.sem
               AND ((t.a_code = index_stats.code AND t.a_index = index_stats.index_key)
                 OR (t.b_code = index_stats.code AND t.b_index = index_stats.index_key)))
         WHERE ${confirmed} AND (sem, code, index_key) IN
           (SELECT sem, have_code, have_index FROM requests WHERE id IN
             (SELECT a_request FROM matches WHERE id = ?1
              UNION SELECT b_request FROM matches WHERE id = ?1))`
      )
      .bind(matchId, myRequest, since, now),
    db
      .prepare(
        `UPDATE matches SET status = 'failed', assumed = 0 WHERE id = ?1
         AND ${guard("m.status IN ('completed','failed')")}`
      )
      .bind(matchId, myRequest, since),
    db
      .prepare(
        `UPDATE requests SET status = 'open', updated_at = ?4
         WHERE id = ?2 AND ${guard("m.status = 'failed'")}`
      )
      .bind(matchId, myRequest, since, now),
    touchStats(db, "?2", now, myRequest)
  ]
}

/** Whoever accepts last sees the contact at once, so only the other is emailed. */
function accept(
  db: D1Database,
  matchId: string,
  isA: boolean,
  myRequest: string,
  window: SwapWindow | null,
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
      .bind(askAt(window, now), matchId, now),
    logContacts(db, now, "m.id = ?2", matchId),
    queueMatch(
      db,
      "match_accepted",
      now,
      "m.id = ?3 AND m.status = 'accepted' AND mine.id <> ?4",
      matchId,
      myRequest
    )
  ]
}

async function readMine(db: D1Database, studentId: string, matchId: string) {
  const row = await db
    .prepare(
      `SELECT m.status, mine.id AS request_id, mine.id = m.a_request AS is_a,
         theirs.student_id AS their_id,
         CASE WHEN mine.id = m.a_request THEN m.a_accept_at ELSE m.b_accept_at END AS my_accept,
         m.expires_at, m.closed_at, m.assumed, mine.status AS request_status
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
  window: SwapWindow | null,
  now: number
) {
  const { action, reason } = body
  const mine = await readMine(db, studentId, matchId)
  const wrong = new SwapHttpError(409, CLOSED)

  if (action === "accept") {
    // Accepting twice is not an error.
    if (mine.my_accept !== null && mine.status === "accepted") return
    if (mine.status !== "proposed" || mine.expires_at <= now) throw wrong
    await db.batch(
      accept(db, matchId, !!mine.is_a, mine.request_id, window, now)
    )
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

  if (action === "undo") {
    // Already back, perhaps matched again.
    if (
      mine.status === "failed" &&
      ["open", "matched", "stale"].includes(mine.request_status)
    )
      return
    if (!canUndo(mine, now)) throw wrong
    let results
    try {
      results = await db.batch(undo(db, matchId, mine.request_id, now))
    } catch (error) {
      if (String(error).includes("UNIQUE constraint failed"))
        throw new SwapHttpError(
          409,
          "You already have a newer request for this module. Cancel it first, then try again."
        )
      throw error
    }
    if (results[3].meta?.changes) return
    const after = await readMine(db, studentId, matchId)
    if (after.request_status === "done") throw wrong
    return
  }

  if (action === "waiting") {
    const { meta } = await db
      .prepare(
        `UPDATE matches SET asked_at = NULL, expires_at = ?1
         WHERE id = ?2 AND status = 'accepted'`
      )
      .bind(askAt(window, now), matchId)
      .run()
    if (!meta.changes) throw wrong
    return
  }

  if (action === "completed") {
    if (mine.status === "completed" && !mine.assumed) return
    if (mine.status !== "accepted" && mine.status !== "completed") throw wrong
    if (window && now < window.addDropAt)
      throw new SwapHttpError(
        409,
        `You can swap in STARS from ${sgtDay(window.addDropAt)}. Tell us after you have.`
      )
    const results = await db.batch(complete(db, matchId, now))
    if (results.at(-1)?.meta?.changes) return
    // Both marking it done at once is fine.
    const after = await readMine(db, studentId, matchId)
    if (after.status !== "completed") throw wrong
    return
  }

  if (action !== "decline" && action !== "failed" && action !== "no_reply")
    throw new SwapHttpError(400, "Unknown action.")
  const from = action === "decline" ? "proposed" : "accepted"
  const to = action === "decline" ? "declined" : "failed"
  if (mine.status === to) return
  if (mine.status !== from || (from === "proposed" && mine.expires_at <= now))
    throw wrong
  const results = await db.batch([
    ...(action === "no_reply" ? [holdAuto(db, matchId, mine.their_id)] : []),
    ...closeMatch(db, matchId, from, to, now)
  ])
  if (results.at(-1)?.meta?.changes) return
  if ((await readMine(db, studentId, matchId)).status !== to) throw wrong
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
        `INSERT OR IGNORE INTO contact_log (match_id, other_id, student_id, kind, at)
         VALUES (?1, ?2, ?3, ?4, ?5)`
      )
      .bind(matchId, studentId, mine.their_id, reason, now),
    ...closeMatch(db, matchId, "accepted", "failed", now),
    db
      .prepare(
        `UPDATE students SET blocked_at = ?1 WHERE id = ?2 AND blocked_at IS NULL
         AND (SELECT COUNT(DISTINCT other_id) FROM contact_log
           WHERE student_id = ?2 AND kind <> 'contact') >= ${REPORTS_TO_BLOCK}`
      )
      .bind(now, mine.their_id),
    logStudents(
      db,
      "blocked",
      now,
      "id = ?3 AND blocked_at = ?1",
      mine.their_id
    )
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
