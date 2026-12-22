import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import { swapSecret } from "@/lib/server/swap/auth"
import { SwapHttpError } from "@/lib/server/swap/errors"
import { reply, studentMutation } from "@/lib/server/swap/http"
import { readMe } from "@/lib/server/swap/me"
import { finishTelegram, saveTelegram } from "@/lib/server/swap/telegram"

export const prerender = false

/**
 * Posted by the page Telegram returns to, not opened by Telegram itself: the
 * session cookie is strict, so it only comes with requests from this site.
 */
export const POST: APIRoute = ({ request }) =>
  studentMutation(
    request,
    { anyConsent: true, log: () => ["telegram_connected"] },
    async ({ db, body, student, swap, now }) => {
      const secret = swapSecret(env)
      if (!secret) throw new SwapHttpError(503, "Telegram is not set up yet.")
      const account = await finishTelegram(
        env,
        request,
        secret,
        student.id,
        body,
        now
      )
      await saveTelegram(db, student.id, account)
      return reply(
        await readMe(db, { ...student, telegram: account.username }, swap, now)
      )
    }
  )
