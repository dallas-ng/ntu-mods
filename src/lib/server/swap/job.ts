import type { AnalyticsEvent } from "@/lib/analytics-events"
import { createPostHogClient } from "@/lib/posthog-server"
import { CONSENT_VERSION, MATCH_TTL_MS } from "@/lib/swap/config"
import {
  emailErrorCode,
  getSender,
  type SendEmail
} from "@/lib/server/email/send"

import {
  addEmails,
  emailCountKey,
  emailsToday,
  SWAP_EMAIL_DAILY_CAP
} from "./cap"
import { makeAnswerToken } from "./answer"
import { swapSecret } from "./auth"
import { renderDigest, type DigestItem } from "./email"
import { MY_ACCEPT, queueMatch, touchStats, type OutboxKind } from "./outbox"
import { deleteStudents } from "./release"
import {
  currentSwap,
  idleCutoff,
  isMissingTable,
  type CurrentSwap
} from "./semester"

/**
 * The index swap job, run once a minute by the cron trigger in src/worker.ts:
 * expire, match, send email, purge. docs/index-swap.md
 */

const LEASE_MS = 120_000
/** Pairs claimed per batch: one set of statements, whatever the size. */
const CLAIM_CHUNK = 500
const RETRY_MS = 5 * 60_000
const MAX_ATTEMPTS = 3
const STUDENTS_PER_RUN = 200
const SEND_CONCURRENCY = 5
const PURGE_EVERY_MS = 3_600_000
const DAY_MS = 86_400_000

export interface JobDeps {
  /** SWAPS_DB. */
  db: D1Database
  /** DB: course data. */
  data: D1Database
  /** Null when email is not hooked up: items wait in the outbox. */
  send: SendEmail | null
  /** Signs the answer links. Without it they go to the page. */
  secret: string | null
}

export interface JobCounts {
  matched: number
  /** Matches where both sides had auto accept on, so contacts went out. */
  auto_released: number
  /** Proposed matches that ran out of time. */
  expired: number
  /** Accepted matches we asked about. */
  asked: number
  /** Closed as swapped because nobody answered. */
  assumed: number
  emails_sent: number
  emails_failed: number
}

export interface JobResult extends JobCounts {
  /** `unavailable`: the tables are not there yet. */
  status: "done" | "busy" | "unavailable"
  errors: string[]
}

export async function runSwapJob(
  deps: JobDeps,
  now: number
): Promise<JobResult> {
  const { db } = deps
  const result: JobResult = {
    status: "done",
    matched: 0,
    auto_released: 0,
    expired: 0,
    asked: 0,
    assumed: 0,
    emails_sent: 0,
    emails_failed: 0,
    errors: []
  }

  // The expiry doubles as this run's token, as in lib/server/vacancy/sweep.ts.
  const token = String(now + LEASE_MS)
  try {
    const lease = await db
      .prepare(
        `INSERT INTO swap_state (key, value) VALUES ('lease', ?1)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value
         WHERE CAST(swap_state.value AS INTEGER) < ?2`
      )
      .bind(token, now)
      .run()
    if (!lease.meta.changes) return { ...result, status: "busy" }
  } catch (error) {
    if (isMissingTable(error)) return { ...result, status: "unavailable" }
    throw error
  }

  const step = async (name: string, run: () => Promise<void>) => {
    try {
      await run()
    } catch (error) {
      result.errors.push(`${name}: ${String(error)}`)
    }
  }
  try {
    let swap: CurrentSwap | undefined
    await step("semester", async () => {
      swap = await currentSwap(deps.data, now)
    })
    await step("expire", () => expire(db, now, result))
    await step("match", async () => {
      if (swap?.phase === "matching") await match(db, swap, now, result)
    })
    await step("send", () => sendOutbox(deps, now, result))
    await step("purge", () => purge(db, now))
  } finally {
    await db
      .prepare("DELETE FROM swap_state WHERE key = 'lease' AND value = ?1")
      .bind(token)
      .run()
  }
  return result
}

async function expire(db: D1Database, now: number, result: JobResult) {
  const due = "status = 'proposed' AND expires_at <= "
  // Silence counts only once the contact email, which says so, is 48 hours old:
  // email can be capped, failing or off. ?1 is now, ?2 is 48 hours ago.
  const silent = `status = 'accepted' AND asked_at IS NOT NULL
    AND expires_at <= ?1
    AND NOT EXISTS (SELECT 1 FROM requests r JOIN outbox o ON o.dedupe_key =
        'match_accepted:' || matches.id || ':' || r.student_id
      WHERE r.id IN (matches.a_request, matches.b_request)
        AND coalesce(o.sent_at, ?1) > ?2)`
  const emailed = now - 2 * MATCH_TTL_MS
  const sides = (where: (side: "a" | "b") => string) =>
    `SELECT a_request FROM matches WHERE ${where("a")}
     UNION SELECT b_request FROM matches WHERE ${where("b")}`
  const results = await db.batch([
    // Asked and not answered: probably swapped. Before asking, so that one run
    // never does both to a match, however long the job was down.
    touchStats(
      db,
      sides(() => silent),
      now,
      emailed
    ),
    db
      .prepare(
        `UPDATE requests SET status = 'done', updated_at = ?1
         WHERE status = 'matched' AND id IN (${sides(() => silent)})`
      )
      .bind(now, emailed),
    db
      .prepare(
        `UPDATE matches SET status = 'completed', assumed = 1, closed_at = ?1
         WHERE ${silent}`
      )
      .bind(now, emailed),
    db
      .prepare(
        `UPDATE matches SET asked_at = ?1, expires_at = ?2
         WHERE status = 'accepted' AND asked_at IS NULL AND expires_at <= ?1`
      )
      .bind(now, now + MATCH_TTL_MS),
    touchStats(
      db,
      sides(() => `${due}?2`),
      now,
      now
    ),
    // Whoever did not answer waits until they reopen it; the rest go back.
    db
      .prepare(
        `UPDATE requests SET status = 'stale', updated_at = ?1
         WHERE status = 'matched' AND id IN (${sides(
           (side) => `${due}?1 AND ${side}_accept_at IS NULL`
         )})`
      )
      .bind(now),
    db
      .prepare(
        `UPDATE requests SET status = 'open', updated_at = ?1
         WHERE status = 'matched' AND id IN (${sides(() => `${due}?1`)})`
      )
      .bind(now),
    db
      .prepare(
        `UPDATE matches SET status = 'expired', closed_at = ?1 WHERE ${due}?1`
      )
      .bind(now)
  ])
  result.assumed = results[2].meta?.changes ?? 0
  result.asked = results[3].meta?.changes ?? 0
  result.expired = results.at(-1)?.meta?.changes ?? 0
}

export interface Candidate {
  id: string
  student: string
  /** "SC2001 10001". */
  have: string
  /** Favourite first. */
  wants: string[]
  createdAt: number
}

export const pairKey = (a: string, b: string) =>
  a < b ? `${a}|${b}` : `${b}|${a}`

/**
 * Greedy over every mutual pair, best first: lowest rank sum, then the older
 * request, then ids. Each request is used once and a pair in `seen` never
 * again. Walked from the requests rather than built as a list of pairs: two
 * popular indexes make a pair of every holder with every wanter, a million of
 * them for 2,000 requests.
 */
export function pickMatches(
  requests: Candidate[],
  seen: ReadonlySet<string> = new Set()
): [a: string, b: string][] {
  const order = [...requests].sort(
    (x, y) => x.createdAt - y.createdAt || (x.id < y.id ? -1 : 1)
  )
  // "<have>|<want>|<rank>" -> requests holding `have`, oldest first.
  const buckets = new Map<string, { list: Candidate[]; head: number }>()
  let ranks = 0
  for (const request of order) {
    ranks = Math.max(ranks, request.wants.length)
    request.wants.forEach((want, i) => {
      const key = `${request.have}|${want}|${i}`
      const bucket = buckets.get(key) ?? { list: [], head: 0 }
      bucket.list.push(request)
      buckets.set(key, bucket)
    })
  }

  const used = new Set<string>()
  const picked: [string, string][] = []
  const partner = (key: string, mine: Candidate) => {
    const bucket = buckets.get(key)
    if (!bucket) return undefined
    const { list } = bucket
    while (bucket.head < list.length && used.has(list[bucket.head].id))
      bucket.head++
    for (let i = bucket.head; i < list.length; i++) {
      const other = list[i]
      if (
        !used.has(other.id) &&
        other.student !== mine.student &&
        !seen.has(pairKey(mine.id, other.id))
      )
        return other
    }
  }
  // Ranks are 0-based here; `sum` is the two sides' ranks added together.
  for (let sum = 0; sum <= 2 * (ranks - 1); sum++) {
    for (const mine of order) {
      if (used.has(mine.id)) continue
      let best: Candidate | undefined
      for (let i = 0; i < mine.wants.length && i <= sum; i++) {
        const found = partner(`${mine.wants[i]}|${mine.have}|${sum - i}`, mine)
        if (
          found &&
          (!best ||
            found.createdAt < best.createdAt ||
            (found.createdAt === best.createdAt && found.id < best.id))
        )
          best = found
      }
      if (!best) continue
      used.add(mine.id).add(best.id)
      picked.push(mine.id < best.id ? [mine.id, best.id] : [best.id, mine.id])
    }
  }
  return picked
}

// Open requests of students who can be matched, one row per want.
const CANDIDATES_SQL = `
  SELECT r.id, r.student_id AS student, r.have_code || ' ' || r.have_index AS have,
    r.created_at AS createdAt, w.code || ' ' || w.index_key AS want
  FROM requests r
  JOIN students s ON s.id = r.student_id
    AND s.blocked_at IS NULL AND s.consent_version = ?2
  JOIN request_wants w ON w.request_id = r.id
  WHERE r.sem = ?1 AND r.status = 'open'
    AND NOT EXISTS (SELECT 1 FROM requests o
      JOIN matches m ON o.id IN (m.a_request, m.b_request)
      WHERE o.student_id = r.student_id AND m.status = 'accepted'
        AND m.asked_at IS NOT NULL)
  ORDER BY r.id, w.rank`

// Pairs already proposed whose requests are both open again.
const SEEN_SQL = `
  SELECT m.a_request AS a, m.b_request AS b FROM matches m
  JOIN requests x ON x.id = m.a_request AND x.status = 'open'
  JOIN requests y ON y.id = m.b_request AND y.status = 'open'
  WHERE m.sem = ?1`

/**
 * Claims pairs `[matchId, a, b]`. The insert only takes a pair whose requests
 * are both still open, and everything after it follows from the match rows.
 */
export async function claimMatches(
  db: D1Database,
  sem: string,
  claims: [id: string, a: string, b: string][],
  { matchingOpensAt, closesAt }: { matchingOpensAt: number; closesAt: number },
  now: number
) {
  const auto = (s: string) =>
    `(${s}.auto_accept AND NOT ${s}.auto_hold AND coalesce(${s}.active_at, 0) > ?6)`
  const json = JSON.stringify(claims)
  const ids = (n: number) =>
    `(SELECT json_extract(value, '$[0]') FROM json_each(?${n}))`
  const requestsOf = (n: number) =>
    `SELECT a_request FROM matches WHERE id IN ${ids(n)}
     UNION SELECT b_request FROM matches WHERE id IN ${ids(n)}`
  const results = await db.batch([
    db
      .prepare(
        `INSERT OR IGNORE INTO matches (id, sem, a_request, b_request,
           a_accept_at, b_accept_at, status, created_at, expires_at)
         SELECT json_extract(j.value, '$[0]'), ?2, ra.id, rb.id,
           CASE WHEN ${auto("sa")} THEN ?3 END,
           CASE WHEN ${auto("sb")} THEN ?3 END,
           CASE WHEN ${auto("sa")} AND ${auto("sb")} THEN 'accepted' ELSE 'proposed' END,
           ?3,
           CASE WHEN ${auto("sa")} AND ${auto("sb")} THEN ?3 + ?4
             ELSE min(?3 + ?4, ?5) END
         FROM json_each(?1) j
         JOIN requests ra ON ra.id = json_extract(j.value, '$[1]') AND ra.status = 'open'
         JOIN requests rb ON rb.id = json_extract(j.value, '$[2]') AND rb.status = 'open'
         JOIN students sa ON sa.id = ra.student_id
         JOIN students sb ON sb.id = rb.student_id`
      )
      .bind(
        json,
        sem,
        now,
        MATCH_TTL_MS,
        closesAt,
        idleCutoff(matchingOpensAt, now)
      ),
    db
      .prepare(
        `UPDATE requests SET status = 'matched', updated_at = ?2
         WHERE status = 'open' AND id IN (${requestsOf(1)})`
      )
      .bind(json, now),
    queueMatch(
      db,
      "match_proposed",
      now,
      `m.id IN ${ids(3)} AND m.status = 'proposed' AND ${MY_ACCEPT} IS NULL`,
      json
    ),
    queueMatch(
      db,
      "match_accepted",
      now,
      `m.id IN ${ids(3)} AND m.status = 'accepted'`,
      json
    ),
    touchStats(db, requestsOf(2), now, json),
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM matches WHERE id IN ${ids(1)} AND status = 'accepted'`
      )
      .bind(json)
  ])
  return {
    matched: results[0].meta?.changes ?? 0,
    autoReleased: (results[5].results as { n: number }[])[0]?.n ?? 0
  }
}

async function match(
  db: D1Database,
  { sem, window }: CurrentSwap,
  now: number,
  result: JobResult
) {
  if (!sem || !window) return
  const [candidates, previous] = await db.batch([
    db.prepare(CANDIDATES_SQL).bind(sem, CONSENT_VERSION),
    db.prepare(SEEN_SQL).bind(sem)
  ])
  const requests = new Map<string, Candidate>()
  for (const row of (candidates.results ?? []) as (Omit<Candidate, "wants"> & {
    want: string
  })[]) {
    const { want, ...rest } = row
    const request = requests.get(row.id) ?? { ...rest, wants: [] }
    request.wants.push(want)
    requests.set(row.id, request)
  }
  const seen = new Set(
    ((previous.results ?? []) as { a: string; b: string }[]).map(({ a, b }) =>
      pairKey(a, b)
    )
  )
  const claims = pickMatches([...requests.values()], seen).map(
    ([a, b]): [string, string, string] => [crypto.randomUUID(), a, b]
  )
  for (let i = 0; i < claims.length; i += CLAIM_CHUNK) {
    const chunk = claims.slice(i, i + CLAIM_CHUNK)
    const done = await claimMatches(db, sem, chunk, window, now)
    result.matched += done.matched
    result.auto_released += done.autoReleased
  }
}

interface Pending {
  id: number
  student_id: string
  kind: OutboxKind
  payload: string
  to: string
  match_status: string | null
  my_accept: number | null
  contact_email: string | null
  contact_name: string | null
  match_id: string | null
  is_a: number
  their_accept: number | null
  match_expires_at: number | null
}

const PENDING_SQL = `
  SELECT o.id, o.student_id, o.kind, o.payload, s.email AS "to",
    m.status AS match_status,
    CASE WHEN mine.id = m.a_request THEN m.a_accept_at ELSE m.b_accept_at END AS my_accept,
    them.email AS contact_email, them.name AS contact_name,
    m.id AS match_id, mine.id = m.a_request AS is_a,
    CASE WHEN mine.id = m.a_request THEN m.b_accept_at ELSE m.a_accept_at END AS their_accept,
    m.expires_at AS match_expires_at
  FROM outbox o
  JOIN students s ON s.id = o.student_id
  LEFT JOIN matches m ON m.id = json_extract(o.payload, '$.matchId')
  LEFT JOIN requests mine ON mine.id IN (m.a_request, m.b_request)
    AND mine.student_id = o.student_id
  LEFT JOIN requests theirs ON theirs.id =
    CASE WHEN mine.id = m.a_request THEN m.b_request ELSE m.a_request END
  LEFT JOIN students them ON them.id = theirs.student_id
  WHERE o.sent_at IS NULL AND o.attempts < ${MAX_ATTEMPTS}
    AND o.student_id IN (SELECT value FROM json_each(?1))
  ORDER BY o.id`

/** The email item, or null when it is no longer true. */
async function digestItem(
  row: Pending,
  secret: string | null
): Promise<DigestItem | null> {
  const payload = JSON.parse(row.payload)
  switch (row.kind) {
    case "match_proposed":
      return row.match_status === "proposed" && row.my_accept === null
        ? {
            kind: row.kind,
            give: payload.give,
            get: payload.get,
            theyAccepted: row.their_accept !== null,
            answerBy: row.match_expires_at!
          }
        : null
    case "match_accepted":
      return row.match_status === "accepted" && row.contact_email
        ? {
            kind: row.kind,
            give: payload.give,
            get: payload.get,
            contact: { email: row.contact_email, name: row.contact_name },
            token:
              secret && row.match_id
                ? await makeAnswerToken(
                    secret,
                    row.match_id,
                    row.is_a ? "a" : "b"
                  )
                : null
          }
        : null
  }
}

/** Once a day, not once a minute. */
async function logCap(db: D1Database, now: number) {
  const { meta } = await db
    .prepare("INSERT OR IGNORE INTO swap_state (key, value) VALUES (?1, '1')")
    .bind(`${emailCountKey(now)}:capped`)
    .run()
  if (meta.changes)
    console.warn("[swaps] daily email cap reached, holding email")
}

async function sendOutbox(
  { db, send, secret }: JobDeps,
  now: number,
  result: JobResult
) {
  if (!send) return

  const { results: students = [] } = await db
    .prepare(
      `SELECT student_id AS id FROM outbox
       WHERE sent_at IS NULL AND attempts < ${MAX_ATTEMPTS} AND send_after <= ?1
       GROUP BY student_id ORDER BY min(send_after)
       LIMIT ${STUDENTS_PER_RUN}`
    )
    .bind(now)
    .all<{ id: string }>()
  if (!students.length) return

  const { results: rows = [] } = await db
    .prepare(PENDING_SQL)
    .bind(JSON.stringify(students.map((s) => s.id)))
    .all<Pending>()

  const stale: number[] = []
  const emails = new Map<
    string,
    { to: string; ids: number[]; items: DigestItem[] }
  >()
  for (const row of rows) {
    const item = await digestItem(row, secret)
    if (!item) {
      stale.push(row.id)
      continue
    }
    const email = emails.get(row.student_id) ?? {
      to: row.to,
      ids: [],
      items: []
    }
    email.ids.push(row.id)
    email.items.push(item)
    emails.set(row.student_id, email)
  }

  let used = await emailsToday(db, now)
  const due: { to: string; ids: number[]; items: DigestItem[] }[] = []
  let capped = false
  for (const { id } of students) {
    const email = emails.get(id)
    if (!email) continue
    if (used >= SWAP_EMAIL_DAILY_CAP) {
      capped = true
      continue
    }
    used++
    due.push(email)
  }
  if (capped) await logCap(db, now)

  const ids = due.flatMap((email) => email.ids)
  if (stale.length)
    await db
      .prepare(
        "DELETE FROM outbox WHERE id IN (SELECT value FROM json_each(?1))"
      )
      .bind(JSON.stringify(stale))
      .run()
  if (!due.length) return
  // Claimed before sending: a crash mid-run retries later, not at once.
  await db
    .prepare(
      `UPDATE outbox SET attempts = attempts + 1, send_after = ?1
       WHERE id IN (SELECT value FROM json_each(?2))`
    )
    .bind(now + RETRY_MS, JSON.stringify(ids))
    .run()
  await addEmails(db, now, due.length)

  const queue = [...due]
  const worker = async () => {
    for (let email = queue.shift(); email; email = queue.shift()) {
      try {
        await send({ to: email.to, ...renderDigest(email.items) })
      } catch (error) {
        result.emails_failed++
        result.errors.push(`send: ${emailErrorCode(error)}`)
        continue
      }
      result.emails_sent++
      await db
        .prepare(
          "UPDATE outbox SET sent_at = ?1 WHERE id IN (SELECT value FROM json_each(?2))"
        )
        .bind(now, JSON.stringify(email.ids))
        .run()
    }
  }
  await Promise.all(Array.from({ length: SEND_CONCURRENCY }, worker))
}

async function purge(db: D1Database, now: number) {
  const turn = await db
    .prepare(
      `INSERT INTO swap_state (key, value) VALUES ('purged_at', ?1)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value
       WHERE CAST(swap_state.value AS INTEGER) <= ?2`
    )
    .bind(now, now - PURGE_EVERY_MS)
    .run()
  if (!turn.meta.changes) return

  const { results = [] } = await db
    .prepare(
      `SELECT id FROM students
       WHERE expires_at < ?1 OR (consent_version IS NULL AND blocked_at IS NULL AND created_at < ?2)
       LIMIT 500`
    )
    .bind(now, now - DAY_MS)
    .all<{ id: string }>()
  if (results.length)
    await deleteStudents(
      db,
      results.map((row) => row.id),
      now
    )

  const old = now - 7 * DAY_MS
  await db.batch([
    db
      .prepare("DELETE FROM login_codes WHERE expires_at < ?1")
      .bind(now - 3_600_000),
    db.prepare("DELETE FROM sessions WHERE expires_at < ?1").bind(now),
    db
      .prepare(
        `DELETE FROM outbox WHERE sent_at < ?1
         OR (sent_at IS NULL AND kind <> 'match_accepted' AND attempts >= ${MAX_ATTEMPTS} AND send_after < ?1)`
      )
      .bind(old),
    db
      .prepare("DELETE FROM swap_state WHERE key LIKE 'emails:%' AND key < ?1")
      .bind(emailCountKey(now - DAY_MS))
  ])
}

/** The cron entry: quiet unless something happened or went wrong. */
export async function scheduledSwapJob(env: WorkerEnv, now: number) {
  if (env.INDEX_SWAP_DISABLED || !env.SWAPS_DB || !env.DB) return
  const { status, errors, ...counts } = await runSwapJob(
    {
      db: env.SWAPS_DB,
      data: env.DB,
      send: getSender(env, "swap"),
      secret: swapSecret(env)
    },
    now
  )
  for (const error of errors)
    console.error(JSON.stringify({ swapJob: "error", error }))
  if (!Object.values(counts).some(Boolean)) return
  console.log(JSON.stringify({ swapJob: { status, ...counts } }))
  if (!env.PUBLIC_POSTHOG_TOKEN) return
  const client = createPostHogClient(env.PUBLIC_POSTHOG_TOKEN)
  client.capture({
    event: "index_swap_job_ran" satisfies AnalyticsEvent,
    distinctId: "server",
    properties: { ...counts, $process_person_profile: false }
  })
  await client.shutdown()
}
