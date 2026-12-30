import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import { readSession } from "@/lib/server/swap/auth"
import { SwapHttpError } from "@/lib/server/swap/errors"
import { read, reply, studentMutation } from "@/lib/server/swap/http"
import { readMe, signedOut } from "@/lib/server/swap/me"
import { currentSwap } from "@/lib/server/swap/semester"
import { CONSENT_VERSION, parseName } from "@/lib/swap/config"

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  read(request, async () => {
    const now = Date.now()
    const db = env.SWAPS_DB
    const swap = currentSwap(now)
    const student = db && (await readSession(db, request, now))
    return reply(
      // Signed out for a blocked student, whose contacts this would show.
      db && student && student.blocked_at === null
        ? await readMe(db, student, swap, now)
        : signedOut(env, swap, now)
    )
  })

export const POST: APIRoute = ({ request }) =>
  studentMutation(
    request,
    {
      anyConsent: true,
      log: (body, student) => [
        student.consent_version === CONSENT_VERSION
          ? "settings_saved"
          : "set_up",
        {
          auto_accept: body.autoAccept,
          named: !!parseName(body.name),
          telegram: student.telegram !== null
        }
      ]
    },
    async ({ db, body, student, now }) => {
      const name = parseName(body.name)
      if (name === undefined)
        throw new SwapHttpError(
          400,
          "Use letters only in your name, up to 40 characters."
        )
      if (typeof body.autoAccept !== "boolean")
        throw new SwapHttpError(400, "Say whether to accept matches for you.")
      if (student.consent_version !== CONSENT_VERSION && body.consent !== true)
        throw new SwapHttpError(400, "Agree to the terms to continue.")
      const auto_accept = body.autoAccept ? 1 : 0
      await db
        .prepare(
          `UPDATE students SET name = ?1, auto_accept = ?2, consent_version = ?3,
             consent_at = CASE WHEN consent_version IS ?3 THEN consent_at ELSE ?4 END
           WHERE id = ?5`
        )
        .bind(name, auto_accept, CONSENT_VERSION, now, student.id)
        .run()
      return { name, auto_accept, consent_version: CONSENT_VERSION }
    }
  )
