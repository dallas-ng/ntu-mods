/** Pieces of SQL the index swap queries share. */

export const LIVE_REQUEST = "status IN ('open','matched','stale')"
export const LIVE_MATCH = "status IN ('proposed','accepted')"

/** A want `w`'s place in the ranked list, shared by those in one choice. */
export const CHOICE = "coalesce(w.choice, w.rank)"

/**
 * Both sides of a match `m`, one row each: `mine` is that side's request and
 * `theirs` the other one. An OR, not an IN, so that it can also be searched
 * from a student's requests.
 */
export const SIDES = `
  JOIN requests mine ON (mine.id = m.a_request OR mine.id = m.b_request)
  JOIN requests theirs ON theirs.id =
    CASE mine.id WHEN m.a_request THEN m.b_request ELSE m.a_request END`
const accept = (a: string, b: string) =>
  `CASE mine.id WHEN m.a_request THEN m.${a}_accept_at ELSE m.${b}_accept_at END`
export const MY_ACCEPT = accept("a", "b")
export const THEIR_ACCEPT = accept("b", "a")

/** The requests in the matches `where` picks, or `whereB` for the b side. */
export const requestsOf = (where: string, whereB = where) =>
  `SELECT a_request FROM matches WHERE ${where}
   UNION SELECT b_request FROM matches WHERE ${whereB}`

/** The ids in parameter `n`, a JSON array. */
export const idsIn = (n: number) => `(SELECT value FROM json_each(?${n}))`

export const rowsOf = <T>(result: { results?: unknown[] }) =>
  (result.results ?? []) as T[]
