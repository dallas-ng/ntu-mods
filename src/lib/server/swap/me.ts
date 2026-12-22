import { CONSENT_VERSION } from "@/lib/swap/config"
import { isSwapOpen } from "@/lib/swap/phase"
import type {
  IndexRef,
  MatchStatus,
  MyMatch,
  MyRequest,
  RequestStatus,
  SwapMe
} from "@/lib/swap/types"

import { swapSecret, type Student } from "./auth"
import { canUndo } from "./matches"
import { idleCutoff, type CurrentSwap } from "./semester"

/**
 * Whether a code can be sent and used. Once add/drop ends sign-in stays, so
 * students can see and delete what we hold.
 */
export function signInReady(env: WorkerEnv, swap: CurrentSwap): boolean {
  if (!env.SWAPS_DB || !swapSecret(env) || env.INDEX_SWAP_DISABLED) return false
  if (!isSwapOpen(swap.phase) && swap.phase !== "ended") return false
  if (import.meta.env.DEV) return true
  return !!(
    env.SWAP_EMAIL &&
    env.TURNSTILE_SECRET_KEY &&
    env.TURNSTILE_SITE_KEY
  )
}

export const signedOut = (env: WorkerEnv, swap: CurrentSwap): SwapMe => ({
  signedIn: false,
  signInReady: signInReady(env, swap),
  turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? null
})

interface RequestRow {
  id: string
  have_code: string
  have_index: string
  status: RequestStatus
  created_at: number
  updated_at: number
}
interface MatchRow {
  id: string
  status: MatchStatus
  request_id: string
  is_a: number
  a_accept_at: number | null
  b_accept_at: number | null
  created_at: number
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
}
interface WatchRow {
  code: string
  index_key: string
  created_at: number
  notified_at: number | null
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
        `SELECT id, have_code, have_index, status, created_at, updated_at
         FROM requests WHERE student_id = ?1 ORDER BY created_at DESC, id`
      )
      .bind(student.id),
    db
      .prepare(
        `SELECT w.request_id, w.code, w.index_key FROM request_wants w
         JOIN requests r ON r.id = w.request_id
         WHERE r.student_id = ?1 ORDER BY w.request_id, w.rank`
      )
      .bind(student.id),
    // The other side's contact is only read while both have accepted.
    db
      .prepare(
        `SELECT m.id, m.status, mine.id AS request_id, mine.id = m.a_request AS is_a,
           m.a_accept_at, m.b_accept_at, m.created_at, m.expires_at, m.closed_at,
           m.asked_at, m.assumed, mine.status AS request_status,
           mine.have_code AS give_code, mine.have_index AS give_index,
           theirs.have_code AS get_code, theirs.have_index AS get_index,
           CASE WHEN m.status = 'accepted' THEN them.email END AS email,
           CASE WHEN m.status = 'accepted' THEN them.name END AS name
         FROM requests mine
         JOIN matches m ON m.a_request = mine.id OR m.b_request = mine.id
         JOIN requests theirs ON theirs.id =
           CASE WHEN mine.id = m.a_request THEN m.b_request ELSE m.a_request END
         JOIN students them ON them.id = theirs.student_id
         WHERE mine.student_id = ?1 ORDER BY m.created_at DESC, m.id`
      )
      .bind(student.id),
    db
      .prepare(
        `SELECT code, index_key, created_at, notified_at FROM watches
         WHERE student_id = ?1 ORDER BY created_at, code, index_key`
      )
      .bind(student.id)
  ])
  const rows = <T>(i: number) => (results[i].results ?? []) as T[]

  const wants = new Map<string, IndexRef[]>()
  for (const want of rows<{
    request_id: string
    code: string
    index_key: string
  }>(1)) {
    const list = wants.get(want.request_id) ?? []
    list.push({ code: want.code, index: want.index_key })
    wants.set(want.request_id, list)
  }

  const me: SwapMe = {
    signedIn: true,
    onboarded: student.consent_version === CONSENT_VERSION,
    email: student.email,
    name: student.name,
    autoAccept: !!student.auto_accept,
    autoAcceptPaused:
      !!student.auto_accept &&
      phase === "matching" &&
      !!window &&
      (!!student.auto_hold ||
        (student.active_at ?? 0) <= idleCutoff(window.matchingOpensAt, now)),
    expiresAt: student.expires_at,
    requests: rows<RequestRow>(0).map((r): MyRequest => ({
      id: r.id,
      have: { code: r.have_code, index: r.have_index },
      wants: wants.get(r.id) ?? [],
      status: r.status,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    })),
    matches: rows<MatchRow>(2).map((m): MyMatch => ({
      id: m.id,
      requestId: m.request_id,
      status: m.status,
      give: { code: m.give_code, index: m.give_index },
      get: { code: m.get_code, index: m.get_index },
      iAccepted: (m.is_a ? m.a_accept_at : m.b_accept_at) !== null,
      theyAccepted: (m.is_a ? m.b_accept_at : m.a_accept_at) !== null,
      createdAt: m.created_at,
      expiresAt: m.expires_at,
      closedAt: m.closed_at,
      asking: m.status === "accepted" && m.asked_at !== null,
      assumed: !!m.assumed,
      canUndo: isSwapOpen(phase) && canUndo(m, now),
      contact: m.email ? { email: m.email, name: m.name } : null
    })),
    watches: rows<WatchRow>(3).map((w) => ({
      code: w.code,
      index: w.index_key,
      createdAt: w.created_at,
      sentAt: w.notified_at
    }))
  }
  return me
}
