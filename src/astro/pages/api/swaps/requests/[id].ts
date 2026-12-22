import type { APIRoute } from "astro"

import { reply, studentMutation } from "@/lib/server/swap/http"
import { readMe } from "@/lib/server/swap/me"
import { changeRequest } from "@/lib/server/swap/requests"

export const prerender = false

export const POST: APIRoute = ({ request, params }) =>
  studentMutation(
    request,
    { open: (body) => body.action !== "cancel" },
    async ({ db, body, student, now, swap }) => {
      await changeRequest(db, student.id, params.id!, body.action, now)
      return reply(await readMe(db, student, swap, now))
    }
  )
