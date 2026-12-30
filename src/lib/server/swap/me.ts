import { env } from "cloudflare:workers"

import { CONSENT_VERSION, DAY_MS, SWAP_LIMITS } from "@/lib/swap/config"
import { isSwapOpen } from "@/lib/swap/phase"
import type {
  MatchStatus,
  MyMatch,
  MyRequest,
  MyWant,
  RequestStatus,
  SignedIn,
  SwapMe
} from "@/lib/swap/types"

import { swapSecret, type Student } from "./auth"
import { canUndo } from "./matches"
import { idleCutoff, type CurrentSwap } from "./semester"
import { CHOICE, MY_ACCEPT, rowsOf, SIDES, THEIR_ACCEPT } from "./sql"
import { contactOf, telegramReady } from "./telegram"

type ContactLimit = SignedIn["contactLimit"]

/**
 * Whether a code can be sent and used. Once add/drop ends sign-in stays, so
 * students can see what we hold, until it is all deleted.
 */
export function signInReady(
  env: WorkerEnv,
  swap: CurrentSwap,
  now: number
): boolean {
  if (!env.SWAPS_DB || !swapSecret(env) || env.INDEX_SWAP_DISABLED) return false
  if (!isSwapOpen(swap.phase) && swap.phase !== "ended") return false
  if (swap.window && now >= swap.window.purgeAt) return false
  if (import.meta.env.DEV) return true
  return !!(env.EMAIL && env.TURNSTILE_SECRET_KEY && env.TURNSTILE_SITE_KEY)
}

export const signedOut = (
  env: WorkerEnv,
  swap: CurrentSwap,
  now: number
): SwapMe => ({
  signedIn: false,
  signInReady: signInReady(env, swap, now),
  turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? null
})

/** Newest first. The matcher keeps to the same limits (job.ts). */
function contactLimit(times: number[], now: number): ContactLimit {
  const { contactsPerDay, contactsPerSemester } = SWAP_LIMITS
  if (times.length >= contactsPerSemester) return { until: null }
  const until = (times[contactsPerDay - 1] ?? 0) + DAY_MS
  return until > now ? { until } : null
}

interface RequestRow {
  id: string
  have_code: string
  have_index: string
  status: RequestStatus
  created_at: number
}
interface MatchRow {
  id: string
  status: MatchStatus
  request_id: string
  my_accept: number | null
  their_accept: number | null
  expires_at: number
  closed_at: number | null
  asked_at: number | null
  assumed: number
  request_status: RequestStatus
  give_code: string
  give_index: string
  get_code: string
  get_index: string
  email: string | null
  name: string | null
  telegram: string | null
}

export async function readMe(
  db: D1Database,
  student: Student,
  { phase, window }: CurrentSwap,
  now: number
) {
  const results = await db.batch([
    db
      .prepare(
        `SELECT id, have_code, have_index, status, created_at
         FROM requests WHERE student_id = ?1 ORDER BY created_at DESC, id`
      )
      .bind(student.id),
    db
      .prepare(
        `SELECT w.request_id, w.code, w.index_key, w.notified_at,
           ${CHOICE} AS choice, w.any_time FROM request_wants w
         JOIN requests r ON r.id = w.request_id
         WHERE r.student_id = ?1 ORDER BY w.request_id, w.rank`
      )
      .bind(student.id),
    // The other side's contact is only read while both have accepted.
    db
      .prepare(
        `SELECT m.id, m.status, mine.id AS request_id,
           ${MY_ACCEPT} AS my_accept, ${THEIR_ACCEPT} AS their_accept, m.expires_at, m.closed_at,
           m.asked_at, m.assumed, mine.status AS request_status,
           mine.have_code AS give_code, mine.have_index AS give_index,
           theirs.have_code AS get_code, theirs.have_index AS get_index,
           CASE WHEN m.status = 'accepted' THEN them.email END AS email,
           CASE WHEN m.status = 'accepted' THEN them.name END AS name,
           CASE WHEN m.status = 'accepted' THEN them.telegram END AS telegram
         FROM matches m ${SIDES}
         JOIN students them ON them.id = theirs.student_id
         WHERE mine.student_id = ?1 ORDER BY m.created_at DESC, m.id`
      )
      .bind(student.id),
    db
      .prepare(
        "SELECT at FROM contact_log WHERE student_id = ?1 AND kind = 'contact' ORDER BY at DESC"
      )
      .bind(student.id)
  ])
  const rows = <T>(i: number) => rowsOf<T>(results[i])

  const wants = new Map<string, MyWant[]>()
  for (const want of rows<{
    request_id: string
    code: string
    index_key: string
    notified_at: number | null
    choice: number
    any_time: number
  }>(1)) {
    const list = wants.get(want.request_id) ?? []
    list.push({
      code: want.code,
      index: want.index_key,
      choice: want.choice,
      any: !!want.any_time,
      vacancyEmailedAt: want.notified_at
    })
    wants.set(want.request_id, list)
  }

  const me: SwapMe = {
    signedIn: true,
    onboarded: student.consent_version === CONSENT_VERSION,
    email: student.email,
    name: student.name,
    telegram: student.telegram,
    telegramReady: telegramReady(env),
    autoAccept: !!student.auto_accept,
    autoAcceptPaused:
      !!student.auto_accept &&
      isSwapOpen(phase) &&
      !!window &&
      (!!student.auto_hold ||
        (student.active_at ?? 0) <= idleCutoff(window.addDropAt, now)),
    contactLimit: contactLimit(
      rows<{ at: number }>(3).map((row) => row.at),
      now
    ),
    expiresAt: student.expires_at,
    requests: rows<RequestRow>(0).map((r): MyRequest => ({
      id: r.id,
      have: { code: r.have_code, index: r.have_index },
      wants: wants.get(r.id) ?? [],
      status: r.status,
      createdAt: r.created_at
    })),
    matches: rows<MatchRow>(2).map((m): MyMatch => ({
      id: m.id,
      requestId: m.request_id,
      status: m.status,
      give: { code: m.give_code, index: m.give_index },
      get: { code: m.get_code, index: m.get_index },
      iAccepted: m.my_accept !== null,
      theyAccepted: m.their_accept !== null,
      expiresAt: m.expires_at,
      closedAt: m.closed_at,
      asking: m.status === "accepted" && m.asked_at !== null,
      assumed: !!m.assumed,
      canUndo: isSwapOpen(phase) && canUndo(m, now),
      contact: m.email ? contactOf({ ...m, email: m.email }) : null
    }))
  }
  return me
}
