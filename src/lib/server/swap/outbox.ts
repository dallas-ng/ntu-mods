/**
 * Email waiting to go (table `outbox`). Payloads hold indexes and match ids,
 * never an email address or a name: those are read when the email is sent.
 */
export type OutboxKind =
  | "match_proposed"
  | "match_accepted"
  | "match_expired"
  | "request_paused"
  | "match_closed"
  | "swap_check"
  | "match_done"
  | "vacancy_open"

/** Sent on the next run, and they take everything else pending with them. */
export const URGENT_KINDS: OutboxKind[] = ["match_proposed", "match_accepted"]

/** How long other news waits, so that several things fold into one email. */
export const DIGEST_DELAY_MS = 10 * 60_000

/** Which side of a match `mine` is, for use inside {@link queueMatch}. */
export const MY_ACCEPT =
  "CASE WHEN mine.id = m.a_request THEN m.a_accept_at ELSE m.b_accept_at END"

/**
 * Queues one email item per side of every match `where` picks, with that side's
 * give and get. `m` is the match, `mine` the recipient's request, `theirs` the
 * other one. Parameters in `where` start at ?3. Safe to repeat: the dedupe key
 * is kind, match and student, plus the asking time where we can ask again.
 */
export function queueMatch(
  db: D1Database,
  kind: OutboxKind,
  sendAfter: number,
  where: string,
  ...params: unknown[]
) {
  return db
    .prepare(
      `INSERT OR IGNORE INTO outbox (student_id, kind, dedupe_key, payload, send_after)
       SELECT mine.student_id, ?1, ?1 || ':' || m.id || ':' || mine.student_id
           || CASE WHEN ?1 = 'swap_check' THEN ':' || m.asked_at ELSE '' END,
         json_object(
           'matchId', m.id,
           'give', json_object('code', mine.have_code, 'index', mine.have_index),
           'get', json_object('code', theirs.have_code, 'index', theirs.have_index)
         ), ?2
       FROM matches m
       JOIN requests mine ON mine.id IN (m.a_request, m.b_request)
       JOIN requests theirs ON theirs.id =
         CASE WHEN mine.id = m.a_request THEN m.b_request ELSE m.a_request END
       WHERE ${where}`
    )
    .bind(kind, sendAfter, ...params)
}

/** Marks the board's "last change" for the indexes these requests hold. */
export const touchStats = (
  db: D1Database,
  requestIds: string,
  now: number,
  ...params: unknown[]
) =>
  db
    .prepare(
      `UPDATE index_stats SET updated_at = ?1 WHERE (sem, code, index_key) IN
         (SELECT sem, have_code, have_index FROM requests WHERE id IN (${requestIds}))`
    )
    .bind(now, ...params)
