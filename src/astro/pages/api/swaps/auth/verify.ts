import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import {
  readSession,
  redeemChallenge,
  sessionCookie,
  signIn,
  swapSecret
} from "@/lib/server/swap/auth"
import { SwapHttpError } from "@/lib/server/swap/errors"
import { mutation, reply } from "@/lib/server/swap/http"
import { readMe, signInReady } from "@/lib/server/swap/me"

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  mutation(
    request,
    { limiter: "SWAP_AUTH_LIMITER" },
    async ({ db, body, swap, now }) => {
      const secret = swapSecret(env)
      if (!signInReady(env, swap) || !secret || !swap.window)
        throw new SwapHttpError(503, "Sign-in is not ready yet.")
      const { challengeId, code } = body
      if (
        typeof challengeId !== "string" ||
        typeof code !== "string" ||
        !/^\d{6}$/.test(code)
      )
        throw new SwapHttpError(400, "Enter the 6-digit code from the email.")
      const email = await redeemChallenge(db, secret, challengeId, code, now)
      const token = await signIn(db, secret, email, swap.window.purgeAt, now)
      const cookie = sessionCookie(request, token)
      const student = await readSession(
        db,
        new Request(request.url, { headers: { cookie } }),
        now
      )
      if (!student) throw new Error("new session not found")
      return reply(await readMe(db, student, swap, now), 200, {
        "Set-Cookie": cookie
      })
    }
  )
