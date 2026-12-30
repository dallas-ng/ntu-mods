import type { APIRoute } from "astro"

import { studentMutation } from "@/lib/server/swap/http"
import { parseRef, postRequest } from "@/lib/server/swap/requests"

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  studentMutation(
    request,
    {
      open: true,
      log: ({ have, wants, replace }) => [
        "request_posted",
        {
          have: parseRef(have),
          wants: (wants as unknown[]).map(parseRef),
          replaced: !!replace
        }
      ]
    },
    ({ db, data, body, student, swap, now }) =>
      postRequest({ db, data }, student.id, swap.sem!, body, now)
  )
