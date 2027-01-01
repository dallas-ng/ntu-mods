import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import { endSession, sessionCookie } from "@/lib/server/swap/auth"
import { mutation, reply } from "@/lib/server/swap/http"
import { signedOut } from "@/lib/server/swap/me"

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  mutation(request, { allowDisabled: true }, async ({ db, swap, now }) => {
    await endSession(db, request, now)
    return reply(signedOut(env, swap, now), 200, {
      "Set-Cookie": sessionCookie(request, "")
    })
  })
