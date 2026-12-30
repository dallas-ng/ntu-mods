import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import { emailErrorCode, getSender } from "@/lib/server/email/send"
import {
  checkNetwork,
  createChallenge,
  deleteChallenge,
  networkOf,
  swapSecret,
  verifyTurnstile
} from "@/lib/server/swap/auth"
import { addEmails, takeCodeEmail } from "@/lib/server/swap/cap"
import { renderCode } from "@/lib/server/swap/email"
import { SwapHttpError } from "@/lib/server/swap/errors"
import { mutation, reply } from "@/lib/server/swap/http"
import { signInReady } from "@/lib/server/swap/me"
import { parseStudentEmail } from "@/lib/swap/config"

export const prerender = false

export const POST: APIRoute = ({ request }) =>
  mutation(
    request,
    { limiter: "SWAP_AUTH_LIMITER" },
    async ({ db, body, swap, now }) => {
      const secret = swapSecret(env)
      const send = getSender(env, "swap")
      if (!signInReady(env, swap, now) || !secret || !send)
        throw new SwapHttpError(503, "Sign-in is not ready yet.")
      const email = parseStudentEmail(body.email)
      if (!email)
        throw new SwapHttpError(400, "Use your @e.ntu.edu.sg email address.")
      await verifyTurnstile(env, body.turnstileToken)
      const network = await networkOf(secret, request)
      await checkNetwork(db, network, now)
      const { id, code } = await createChallenge(
        db,
        secret,
        email,
        network,
        now
      )
      try {
        if (!(await takeCodeEmail(db, now))) {
          console.warn("[swaps] daily sign-in code limit reached")
          throw new SwapHttpError(
            503,
            "We cannot send more sign-in codes today. Try again tomorrow."
          )
        }
        await send({ to: email, ...renderCode(code) })
      } catch (error) {
        await deleteChallenge(db, id)
        if (error instanceof SwapHttpError) throw error
        const reason = emailErrorCode(error)
        console.error(`[swaps] code email failed: ${reason}`)
        // An earlier email to it bounced, so Cloudflare no longer sends there.
        if (reason === "E_RECIPIENT_SUPPRESSED") {
          // Nothing went out, so it does not use up the day.
          await addEmails(db, now, -1)
          throw new SwapHttpError(
            400,
            "We cannot email this address. Check it for typos."
          )
        }
        throw new SwapHttpError(502, "We could not send the code. Try again.")
      }
      return reply({ challengeId: id })
    }
  )
