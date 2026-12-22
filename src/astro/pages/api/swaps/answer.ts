import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import { parseAnswerToken, readAnswer } from "@/lib/server/swap/answer"
import { logActivity } from "@/lib/server/swap/activity"
import { BlockedError, markActive, swapSecret } from "@/lib/server/swap/auth"
import { SwapHttpError } from "@/lib/server/swap/errors"
import { mutation, reply } from "@/lib/server/swap/http"
import { actOnMatch } from "@/lib/server/swap/matches"
import { isSwapOpen } from "@/lib/swap/phase"

export const prerender = false

const ACTIONS: unknown[] = [
  "completed",
  "waiting",
  "failed",
  "no_reply",
  "undo"
]

/** POST only: mail scanners open every link in an email. */
export const POST: APIRoute = ({ request }) =>
  mutation(request, {}, async ({ db, body, swap, now }) => {
    const secret = swapSecret(env)
    if (!secret)
      throw new SwapHttpError(503, "Index Marketplace is not set up yet.")
    const invalid = new SwapHttpError(400, "This link is not valid.")
    const token = await parseAnswerToken(secret, body.token)
    if (!token) throw invalid
    const open = isSwapOpen(swap.phase)
    const found = await readAnswer(db, token, open, now)
    if (!found) throw invalid
    if (found.blockedAt !== null) throw new BlockedError()

    const { action } = body
    if (action === undefined) return reply(found.answer)
    if (!ACTIONS.includes(action))
      throw new SwapHttpError(400, "Unknown action.")
    if (action === "undo" && !open)
      throw new SwapHttpError(409, "Index Marketplace is closed right now.")
    await actOnMatch(
      db,
      found.studentId,
      token.matchId,
      { action },
      swap.window,
      now
    )
    await db.batch([
      markActive(db, found.studentId, now),
      logActivity(
        db,
        found.studentId,
        ["match_answered", { match: token.matchId, action, source: "email" }],
        now
      )
    ])
    const after = await readAnswer(db, token, open, now)
    if (!after) throw invalid
    return reply(after.answer)
  })
