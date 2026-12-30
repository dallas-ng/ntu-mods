import { MODULE_CODE_INPUT } from "@/lib/module-code"
import { INDEX_INPUT } from "@/lib/swap/share"
import { choiceNumber } from "@/lib/swap/choices"
import {
  DAY_MS,
  MAX_CHOICES,
  MAX_LIVE_REQUESTS,
  MAX_WANTS,
  SWAP_LIMITS
} from "@/lib/swap/config"
import type { IndexRef, WantRef } from "@/lib/swap/types"

import { readOffered } from "./course"
import { orConflict, SwapHttpError } from "./errors"
import { touchStats } from "./outbox"
import { CHOICE, LIVE_REQUEST, MY_ACCEPT, SIDES } from "./sql"

/** A student's requests. */

export function parseRef(value: unknown): IndexRef {
  const { code, index } = (value ?? {}) as Partial<IndexRef>
  if (
    typeof code !== "string" ||
    typeof index !== "string" ||
    !MODULE_CODE_INPUT.test(code) ||
    !INDEX_INPUT.test(index)
  )
    throw new SwapHttpError(400, "Choose a module and an index.")
  return { code, index }
}

/**
 * What someone asks for, favourite first. Choices are numbered from 1 with no
 * gaps, whatever was sent.
 */
export function parseWants(value: unknown): Required<WantRef>[] {
  if (!Array.isArray(value) || !value.length || value.length > MAX_WANTS)
    throw new SwapHttpError(400, `Choose 1 to ${MAX_WANTS} indexes you want.`)
  const wants = value.map((item, i) => ({
    ...parseRef(item),
    sent: choiceNumber(item as WantRef, i),
    any: (item as WantRef).any === true
  }))
  if (new Set(wants.map((w) => `${w.code} ${w.index}`)).size !== wants.length)
    throw new SwapHttpError(400, "Each index you want must be different.")
  const order = [...new Set(wants.map(({ sent }) => sent))]
  if (order.length > MAX_CHOICES)
    throw new SwapHttpError(
      400,
      `Pick at most ${MAX_CHOICES} times or indexes.`
    )
  return wants
    .map(({ code, index, sent, any }) => ({
      code,
      index,
      choice: order.indexOf(sent) + 1,
      any
    }))
    .sort((a, b) => a.choice - b.choice)
}

/** All of them must be this module's indexes this semester. */
async function assertExist(code: string, refs: IndexRef[]) {
  if (
    !(await readOffered(
      code,
      refs.map(({ index }) => index)
    ))
  )
    throw new SwapHttpError(400, "That index is not offered this semester.")
}

/**
 * Nothing new while the student owes us an answer about a match. The + keeps
 * SQLite off the status index, which would read everyone's live matches.
 */
async function assertAnswered(db: D1Database, studentId: string, now: number) {
  const owed = await db
    .prepare(
      `SELECT m.status FROM matches m ${SIDES}
       WHERE mine.student_id = ?1 AND (
         (+m.status = 'accepted' AND m.asked_at IS NOT NULL) OR
         (+m.status = 'proposed' AND m.expires_at > ?2 AND ${MY_ACCEPT} IS NULL))
       ORDER BY m.status LIMIT 1`
    )
    .bind(studentId, now)
    .first<{ status: string }>()
  if (owed)
    throw new SwapHttpError(
      409,
      owed.status === "accepted"
        ? "Tell us how your last match went first."
        : "You have a match waiting. Accept or decline it first."
    )
}

/**
 * A module's vacancies now. Stored with a want, so a change the job's cursor
 * has already passed is not lost.
 */
async function readCounts(data: D1Database, sem: string, code: string) {
  const latest = await data
    .prepare("SELECT data FROM vacancy_latest WHERE sem = ?1 AND code = ?2")
    .bind(sem, code)
    .first<{ data: string }>()
    .catch(() => null)
  try {
    if (latest)
      return JSON.parse(latest.data) as Record<string, [number, number]>
  } catch {
    // An unreadable reading is the same as none.
  }
  return {}
}

/** An index and its part in a request, as the statements below read it. */
const entry = (index: string, held: boolean) => ({
  index,
  offered: held ? 1 : 0,
  wanted: held ? 0 : 1
})

/**
 * Adds wants (?2) to a live request (?1) after the ones it has, all or none.
 * The caps are part of the insert, so they hold under concurrency.
 */
async function insertWants(
  db: D1Database,
  data: D1Database,
  { id, sem, code }: { id: string; sem: string; code: string },
  wants: Required<WantRef>[]
) {
  const added = Math.max(...wants.map(({ choice }) => choice))
  const counts = await readCounts(data, sem, code)
  return db
    .prepare(
      `INSERT INTO request_wants (request_id, rank, code, index_key, last_vacancies, choice, any_time)
       SELECT r.id, j.key + 1 +
           (SELECT coalesce(MAX(rank), 0) FROM request_wants WHERE request_id = r.id),
         r.have_code, json_extract(j.value, '$.index'), json_extract(j.value, '$.vacancies'),
         json_extract(j.value, '$.choice') +
           (SELECT coalesce(MAX(${CHOICE}), 0) FROM request_wants w WHERE w.request_id = r.id),
         json_extract(j.value, '$.any')
       FROM requests r, json_each(?2) j
       WHERE r.id = ?1 AND r.${LIVE_REQUEST}
         AND (SELECT COUNT(*) FROM request_wants WHERE request_id = r.id) <= ${MAX_WANTS - wants.length}
         AND (SELECT coalesce(MAX(${CHOICE}), 0) FROM request_wants w WHERE w.request_id = r.id)
           <= ${MAX_CHOICES - added}`
    )
    .bind(
      id,
      JSON.stringify(
        wants.map(({ index, choice, any }) => ({
          index,
          choice,
          any: any ? 1 : 0,
          vacancies: counts[index]?.[0] ?? null
        }))
      )
    )
}

/** Counts indexes on the board when `guard` holds, which can use ?1 and ?2. */
const countIndexes = (
  db: D1Database,
  { id, sem, code }: { id: string; sem: string; code: string },
  entries: ReturnType<typeof entry>[],
  guard: string,
  now: number
) =>
  db
    .prepare(
      `INSERT INTO index_stats (sem, code, index_key, offered, wanted, updated_at)
       SELECT ?3, ?4, json_extract(value, '$.index'), json_extract(value, '$.offered'),
         json_extract(value, '$.wanted'), ?5
       FROM json_each(?2) WHERE ${guard}
       ON CONFLICT (sem, code, index_key) DO UPDATE SET
         offered = offered + excluded.offered, wanted = wanted + excluded.wanted,
         updated_at = excluded.updated_at`
    )
    .bind(id, JSON.stringify(entries), sem, code, now)

export async function postRequest(
  { db, data }: { db: D1Database; data: D1Database },
  studentId: string,
  sem: string,
  body: { have?: unknown; wants?: unknown; replace?: unknown },
  now: number
) {
  const have = parseRef(body.have)
  const wants = parseWants(body.wants)
  // STARS only swaps two indexes of one module.
  if (wants.some((want) => want.code !== have.code))
    throw new SwapHttpError(
      400,
      "You can only swap for another index of the same module."
    )
  if (wants.some((want) => want.index === have.index))
    throw new SwapHttpError(
      400,
      "You already have one of the indexes you want."
    )
  await assertAnswered(db, studentId, now)
  await assertExist(have.code, [have, ...wants])
  const today = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM requests WHERE student_id = ?1 AND created_at > ?2"
    )
    .bind(studentId, now - DAY_MS)
    .first<{ n: number }>()
  if ((today?.n ?? 0) >= SWAP_LIMITS.requestsPerDay)
    throw new SwapHttpError(
      429,
      "You have posted too many requests today. Try again tomorrow."
    )

  const id = crypto.randomUUID()
  const request = { id, sem, code: have.code }
  const results = await orConflict(
    db.batch([
      // The request this one takes the place of. If it has just been matched it
      // stays, and the insert below then fails on the live index.
      db
        .prepare(
          `UPDATE requests SET status = 'cancelled', updated_at = ?1
           WHERE id = ?2 AND student_id = ?3 AND sem = ?4 AND have_code = ?5
             AND status IN ('open','stale')`
        )
        .bind(
          now,
          typeof body.replace === "string" ? body.replace : "",
          studentId,
          sem,
          have.code
        ),
      // The cap is part of the insert, so it holds under concurrency.
      db
        .prepare(
          `INSERT INTO requests (id, student_id, sem, have_code, have_index, status, created_at, updated_at)
           SELECT ?1, ?2, ?3, ?4, ?5, 'open', ?6, ?6
           WHERE (SELECT COUNT(*) FROM requests WHERE student_id = ?2 AND sem = ?3
             AND ${LIVE_REQUEST}) < ${MAX_LIVE_REQUESTS}`
        )
        .bind(id, studentId, sem, have.code, have.index, now),
      await insertWants(db, data, request, wants),
      countIndexes(
        db,
        request,
        [
          entry(have.index, true),
          ...wants.map(({ index }) => entry(index, false))
        ],
        "EXISTS (SELECT 1 FROM requests WHERE id = ?1)",
        now
      )
    ]),
    body.replace
      ? `Your ${have.code} request cannot be changed any more. It may have just been matched, so check My swaps.`
      : `You already have a request for ${have.code}. A module can have one at a time.`
  )
  if (!results[1].meta?.changes)
    throw new SwapHttpError(
      409,
      `You can have at most ${MAX_LIVE_REQUESTS} requests at once.`
    )
}

export async function changeRequest(
  db: D1Database,
  studentId: string,
  id: string,
  action: unknown,
  now: number
) {
  if (action !== "cancel" && action !== "reopen")
    throw new SwapHttpError(400, "Unknown action.")
  if (action === "reopen") await assertAnswered(db, studentId, now)
  const [status, from] =
    action === "cancel"
      ? ["cancelled", "('open','stale')"]
      : ["open", "('stale')"]
  const results = await db.batch([
    db
      .prepare(
        `UPDATE requests SET status = ?1, updated_at = ?2
         WHERE id = ?3 AND student_id = ?4 AND status IN ${from}`
      )
      .bind(status, now, id, studentId),
    touchStats(
      db,
      "SELECT id FROM requests WHERE id = ?2 AND student_id = ?3",
      now,
      id,
      studentId
    )
  ])
  if (results[0].meta?.changes) return
  const current = await db
    .prepare("SELECT status FROM requests WHERE id = ?1 AND student_id = ?2")
    .bind(id, studentId)
    .first<{ status: string }>()
  if (!current) throw new SwapHttpError(404, "That request was not found.")
  throw new SwapHttpError(
    409,
    action === "reopen"
      ? "Only a paused request can be reopened."
      : current.status === "matched"
        ? "This request has a match. Answer the match first."
        : "This request is already closed."
  )
}

/**
 * Adds last choices to a live request, since a module can have only one. A
 * paused request reopens: they are asking for a swap again. A matched one stays
 * matched, and looks for them if that swap does not happen.
 */
export async function addWants(
  { db, data }: { db: D1Database; data: D1Database },
  studentId: string,
  sem: string,
  id: string,
  value: unknown,
  now: number
) {
  const wants = parseWants(value)
  await assertAnswered(db, studentId, now)
  const request = await db
    .prepare(
      `SELECT status, have_code, have_index FROM requests
       WHERE id = ?1 AND student_id = ?2 AND sem = ?3`
    )
    .bind(id, studentId, sem)
    .first<{ status: string; have_code: string; have_index: string }>()
  if (!request) throw new SwapHttpError(404, "That request was not found.")
  if (!["open", "stale", "matched"].includes(request.status))
    throw new SwapHttpError(409, "This request can no longer be changed.")
  const code = request.have_code
  if (wants.some((w) => w.code !== code || w.index === request.have_index))
    throw new SwapHttpError(400, "Choose another index of the same module.")
  await assertExist(code, wants)

  const target = { id, sem, code }
  const entries = wants.map(({ index }) => entry(index, false))
  // True only once every one of them is in.
  const added = `(SELECT COUNT(*) FROM request_wants WHERE request_id = ?1
    AND index_key IN (SELECT json_extract(value, '$.index') FROM json_each(?2))) = ${wants.length}`
  const results = await orConflict(
    db.batch([
      await insertWants(db, data, target, wants),
      db
        .prepare(
          `UPDATE requests SET updated_at = ?3,
             status = CASE status WHEN 'matched' THEN 'matched' ELSE 'open' END
           WHERE id = ?1 AND ${LIVE_REQUEST} AND ${added}`
        )
        .bind(id, JSON.stringify(entries), now),
      countIndexes(db, target, entries, added, now),
      touchStats(db, "?2", now, id)
    ]),
    "Your request already has that index."
  )
  if (!results[0].meta?.changes)
    throw new SwapHttpError(
      409,
      `A request can want at most ${MAX_WANTS} indexes, in ${MAX_CHOICES} choices.`
    )
}
