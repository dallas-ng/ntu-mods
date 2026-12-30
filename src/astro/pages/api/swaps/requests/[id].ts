import type { APIRoute } from "astro"

import { studentMutation } from "@/lib/server/swap/http"
import { addWants, changeRequest, parseWants } from "@/lib/server/swap/requests"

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
          ...(action === "add" && { wants: parseWants(wants) })
        }
      ]
    },
    ({ db, data, body, student, now, swap }) => {
      const id = params.id!
      return body.action === "add"
        ? addWants({ db, data }, student.id, swap.sem!, id, body.wants, now)
        : changeRequest(db, student.id, id, body.action, now)
    }
  )
