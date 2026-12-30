import type { APIRoute } from "astro"

import { studentMutation } from "@/lib/server/swap/http"
import { actOnMatch } from "@/lib/server/swap/matches"

export const prerender = false

export const POST: APIRoute = ({ request, params }) =>
  studentMutation(
    request,
    // A swap done near the end can still be confirmed or reported afterwards.
    {
      open: (body) =>
        body.action === "accept" ||
        body.action === "decline" ||
        body.action === "undo",
      log: ({ action, reason }) => [
        "match_answered",
        {
          match: params.id,
          action,
          ...(action === "report" && { reason }),
          source: "page"
        }
      ]
    },
    ({ db, body, student, now, swap }) =>
      actOnMatch(db, student.id, params.id!, body, swap.window, now)
  )
