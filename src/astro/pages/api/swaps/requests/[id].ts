import type { APIRoute } from "astro"

import { reply, studentMutation } from "@/lib/server/swap/http"
import { readMe } from "@/lib/server/swap/me"
import { addWants, changeRequest, parseRef } from "@/lib/server/swap/requests"

export const prerender = false

export const POST: APIRoute = ({ request, params }) =>
  studentMutation(
    request,
    {
      open: (body) => body.action !== "cancel",
      log: ({ action, wants }) => [
        "request_changed",
        {
          request: params.id,
          action,
          ...(action === "add" && { wants: (wants as unknown[]).map(parseRef) })
        }
      ]
    },
    async ({ db, data, body, student, now, swap }) => {
      const id = params.id!
      if (body.action === "add")
        await addWants({ db, data }, student.id, swap.sem!, id, body.wants, now)
      else await changeRequest(db, student.id, id, body.action, now)
      return reply(await readMe(db, student, swap, now))
    }
  )
