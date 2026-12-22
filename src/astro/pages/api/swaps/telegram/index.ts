import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import { swapSecret } from "@/lib/server/swap/auth"
import { SwapHttpError } from "@/lib/server/swap/errors"
import { reply, studentMutation } from "@/lib/server/swap/http"
import { readMe } from "@/lib/server/swap/me"
import {
  saveTelegram,
  startTelegram,
  telegramReady
} from "@/lib/server/swap/telegram"

export const prerender = false

/** Where to send them to prove their account. Offered while they set up. */
export const POST: APIRoute = ({ request }) =>
  studentMutation(
    request,
    { anyConsent: true, log: () => ["telegram_started"] },
    async ({ student, now }) => {
      const secret = swapSecret(env)
      if (!secret || !telegramReady(env))
        throw new SwapHttpError(503, "Telegram is not set up yet.")
      return reply({
        url: await startTelegram(env, request, secret, student.id, now)
      })
    }
  )

export const DELETE: APIRoute = ({ request }) =>
  studentMutation(
    request,
    { anyConsent: true, log: () => ["telegram_removed"] },
    async ({ db, student, swap, now }) => {
      await saveTelegram(db, student.id, null)
      return reply(await readMe(db, { ...student, telegram: null }, swap, now))
    }
  )
