import type { AnalyticsEvent } from "@/lib/analytics-events"
import { createPostHogClient } from "@/lib/posthog-server"
import {
  CONSENT_VERSION,
  DAY_MS,
  HOUR_MS,
  SWAP_LIMITS,
  SWAP_TIMING
} from "@/lib/swap/config"
import { acceptBy, askAt, isSwapOpen, type SwapWindow } from "@/lib/swap/phase"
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
import {
  logContacts,
  queueMatch,
  touchStats,
  URGENT_KINDS,
  type OutboxKind
} from "./outbox"
import { deleteStudents } from "./release"
import {
  currentSwap,
  idleCutoff,
  isMissingTable,
  type CurrentSwap
} from "./semester"
import {
  CHOICE,
  idsIn,
  LIVE_REQUEST,
  MY_ACCEPT,
  requestsOf,
  rowsOf,
  SIDES,
  THEIR_ACCEPT
} from "./sql"
import { contactOf } from "./telegram"

/**
 * The index swap job, run once a minute by the cron trigger in src/worker.ts:
 * expire, match, vacancy alerts, send email, purge.
 */

const LEASE_MS = 120_000
/** Pairs claimed per batch: one set of statements, whatever the size. */
const CLAIM_CHUNK = 500
const VACANCY_STALE_MS = 2 * HOUR_MS
const EMAIL_GAP_MS = 15 * 60_000
/** One vacancy email per wanted index in this time, however often it reopens. */
const VACANCY_REPEAT_MS = DAY_MS
const RETRY_MS = 5 * 60_000
const MAX_ATTEMPTS = 3
const STUDENTS_PER_RUN = 200
const SEND_CONCURRENCY = 5
/** Share of the daily cap vacancy email may fill. */
const VACANCY_SHARE = 0.35
const PURGE_EVERY_MS = HOUR_MS
/** From asking whether they swapped until silence counts as a yes. */
const ANSWER_MS = SWAP_TIMING.answerHours * HOUR_MS
/** What the contact email gives them to answer, at the least. */
const SILENCE_MS = SWAP_TIMING.askAfterHours * HOUR_MS + ANSWER_MS

interface JobDeps {
  /** SWAPS_DB. */
  db: D1Database
  /** DB: vacancy readings. */
  data: D1Database
  /** Null when email is not hooked up: items wait in the outbox. */
  send: SendEmail | null
  /** Signs the answer links. Without it they go to the page. */
  secret: string | null
  /** False outside NTU vacancy hours, when vacancy_latest never updates. */
  checkVacancies?: boolean
}

interface Preflight {
  lease: string | null
  purged_at: string | null
  vacancy_cursor: string | null
  match_version: string | null
  match_clean_version: string | null
  match_next_at: string | null
  has_due_matches: number
  has_outbox: number
  has_live_requests: number
}

const PREFLIGHT_SQL = `
  SELECT
    (SELECT value FROM swap_state WHERE key = 'lease') AS lease,
    (SELECT value FROM swap_state WHERE key = 'purged_at') AS purged_at,
    (SELECT value FROM swap_state WHERE key = 'vacancy_cursor') AS vacancy_cursor,
    (SELECT value FROM swap_state WHERE key = 'match_version') AS match_version,
    (SELECT value FROM swap_state WHERE key = 'match_clean_version') AS match_clean_version,
    (SELECT value FROM swap_state WHERE key = 'match_next_at') AS match_next_at,
    EXISTS (
      SELECT 1 FROM matches
      WHERE status IN ('proposed', 'accepted') AND expires_at <= ?1
    ) AS has_due_matches,
    EXISTS (
      SELECT 1 FROM outbox
      WHERE sent_at IS NULL
        AND (
          (attempts < ${MAX_ATTEMPTS} AND send_after <= ?1)
          OR (kind = 'vacancy_open' AND json_extract(payload, '$.queuedAt') < ?3)
        )
    ) AS has_outbox,
    EXISTS (
      SELECT 1 FROM requests WHERE sem = ?2 AND ${LIVE_REQUEST}
    ) AS has_live_requests`

const NO_COUNTS = {
  matched: 0,
  /** Matches where both sides had auto accept on, so contacts went out. */
  auto_released: 0,
  /** Proposed matches that ran out of time. */
  expired: 0,
  /** Accepted matches we asked about. */
  asked: 0,
  /** Closed as swapped because nobody answered. */
  assumed: 0,
  vacancy_alerts: 0,
  emails_sent: 0,
  emails_failed: 0
}

type JobResult = typeof NO_COUNTS & {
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
    ...NO_COUNTS,
    status: "done",
    errors: []
  }

  const swap = currentSwap(now)
  // Off season, run hourly to catch stragglers instead of every minute.
  if (swap.phase === "closed" && Math.floor(now / 60_000) % 60 !== 0)
    return result
  let preflight: Preflight | null
  try {
    preflight = await db
      .prepare(PREFLIGHT_SQL)
      .bind(now, swap.sem ?? "", now - VACANCY_STALE_MS)
      .first<Preflight>()
  } catch (error) {
    if (isMissingTable(error)) return { ...result, status: "unavailable" }
    throw error
  }
  if (preflight && Number(preflight.lease ?? 0) >= now)
    return { ...result, status: "busy" }

  const open = isSwapOpen(swap.phase)
  const needsExpire = Boolean(preflight?.has_due_matches)
  const matchNextAt = preflight?.match_next_at
    ? Number(preflight.match_next_at)
    : null
  // Keep running match() until migration 0003 seeds `match_version` and installs
  // its triggers, so deploying the Worker before applying the migration is safe.
  let needsMatch =
    open &&
    (preflight?.match_version == null ||
      preflight.match_clean_version !== preflight.match_version ||
      (matchNextAt !== null && matchNextAt <= now))
  const needsPurge =
    preflight?.purged_at == null ||
    Number(preflight.purged_at) <= now - PURGE_EVERY_MS
  let needsSend = Boolean(preflight?.has_outbox)
  let latestVacancyAt: number | null = null
  let needsVacancy = false
  if (
    open &&
    deps.checkVacancies !== false &&
    Boolean(preflight?.has_live_requests)
  ) {
    try {
      // Unary `+sem` keeps SQLite on `vacancy_latest_at` (1 index entry) rather
      // than scanning the semester's PK rows when sqlite_stat1 is absent.
      const latest = await deps.data
        .prepare(
          "SELECT at FROM vacancy_latest WHERE at > ?2 AND +sem = ?1 ORDER BY at DESC LIMIT 1"
        )
        .bind(swap.sem, Number(preflight?.vacancy_cursor ?? 0))
        .first<{ at: number }>()
      latestVacancyAt = latest?.at ?? null
      needsVacancy = latestVacancyAt !== null
    } catch {
      needsVacancy = true
    }
  }
  if (!needsExpire && !needsMatch && !needsVacancy && !needsSend && !needsPurge)
    return result

  // The expiry doubles as this run's token, as in lib/server/vacancy/sweep.ts.
  const token = String(now + LEASE_MS)
  const lease = await db
    .prepare(
      `INSERT INTO swap_state (key, value) VALUES ('lease', ?1)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value
       WHERE CAST(swap_state.value AS INTEGER) < ?2`
    )
    .bind(token, now)
    .run()
  if (!lease.meta.changes) return { ...result, status: "busy" }

  const step = async (name: string, run: () => Promise<void>) => {
    try {
      await run()
    } catch (error) {
      result.errors.push(`${name}: ${String(error)}`)
    }
  }
  try {
    if (needsExpire) {
      await step("expire", () => expire(db, now, result))
      if (open && (result.expired > 0 || result.assumed > 0)) needsMatch = true
    }
    if (needsMatch) {
      await step("match", () => match(db, swap, now, result))
      if (result.matched > 0) needsSend = true
    }
    if (needsVacancy) {
      await step("vacancy", () =>
        vacancyAlerts(deps, swap.sem, now, result, latestVacancyAt)
      )
      if (result.vacancy_alerts > 0) needsSend = true
    }
    if (needsSend)
      await step("send", () => sendOutbox(deps, swap.window, now, result))
    if (needsPurge) await step("purge", () => purge(db, now))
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
  // Silence counts only once the contact email, which says so, is `SILENCE_MS`
  // old: email can be capped, failing or off. ?1 is now, ?2 is that long ago.
  const silent = `status = 'accepted' AND asked_at IS NOT NULL
    AND expires_at <= ?1
    AND NOT EXISTS (SELECT 1 FROM requests r JOIN outbox o ON o.dedupe_key =
        'match_accepted:' || matches.id || ':' || r.student_id
      WHERE r.id IN (matches.a_request, matches.b_request)
        AND coalesce(o.sent_at, ?1) > ?2)`
  const emailed = now - SILENCE_MS
  const results = await db.batch([
    // Asked and not answered: probably swapped. Before asking, so that one run
    // never does both to a match, however long the job was down.
    touchStats(db, requestsOf(silent), now, emailed),
    db
      .prepare(
        `UPDATE requests SET status = 'done', updated_at = ?1
         WHERE status = 'matched' AND id IN (${requestsOf(silent)})`
      )
      .bind(now, emailed),
    db
      .prepare(
        `UPDATE matches SET status = 'completed', assumed = 1, closed_at = ?1
         WHERE ${silent} RETURNING id`
      )
      .bind(now, emailed),
    db
      .prepare(
        `UPDATE matches SET asked_at = ?1, expires_at = ?2
         WHERE status = 'accepted' AND asked_at IS NULL AND expires_at <= ?1`
      )
      .bind(now, now + ANSWER_MS),
    touchStats(db, requestsOf(`${due}?2`), now, now),
    // Whoever did not answer waits until they reopen it; the rest go back.
    db
      .prepare(
        `UPDATE requests SET status = 'stale', updated_at = ?1
         WHERE status = 'matched' AND id IN (${requestsOf(
           `${due}?1 AND a_accept_at IS NULL`,
           `${due}?1 AND b_accept_at IS NULL`
         )})`
      )
      .bind(now),
    db
      .prepare(
        `UPDATE requests SET status = 'open', updated_at = ?1
         WHERE status = 'matched' AND id IN (${requestsOf(`${due}?1`)})`
      )
      .bind(now),
    db
      .prepare(
        `UPDATE matches SET status = 'expired', closed_at = ?1 WHERE ${due}?1
         RETURNING id`
      )
      .bind(now)
  ])
  // Not `changes`, which in D1 also counts the rows the log's triggers add.
  result.assumed = results[2].results?.length ?? 0
  result.asked = results[3].meta?.changes ?? 0
  result.expired = results.at(-1)?.results?.length ?? 0
}

interface Candidate {
  id: string
  student: string
  /** "SC2001 10001". */
  have: string
  /** Choices, favourite first; each lists the indexes wanted equally. */
  wants: string[][]
  createdAt: number
}

const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`)

/** A student with the index they hold, which outlives any one request. */
const holding = ({ student, have }: Pick<Candidate, "student" | "have">) =>
  `${student} ${have}`

interface MatchRules {
  /** `pairKey`s of "<student> <index held>" that have been matched before. */
  seen?: ReadonlySet<string>
  /** `pairKey`s of students where one has reported the other. */
  apart?: ReadonlySet<string>
  /** New matches a student may still get. Not listed: no contacts yet. */
  left?: ReadonlyMap<string, number>
}

/**
 * Greedy over every mutual pair, best first: lowest choice sum, then the older
 * request, then ids. Each request is used once, and `rules` says who is never
 * paired and who has had enough. Walked from the requests rather than built as
 * a list of pairs: two popular indexes make a pair of every holder with every
 * wanter, a million of them for 2,000 requests.
 */
export function pickMatches(
  requests: Candidate[],
  { seen, apart, left }: MatchRules = {}
): [a: string, b: string][] {
  const order = [...requests].sort(
    (x, y) => x.createdAt - y.createdAt || (x.id < y.id ? -1 : 1)
  )
  // "<have>|<want>|<choice>" -> requests holding `have`, oldest first.
  const buckets = new Map<string, { list: Candidate[]; head: number }>()
  let choices = 0
  for (const request of order) {
    choices = Math.max(choices, request.wants.length)
    request.wants.forEach((choice, i) => {
      for (const want of choice) {
        const key = `${request.have}|${want}|${i}`
        const bucket = buckets.get(key) ?? { list: [], head: 0 }
        bucket.list.push(request)
        buckets.set(key, bucket)
      }
    })
  }

  const used = new Set<string>()
  const got = new Map<string, number>()
  const hasRoom = ({ student }: Candidate) =>
    (got.get(student) ?? 0) < (left?.get(student) ?? SWAP_LIMITS.contactsPerDay)
  const allowed = (a: Candidate, b: Candidate) =>
    !apart?.has(pairKey(a.student, b.student)) &&
    !seen?.has(pairKey(holding(a), holding(b)))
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
        hasRoom(other) &&
        allowed(mine, other)
      )
        return other
    }
  }
  // Choices are 0-based here; `sum` is the two sides' choices added together.
  for (let sum = 0; sum <= 2 * (choices - 1); sum++) {
    for (const mine of order) {
      if (used.has(mine.id) || !hasRoom(mine)) continue
      let best: Candidate | undefined
      for (let i = 0; i < mine.wants.length && i <= sum; i++) {
        for (const want of mine.wants[i]) {
          const found = partner(`${want}|${mine.have}|${sum - i}`, mine)
          if (
            found &&
            (!best ||
              found.createdAt < best.createdAt ||
              (found.createdAt === best.createdAt && found.id < best.id))
          )
            best = found
        }
      }
      if (!best) continue
      used.add(mine.id).add(best.id)
      for (const { student } of [mine, best])
        got.set(student, (got.get(student) ?? 0) + 1)
      picked.push(mine.id < best.id ? [mine.id, best.id] : [best.id, mine.id])
    }
  }
  return picked
}

// Open requests of students who can be matched, one row per want. Those who owe
// an answer are read once, not looked up for each request.
const CANDIDATES_SQL = `
  SELECT r.id, r.student_id AS student, r.have_code || ' ' || r.have_index AS have,
    r.created_at AS createdAt, w.code || ' ' || w.index_key AS want,
    ${CHOICE} AS choice
  FROM requests r
  JOIN students s ON s.id = r.student_id
    AND s.blocked_at IS NULL AND s.consent_version = ?2
  JOIN request_wants w ON w.request_id = r.id
  WHERE r.sem = ?1 AND r.status = 'open'
    AND r.student_id NOT IN (SELECT mine.student_id FROM matches m ${SIDES}
      WHERE m.status = 'accepted' AND m.asked_at IS NOT NULL)
  ORDER BY r.id, w.rank`

// Students already matched on the indexes they hold. By student, not request:
// cancelling and posting again must not bring the same person back.
const SEEN_SQL = `
  SELECT DISTINCT x.student_id || ' ' || x.have_code || ' ' || x.have_index AS a,
    y.student_id || ' ' || y.have_code || ' ' || y.have_index AS b
  FROM matches m
  JOIN requests x ON x.id = m.a_request
  JOIN requests y ON y.id = m.b_request
  WHERE m.sem = ?1`

// Contacts each student was given since ?1 and in all (the log keeps 30 days),
// and their matches still waiting for an answer.
const CONTACTS_SQL = `
  SELECT student, SUM(day) AS day, SUM(semester) AS semester, SUM(waiting) AS waiting,
    MIN(oldest_day) AS oldest_day
  FROM (
    SELECT student_id AS student, at > ?1 AS day, 1 AS semester, 0 AS waiting,
      CASE WHEN at > ?1 THEN at END AS oldest_day
    FROM contact_log WHERE kind = 'contact'
    UNION ALL
    SELECT mine.student_id, 0, 0, 1, NULL FROM matches m ${SIDES}
    WHERE m.status = 'proposed'
  ) GROUP BY student`

/**
 * Claims pairs `[matchId, a, b]`. The insert only takes a pair whose requests
 * are both still open, and everything after it follows from the match rows.
 */
export async function claimMatches(
  db: D1Database,
  sem: string,
  claims: [id: string, a: string, b: string][],
  window: Pick<SwapWindow, "addDropAt" | "earlyUntil" | "closesAt">,
  now: number
) {
  const auto = (s: string) =>
    `(${s}.auto_accept AND NOT ${s}.auto_hold AND coalesce(${s}.active_at, 0) > ?6)`
  const json = JSON.stringify(claims)
  const ids = (n: number) =>
    `(SELECT json_extract(value, '$[0]') FROM json_each(?${n}))`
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
           CASE WHEN ${auto("sa")} AND ${auto("sb")} THEN ?4 ELSE ?5 END
         FROM json_each(?1) j
         JOIN requests ra ON ra.id = json_extract(j.value, '$[1]') AND ra.status = 'open'
         JOIN requests rb ON rb.id = json_extract(j.value, '$[2]') AND rb.status = 'open'
         JOIN students sa ON sa.id = ra.student_id AND sa.blocked_at IS NULL
         JOIN students sb ON sb.id = rb.student_id AND sb.blocked_at IS NULL`
      )
      .bind(
        json,
        sem,
        now,
        askAt(window, now),
        acceptBy(window, now),
        idleCutoff(window.addDropAt, now)
      ),
    db
      .prepare(
        `UPDATE requests SET status = 'matched', updated_at = ?2
         WHERE status = 'open' AND id IN (${requestsOf(`id IN ${ids(1)}`)})`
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
    touchStats(db, requestsOf(`id IN ${ids(2)}`), now, json),
    logContacts(db, now, `m.id IN ${ids(2)}`, json),
    db
      .prepare(
        `SELECT COUNT(*) AS matched, coalesce(SUM(status = 'accepted'), 0) AS accepted
         FROM matches WHERE id IN ${ids(1)}`
      )
      .bind(json)
  ])
  const [made] = results[6].results as { matched: number; accepted: number }[]
  return { matched: made.matched, autoReleased: made.accepted }
}

async function match(
  db: D1Database,
  { sem, window }: CurrentSwap,
  now: number,
  result: JobResult
) {
  if (!sem || !window) return
  const [candidates, previous, reported, contacts, version] = await db.batch([
    db.prepare(CANDIDATES_SQL).bind(sem, CONSENT_VERSION),
    db.prepare(SEEN_SQL).bind(sem),
    db.prepare(
      "SELECT student_id AS a, other_id AS b FROM contact_log WHERE kind IN ('not_holding', 'abuse')"
    ),
    db.prepare(CONTACTS_SQL).bind(now - DAY_MS),
    db.prepare("SELECT value FROM swap_state WHERE key = 'match_version'")
  ])
  const seenVersion = rowsOf<{ value: string }>(version)[0]?.value ?? null
  const requests = new Map<string, Candidate>()
  let last: { id: string; choice: number } | null = null
  for (const { want, choice, ...rest } of rowsOf<
    Omit<Candidate, "wants"> & { want: string; choice: number }
  >(candidates)) {
    const request = requests.get(rest.id) ?? { ...rest, wants: [] }
    // Rows are ordered by rank, so each choice's wants come together.
    if (!last || last.id !== rest.id || last.choice !== choice)
      request.wants.push([])
    request.wants.at(-1)!.push(want)
    requests.set(rest.id, request)
    last = { id: rest.id, choice }
  }
  const pairs = (result: { results?: unknown[] }) =>
    new Set(
      rowsOf<{ a: string; b: string }>(result).map(({ a, b }) => pairKey(a, b))
    )
  const contactRows = rowsOf<{
    student: string
    day: number
    semester: number
    waiting: number
    oldest_day: number | null
  }>(contacts)
  // A match still waiting for an answer may yet give a contact, so it counts.
  const left = new Map(
    contactRows.map(({ student, day, semester, waiting }) => [
      student,
      Math.min(
        SWAP_LIMITS.contactsPerDay - day,
        SWAP_LIMITS.contactsPerSemester - semester
      ) - waiting
    ])
  )
  const picked = pickMatches([...requests.values()], {
    seen: pairs(previous),
    apart: pairs(reported),
    left
  })
  const claimedByStudent = new Map<string, number>()
  const claims = picked.map(([a, b]): [string, string, string] => {
    for (const id of [a, b]) {
      const student = requests.get(id)?.student
      if (student)
        claimedByStudent.set(student, (claimedByStudent.get(student) ?? 0) + 1)
    }
    return [crypto.randomUUID(), a, b]
  })
  let claimed = 0
  for (let i = 0; i < claims.length; i += CLAIM_CHUNK) {
    const chunk = claims.slice(i, i + CLAIM_CHUNK)
    const done = await claimMatches(db, sem, chunk, window, now)
    claimed += done.matched
    result.matched += done.matched
    result.auto_released += done.autoReleased
  }

  // Wake up when the earliest daily-capped student's 24h contact window rolls off.
  let nextAt: number | null = null
  const byStudent = new Map(contactRows.map((row) => [row.student, row]))
  const activeStudents = new Set([...requests.values()].map((r) => r.student))
  for (const student of activeStudents) {
    const row = byStudent.get(student)
    const newlyClaimed = claimedByStudent.get(student) ?? 0
    const semester = (row?.semester ?? 0) + newlyClaimed
    const effectiveDay = (row?.day ?? 0) + (row?.waiting ?? 0) + newlyClaimed
    if (
      semester >= SWAP_LIMITS.contactsPerSemester ||
      effectiveDay < SWAP_LIMITS.contactsPerDay ||
      (row?.oldest_day == null && newlyClaimed === 0)
    )
      continue
    const rollover = (row?.oldest_day ?? now) + DAY_MS
    if (nextAt === null || rollover < nextAt) nextAt = rollover
  }
  const stateWrites: D1PreparedStatement[] = [
    nextAt !== null
      ? db
          .prepare(
            `INSERT INTO swap_state (key, value) VALUES ('match_next_at', ?1)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value`
          )
          .bind(String(nextAt))
      : db.prepare("DELETE FROM swap_state WHERE key = 'match_next_at'")
  ]
  // Only mark the version clean if triggers are installed (seenVersion != null)
  // and every picked pair claimed; a lost claim race may leave another pair open.
  if (seenVersion !== null && claimed === claims.length) {
    stateWrites.unshift(
      db
        .prepare(
          `INSERT INTO swap_state (key, value) VALUES ('match_clean_version', ?1)
           ON CONFLICT (key) DO UPDATE SET value = excluded.value`
        )
        .bind(seenVersion)
    )
  }
  await db.batch(stateWrites)
}

interface WantedIndex {
  request_id: string
  rank: number
  student_id: string
  status: string
  code: string
  index_key: string
  last_vacancies: number | null
  notified_at: number | null
  choice: number
}

/**
 * When the last of these alerts goes out, at one email an hour. One queued
 * while another waits goes with it, and does not push it back.
 */
function hourlySendAt(queued: number[]) {
  let sendAt = -Infinity
  for (const at of queued.sort((a, b) => a - b))
    if (at > sendAt) sendAt = Math.max(at, sendAt + HOUR_MS)
  return sendAt
}

/**
 * Emails students looking for a swap when an index they want goes from full to
 * having a vacancy: they can take it in STARS without anyone's help.
 */
async function vacancyAlerts(
  { db, data }: JobDeps,
  sem: string,
  now: number,
  result: JobResult,
  latestVacancyAt: number | null = null
) {
  const { results: modules = [] } = await db
    .prepare(
      `SELECT DISTINCT have_code AS code FROM requests
       WHERE sem = ?1 AND ${LIVE_REQUEST}`
    )
    .bind(sem)
    .all<{ code: string }>()
  if (!modules.length) return
  const codes = JSON.stringify(modules.map((row) => row.code))
  const cursor = await db
    .prepare("SELECT value FROM swap_state WHERE key = 'vacancy_cursor'")
    .first<{ value: string }>()
  const { results: rows = [] } = await data
    .prepare(
      `SELECT code, at, data FROM vacancy_latest WHERE sem = ?1 AND at > ?2
       AND code IN ${idsIn(3)}`
    )
    .bind(sem, Number(cursor?.value ?? 0), codes)
    .all<{ code: string; at: number; data: string }>()
  if (!rows.length) {
    if (latestVacancyAt !== null) {
      await db
        .prepare(
          `INSERT INTO swap_state (key, value) VALUES ('vacancy_cursor', ?1)
           ON CONFLICT (key) DO UPDATE SET value = excluded.value`
        )
        .bind(String(latestVacancyAt))
        .run()
    }
    return
  }

  const readings = new Map<
    string,
    { at: number; indexes: Record<string, [number, number]> }
  >()
  for (const row of rows) {
    try {
      readings.set(row.code, { at: row.at, indexes: JSON.parse(row.data) })
    } catch {
      console.error(`[swaps] unreadable vacancy row for ${row.code}`)
    }
  }
  const { results: wants = [] } = await db
    .prepare(
      `SELECT w.request_id, w.rank, r.student_id, r.status, w.code, w.index_key,
         w.last_vacancies, w.notified_at, ${CHOICE} AS choice
       FROM requests r JOIN request_wants w ON w.request_id = r.id
       WHERE r.sem = ?1 AND r.${LIVE_REQUEST}
         AND r.have_code IN ${idsIn(2)}
       ORDER BY w.request_id, w.rank`
    )
    .bind(sem, JSON.stringify([...readings.keys()]))
    .all<WantedIndex>()

  // Before this run: a choice of 2+ indexes sends at most one email an hour.
  const choices = new Map<string, { count: number; queued: number[] }>()
  for (const want of wants) {
    const key = `${want.request_id}:${want.choice}`
    const group = choices.get(key) ?? { count: 0, queued: [] }
    group.count++
    if (want.notified_at !== null) group.queued.push(want.notified_at)
    choices.set(key, group)
  }

  const seen: [string, number, number, number | null][] = []
  const alerts: [string, string, string, number, number, number][] = []
  for (const want of wants) {
    const reading = readings.get(want.code)
    const vacancies = reading?.indexes[want.index_key]?.[0]
    if (!reading || vacancies === undefined) continue
    const alert =
      want.status === "open" &&
      want.last_vacancies === 0 &&
      vacancies > 0 &&
      (want.notified_at ?? 0) <= now - VACANCY_REPEAT_MS
    if (alert) {
      const group = choices.get(`${want.request_id}:${want.choice}`)
      const sendAfter =
        group && group.count > 1 ? hourlySendAt([...group.queued, now]) : now
      alerts.push([
        want.student_id,
        want.code,
        want.index_key,
        vacancies,
        reading.at,
        sendAfter
      ])
    }
    if (vacancies !== want.last_vacancies)
      seen.push([want.request_id, want.rank, vacancies, alert ? now : null])
  }

  const field = (i: number) => `json_extract(j.value, '$[${i}]')`
  const writes = [
    db
      .prepare(
        `UPDATE request_wants SET last_vacancies = ${field(2)},
           notified_at = coalesce(${field(3)}, notified_at)
         FROM json_each(?1) AS j
         WHERE request_wants.request_id = ${field(0)}
           AND request_wants.rank = ${field(1)}`
      )
      .bind(JSON.stringify(seen)),
    db
      .prepare(
        `INSERT OR IGNORE INTO outbox (student_id, kind, dedupe_key, payload, send_after)
         SELECT ${field(0)}, 'vacancy_open',
           'vacancy:' || ${field(0)} || ':' || ${field(1)} || ':' || ${field(2)} || ':' || ${field(4)},
           json_object('code', ${field(1)}, 'index', ${field(2)},
             'vacancies', ${field(3)}, 'queuedAt', ?2), ${field(5)}
         FROM json_each(?1) AS j
         JOIN students s ON s.id = ${field(0)} AND s.blocked_at IS NULL`
      )
      .bind(JSON.stringify(alerts), now),
    db
      .prepare(
        `INSERT INTO swap_state (key, value) VALUES ('vacancy_cursor', ?1)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`
      )
      .bind(
        String(Math.max(latestVacancyAt ?? 0, ...rows.map((row) => row.at)))
      )
  ]
  const results = await db.batch(writes)
  result.vacancy_alerts = results[1].meta?.changes ?? 0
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
  contact_telegram: string | null
  my_telegram: string | null
  still_wanted: number
  match_id: string | null
  is_a: number
  their_accept: number | null
  match_expires_at: number | null
  match_asked_at: number | null
}

const URGENT = `(${URGENT_KINDS.map((kind) => `'${kind}'`).join(",")})`

const PENDING_SQL = `
  SELECT o.id, o.student_id, o.kind, o.payload, s.email AS "to",
    m.status AS match_status,
    ${MY_ACCEPT} AS my_accept,
    them.email AS contact_email, them.name AS contact_name,
    them.telegram AS contact_telegram, s.telegram AS my_telegram,
    m.id AS match_id, mine.id = m.a_request AS is_a,
    ${THEIR_ACCEPT} AS their_accept,
    m.expires_at AS match_expires_at, m.asked_at AS match_asked_at,
    EXISTS (SELECT 1 FROM requests r JOIN request_wants w ON w.request_id = r.id
      WHERE r.student_id = o.student_id AND r.status = 'open'
      AND w.code = json_extract(o.payload, '$.code')
      AND w.index_key = json_extract(o.payload, '$.index')
      AND (o.kind <> 'vacancy_open' OR coalesce(w.last_vacancies, 1) > 0)) AS still_wanted
  FROM outbox o
  JOIN students s ON s.id = o.student_id
  LEFT JOIN matches m ON m.id = json_extract(o.payload, '$.matchId')
  LEFT JOIN requests mine ON mine.id IN (m.a_request, m.b_request)
    AND mine.student_id = o.student_id
  LEFT JOIN requests theirs ON theirs.id =
    CASE WHEN mine.id = m.a_request THEN m.b_request ELSE m.a_request END
  LEFT JOIN students them ON them.id = theirs.student_id
  WHERE o.sent_at IS NULL AND o.attempts < ${MAX_ATTEMPTS}
    AND o.student_id IN ${idsIn(1)} AND o.send_after <= ?2
  ORDER BY o.id`

/** One student's email, and the outbox rows in it. */
interface Email {
  to: string
  ids: number[]
  items: DigestItem[]
}

/** The email item, or null when it is no longer true. */
async function digestItem(
  row: Pending,
  secret: string | null,
  now: number
): Promise<DigestItem | null> {
  const payload = JSON.parse(row.payload)
  switch (row.kind) {
    case "vacancy_open":
      return row.still_wanted ? { kind: row.kind, ...payload } : null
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
            contact: contactOf({
              name: row.contact_name,
              telegram: row.contact_telegram,
              email: row.contact_email
            }),
            emailHidden: row.my_telegram !== null,
            askAt: row.match_asked_at === null ? row.match_expires_at : null,
            // As in expire(): silence counts once both have passed.
            answerBy: Math.max(
              row.match_expires_at! +
                (row.match_asked_at === null ? ANSWER_MS : 0),
              now + SILENCE_MS
            ),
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

/**
 * Drops emails that will not be sent. A vacancy one then does not use up the
 * day's one email for that index. `which` picks outbox rows, by ?1.
 */
const dropUnsent = (db: D1Database, which: string, value: string | number) =>
  db.batch([
    db
      .prepare(
        `UPDATE request_wants SET notified_at = NULL
         FROM requests r, outbox o
         WHERE r.id = request_wants.request_id AND r.student_id = o.student_id
           AND request_wants.code = json_extract(o.payload, '$.code')
           AND request_wants.index_key = json_extract(o.payload, '$.index')
           AND o.kind = 'vacancy_open' AND ${which}`
      )
      .bind(value),
    db.prepare(`DELETE FROM outbox AS o WHERE ${which}`).bind(value)
  ])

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
  window: SwapWindow | null,
  now: number,
  result: JobResult
) {
  await dropUnsent(
    db,
    `o.sent_at IS NULL AND o.kind = 'vacancy_open'
      AND json_extract(o.payload, '$.queuedAt') < ?1`,
    now - VACANCY_STALE_MS
  )
  if (!send) return
  const starsOpensAt =
    window && now < window.addDropAt ? window.addDropAt : null

  const { results: students = [] } = await db
    .prepare(
      `SELECT o.student_id AS id, max(o.kind IN ${URGENT}) AS urgent
       FROM outbox o
       JOIN students s ON s.id = o.student_id AND s.blocked_at IS NULL
       WHERE o.sent_at IS NULL AND o.attempts < ${MAX_ATTEMPTS} AND o.send_after <= ?1
         AND (o.kind IN ${URGENT} OR s.last_emailed_at IS NULL OR s.last_emailed_at <= ?2)
       GROUP BY o.student_id ORDER BY urgent DESC, min(o.send_after)
       LIMIT ${STUDENTS_PER_RUN}`
    )
    .bind(now, now - EMAIL_GAP_MS)
    .all<{ id: string; urgent: number }>()
  if (!students.length) return

  const { results: rows = [] } = await db
    .prepare(PENDING_SQL)
    .bind(JSON.stringify(students.map((s) => s.id)), now)
    .all<Pending>()

  const stale: number[] = []
  const emails = new Map<string, Email>()
  for (const row of rows) {
    const item = await digestItem(row, secret, now)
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

  // Keep room in the day's cap for what matters most.
  let used = await emailsToday(db, now)
  const due: [string, Email][] = []
  let capped = false
  for (const { id, urgent } of students) {
    const email = emails.get(id)
    if (!email) continue
    if (used >= SWAP_EMAIL_DAILY_CAP * (urgent ? 1 : VACANCY_SHARE)) {
      capped = true
      continue
    }
    used++
    due.push([id, email])
  }
  if (capped) await logCap(db, now)

  const ids = due.flatMap(([, email]) => email.ids)
  if (stale.length)
    await dropUnsent(db, `o.id IN ${idsIn(1)}`, JSON.stringify(stale))
  if (!due.length) return
  // Claimed before sending: a crash mid-run retries later, not at once.
  await db
    .prepare(
      `UPDATE outbox SET attempts = attempts + 1, send_after = ?1
       WHERE id IN ${idsIn(2)}`
    )
    .bind(now + RETRY_MS, JSON.stringify(ids))
    .run()
  await addEmails(db, now, due.length)

  const queue = [...due]
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [studentId, email] = next
      try {
        await send({ to: email.to, ...renderDigest(email.items, starsOpensAt) })
      } catch (error) {
        result.emails_failed++
        result.errors.push(`send: ${emailErrorCode(error)}`)
        continue
      }
      result.emails_sent++
      await db.batch([
        db
          .prepare(`UPDATE outbox SET sent_at = ?1 WHERE id IN ${idsIn(2)}`)
          .bind(now, JSON.stringify(email.ids)),
        db
          .prepare("UPDATE students SET last_emailed_at = ?1 WHERE id = ?2")
          .bind(now, studentId)
      ])
    }
  }
  await Promise.all(Array.from({ length: SEND_CONCURRENCY }, worker))
  // Not sent, so an outage does not use up the day.
  if (result.emails_failed) await addEmails(db, now, -result.emails_failed)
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
    // Never later than the accounts themselves: these are all from add/drop or
    // before, and those go this long after it.
    db
      .prepare("DELETE FROM contact_log WHERE at < ?1")
      .bind(now - SWAP_TIMING.retentionDays * DAY_MS),
    db
      .prepare("DELETE FROM login_codes WHERE expires_at < ?1")
      .bind(now - HOUR_MS),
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
export async function scheduledSwapJob(
  env: WorkerEnv,
  now: number,
  options: { checkVacancies?: boolean } = {}
) {
  if (env.INDEX_SWAP_DISABLED || !env.SWAPS_DB || !env.DB) return
  const { status, errors, ...counts } = await runSwapJob(
    {
      db: env.SWAPS_DB,
      data: env.DB,
      send: getSender(env, "swap"),
      secret: swapSecret(env),
      checkVacancies: options.checkVacancies
    },
    now
  )
  for (const error of errors)
    console.error(JSON.stringify({ swapJob: "error", error }))
  if (!Object.values(counts).some(Boolean)) return
  console.log(JSON.stringify({ swapJob: { status, ...counts } }))
  if (!env.PUBLIC_POSTHOG_TOKEN) return
  const client = await createPostHogClient(env.PUBLIC_POSTHOG_TOKEN)
  client.capture({
    event: "index_swap_job_ran" satisfies AnalyticsEvent,
    distinctId: "server",
    properties: { ...counts, $process_person_profile: false }
  })
  await client.shutdown()
}
