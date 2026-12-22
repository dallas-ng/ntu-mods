/**
 * Email waiting to go (table `outbox`). Only what a student has to act on, or
 * their partner's contact: other news is on the page. Payloads hold indexes and
 * match ids, never an email address, a name or a Telegram username: those are
 * read when the email is sent.
 */
export type OutboxKind = "match_proposed" | "match_accepted" | "vacancy_open"

/** Sent on the next run, and they take everything else pending with them. */
export const URGENT_KINDS: OutboxKind[] = ["match_proposed", "match_accepted"]

/** Which side of a match `mine` is, for use inside {@link queueMatch}. */
export const MY_ACCEPT =
  "CASE WHEN mine.id = m.a_request THEN m.a_accept_at ELSE m.b_accept_at END"

/**
 * Queues one email item per side of every match `where` picks, with that side's
 * give and get. `m` is the match, `mine` the recipient's request, `theirs` the
 * other one. Parameters in `where` start at ?3. Safe to repeat: the dedupe key
 * is kind, match and student.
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
       SELECT mine.student_id, ?1, ?1 || ':' || m.id || ':' || mine.student_id,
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

/** Notes that each side of these accepted matches was given the other's contact. */
export const logContacts = (
  db: D1Database,
  now: number,
  where: string,
  ...values: unknown[]
) =>
  db
    .prepare(
      `INSERT OR IGNORE INTO contact_log (student_id, other_id, match_id, kind, at)
       SELECT mine.student_id, theirs.student_id, m.id, 'contact', ?1
       FROM matches m
       JOIN requests mine ON mine.id IN (m.a_request, m.b_request)
       JOIN requests theirs ON theirs.id IN (m.a_request, m.b_request)
         AND theirs.id <> mine.id
       WHERE m.status = 'accepted' AND ${where}`
    )
    .bind(now, ...values)
