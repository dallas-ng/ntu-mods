import { hmac, sameBytes, utf8 } from "@/lib/server/crypto"
import type { MatchStatus, RequestStatus, SwapAnswer } from "@/lib/swap/types"

import { canUndo } from "./matches"

/** Emailed links that answer one side of one match without signing in. */

export type Side = "a" | "b"

const sign = (secret: string, matchId: string, side: Side) =>
  hmac(secret, `answer:${matchId}:${side}`)

export const makeAnswerToken = async (
  secret: string,
  matchId: string,
  side: Side
) => `${matchId}.${side}.${await sign(secret, matchId, side)}`

export async function parseAnswerToken(
  secret: string,
  token: unknown
): Promise<{ matchId: string; side: Side } | null> {
  if (typeof token !== "string" || token.length > 200) return null
  const [matchId, side, signature, extra] = token.split(".")
  if (!matchId || (side !== "a" && side !== "b") || !signature) return null
  if (extra !== undefined) return null
  const expected = await sign(secret, matchId, side)
  return sameBytes(utf8(signature), utf8(expected)) ? { matchId, side } : null
}

/** The match as that side sees it, without anything about the other student. */
export async function readAnswer(
  db: D1Database,
  { matchId, side }: { matchId: string; side: Side },
  open: boolean,
  now: number
) {
  const row = await db
    .prepare(
      `SELECT s.id AS student_id, s.blocked_at, mine.status AS request_status,
         m.status, m.assumed, m.asked_at, m.closed_at,
         mine.have_code AS give_code, mine.have_index AS give_index,
         theirs.have_code AS get_code, theirs.have_index AS get_index
       FROM matches m
       JOIN requests mine ON mine.id =
         CASE ?2 WHEN 'a' THEN m.a_request ELSE m.b_request END
       JOIN requests theirs ON theirs.id =
         CASE ?2 WHEN 'a' THEN m.b_request ELSE m.a_request END
       JOIN students s ON s.id = mine.student_id
       WHERE m.id = ?1`
    )
    .bind(matchId, side)
    .first<{
      student_id: string
      blocked_at: number | null
      request_status: RequestStatus
      status: MatchStatus
      assumed: number
      asked_at: number | null
      closed_at: number | null
      give_code: string
      give_index: string
      get_code: string
      get_index: string
    }>()
  if (!row) return null
  const answer: SwapAnswer = {
    give: { code: row.give_code, index: row.give_index },
    get: { code: row.get_code, index: row.get_index },
    status: row.status,
    assumed: !!row.assumed,
    asking: row.status === "accepted" && row.asked_at !== null,
    canUndo: open && canUndo(row, now)
  }
  return { studentId: row.student_id, blockedAt: row.blocked_at, answer }
}
