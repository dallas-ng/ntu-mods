import type { APIRoute } from "astro"

import { reply, studentMutation } from "@/lib/server/swap/http"
import { readMe } from "@/lib/server/swap/me"
import { postRequest } from "@/lib/server/swap/requests"

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  studentMutation(
    request,
    { open: true },
    async ({ db, data, body, student, swap, now }) => {
      await postRequest({ db, data }, student.id, swap.sem!, body, now)
      return reply(await readMe(db, student, swap, now))
    }
  )
