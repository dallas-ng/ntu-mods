import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import { readSession, sessionCookie } from "@/lib/server/swap/auth"
import { SwapHttpError } from "@/lib/server/swap/errors"
import { read, reply, studentMutation } from "@/lib/server/swap/http"
import { readMe, signedOut } from "@/lib/server/swap/me"
import { deleteStudents } from "@/lib/server/swap/release"
import { currentSwap, isMissingTable } from "@/lib/server/swap/semester"
import { CONSENT_VERSION, parseName } from "@/lib/swap/config"

export const prerender = false

export const GET: APIRoute = ({ request }) =>
  read(request, async () => {
    const now = Date.now()
    const swap = await currentSwap(env.DB, now)
    const db = env.SWAPS_DB
    try {
      const student = db ? await readSession(db, request, now) : null
      if (db && student) return reply(await readMe(db, student, swap, now))
    } catch (error) {
      if (!isMissingTable(error)) throw error
      return reply({ ...signedOut(env, swap), signInReady: false })
    }
    return reply(signedOut(env, swap))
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
    async ({ db, body, student, swap, now }) => {
      const name = parseName(body.name)
      if (name === undefined)
        throw new SwapHttpError(
          400,
          "Use letters only in your name, up to 40 characters."
        )
      if (typeof body.autoAccept !== "boolean")
        throw new SwapHttpError(400, "Say whether to accept matches for you.")
      const current = student.consent_version === CONSENT_VERSION
      if (!current && body.consent !== true)
        throw new SwapHttpError(400, "Agree to the terms to continue.")
      await db
        .prepare(
          `UPDATE students SET name = ?1, auto_accept = ?2, consent_version = ?3,
             consent_at = CASE WHEN consent_version IS ?3 THEN consent_at ELSE ?4 END
           WHERE id = ?5`
        )
        .bind(name, body.autoAccept ? 1 : 0, CONSENT_VERSION, now, student.id)
        .run()
      return reply(
        await readMe(
          db,
          {
            ...student,
            name,
            auto_accept: body.autoAccept ? 1 : 0,
            consent_version: CONSENT_VERSION
          },
          swap,
          now
        )
      )
    }
  )

export const DELETE: APIRoute = ({ request }) =>
  studentMutation(
    request,
    { anyConsent: true, anyBlocked: true, log: () => ["account_deleted"] },
    async ({ db, student, swap, now }) => {
      await deleteStudents(db, [student.id], now, student)
      return reply(signedOut(env, swap), 200, {
        "Set-Cookie": sessionCookie(request, "")
      })
    }
  )
