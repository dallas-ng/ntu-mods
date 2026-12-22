import { MAX_LIVE_REQUESTS, MAX_WANTS, MAX_WATCHES } from "@/lib/swap/config"
import type { IndexRef } from "@/lib/swap/types"

import { SwapHttpError } from "./errors"
import { touchStats } from "./outbox"

/** A student's requests and watches. */

const CODE = /^[A-Z0-9]{2,12}$/
const INDEX = /^[A-Z0-9]{1,10}$/
const LIVE = "('open','matched','stale')"

export function parseRef(value: unknown): IndexRef {
  const { code, index } = (value ?? {}) as Partial<IndexRef>
  if (
    typeof code !== "string" ||
    typeof index !== "string" ||
    !CODE.test(code) ||
    !INDEX.test(index)
  )
    throw new SwapHttpError(400, "Choose a module and an index.")
  return { code, index }
}

/** All of them must be class indexes of this semester. */
async function assertExist(data: D1Database, sem: string, refs: IndexRef[]) {
  const row = await data
    .prepare(
      `SELECT COUNT(*) AS n FROM json_each(?2) j WHERE EXISTS
       (SELECT 1 FROM class_indexes c WHERE c.sem = ?1
        AND c.code = json_extract(j.value, '$.code')
        AND c.index_key = json_extract(j.value, '$.index'))`
    )
    .bind(sem, JSON.stringify(refs))
    .first<{ n: number }>()
  if (row?.n !== refs.length)
    throw new SwapHttpError(400, "That index is not offered this semester.")
}

/** Nothing new while the student owes us an answer about a match. */
async function assertAnswered(db: D1Database, studentId: string, now: number) {
  const owed = await db
    .prepare(
      `SELECT m.status FROM requests r
       JOIN matches m ON r.id IN (m.a_request, m.b_request)
       WHERE r.student_id = ?1 AND (
         (m.status = 'accepted' AND m.asked_at IS NOT NULL) OR
         (m.status = 'proposed' AND m.expires_at > ?2 AND
           CASE WHEN r.id = m.a_request THEN m.a_accept_at ELSE m.b_accept_at END
           IS NULL))
       ORDER BY m.status LIMIT 1`
    )
    .bind(studentId, now)
    .first<{ status: string }>()
  if (owed)
    throw new SwapHttpError(
      409,
      owed.status === "accepted"
        ? "Tell us if you swapped first."
        : "Answer your match first."
    )
}

export async function postRequest(
  { db, data }: { db: D1Database; data: D1Database },
  studentId: string,
  sem: string,
  body: { have?: unknown; wants?: unknown },
  now: number
) {
  const have = parseRef(body.have)
  if (
    !Array.isArray(body.wants) ||
    !body.wants.length ||
    body.wants.length > MAX_WANTS
  )
    throw new SwapHttpError(400, `Choose 1 to ${MAX_WANTS} indexes you want.`)
  const wants = body.wants.map(parseRef)
  // STARS only swaps two indexes of one module.
  if (wants.some((want) => want.code !== have.code))
    throw new SwapHttpError(
      400,
      "You can only swap for another index of the same module."
    )
  const keys = new Set(wants.map((w) => `${w.code} ${w.index}`))
  if (keys.size !== wants.length || keys.has(`${have.code} ${have.index}`))
    throw new SwapHttpError(
      400,
      "Each index you want must be different, and not the one you hold."
    )
  await assertAnswered(db, studentId, now)
  await assertExist(data, sem, [have, ...wants])

  const id = crypto.randomUUID()
  const made = "EXISTS (SELECT 1 FROM requests WHERE id = ?1)"
  const stats = `ON CONFLICT (sem, code, index_key) DO UPDATE SET
    offered = offered + excluded.offered, wanted = wanted + excluded.wanted,
    updated_at = excluded.updated_at`
  let results
  try {
    results = await db.batch([
      // The cap is part of the insert, so it holds under concurrency.
      db
        .prepare(
          `INSERT INTO requests (id, student_id, sem, have_code, have_index, status, created_at, updated_at)
           SELECT ?1, ?2, ?3, ?4, ?5, 'open', ?6, ?6
           WHERE (SELECT COUNT(*) FROM requests WHERE student_id = ?2 AND sem = ?3
             AND status IN ${LIVE}) < ${MAX_LIVE_REQUESTS}`
        )
        .bind(id, studentId, sem, have.code, have.index, now),
      db
        .prepare(
          `INSERT INTO request_wants (request_id, rank, code, index_key)
           SELECT ?1, key + 1, json_extract(value, '$.code'), json_extract(value, '$.index')
           FROM json_each(?2) WHERE ${made}`
        )
        .bind(id, JSON.stringify(wants)),
      db
        .prepare(
          `INSERT INTO index_stats (sem, code, index_key, offered, wanted, updated_at)
           SELECT ?2, ?3, ?4, 1, 0, ?5 WHERE ${made} ${stats}`
        )
        .bind(id, sem, have.code, have.index, now),
      db
        .prepare(
          `INSERT INTO index_stats (sem, code, index_key, offered, wanted, updated_at)
           SELECT ?2, json_extract(value, '$.code'), json_extract(value, '$.index'), 0, 1, ?3
           FROM json_each(?4) WHERE ${made} ${stats}`
        )
        .bind(id, sem, now, JSON.stringify(wants))
    ])
  } catch (error) {
    if (String(error).includes("UNIQUE constraint failed"))
      throw new SwapHttpError(409, "You already have a request for that index.")
    throw error
  }
  if (!results[0].meta?.changes)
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

export async function setWatch(
  { db, data }: { db: D1Database; data: D1Database },
  studentId: string,
  sem: string,
  body: { code?: unknown; index?: unknown; on?: unknown },
  now: number
) {
  const { code, index } = parseRef(body)
  if (typeof body.on !== "boolean")
    throw new SwapHttpError(400, "Say whether to watch this index.")
  if (!body.on) {
    await db
      .prepare(
        "DELETE FROM watches WHERE student_id = ?1 AND sem = ?2 AND code = ?3 AND index_key = ?4"
      )
      .bind(studentId, sem, code, index)
      .run()
    return
  }
  await assertExist(data, sem, [{ code, index }])
  // Stored now, so a change the job's cursor has already passed is not lost.
  const latest = await data
    .prepare("SELECT data FROM vacancy_latest WHERE sem = ?1 AND code = ?2")
    .bind(sem, code)
    .first<{ data: string }>()
  let vacancies: number | null = null
  try {
    vacancies = latest ? (JSON.parse(latest.data)[index]?.[0] ?? null) : null
  } catch {
    // An unreadable reading is the same as none.
  }
  const { meta } = await db
    .prepare(
      `INSERT INTO watches (student_id, sem, code, index_key, created_at, last_vacancies)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6
       WHERE (SELECT COUNT(*) FROM watches WHERE student_id = ?1 AND sem = ?2
         AND notified_at IS NULL) < ${MAX_WATCHES}
       ON CONFLICT DO UPDATE SET notified_at = NULL,
         last_vacancies = excluded.last_vacancies
       WHERE notified_at IS NOT NULL`
    )
    .bind(studentId, sem, code, index, now, vacancies)
    .run()
  if (meta.changes) return
  const exists = await db
    .prepare(
      "SELECT 1 AS n FROM watches WHERE student_id = ?1 AND sem = ?2 AND code = ?3 AND index_key = ?4 AND notified_at IS NULL"
    )
    .bind(studentId, sem, code, index)
    .first()
  if (!exists)
    throw new SwapHttpError(
      409,
      `You can watch at most ${MAX_WATCHES} indexes.`
    )
}
