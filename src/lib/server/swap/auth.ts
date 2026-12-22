import { hmac, sameBytes, sha256, toBase64Url, utf8 } from "@/lib/server/crypto"

import { logActivity } from "./activity"
import { SwapHttpError } from "./errors"

/** Email codes and sessions. Nothing here logs an address, code or token. */

const CODE_TTL_MS = 10 * 60_000
const CODE_ATTEMPTS = 5
const CODE_GAP_MS = 60_000
const CODES_PER_HOUR = 5
export const SESSION_MS = 30 * 86_400_000
const COOKIE = "ntumods_swap"
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify"

/** Null when sign-in codes cannot be signed. The fixed one is dev only. */
export const swapSecret = (env: WorkerEnv) =>
  env.SWAP_SECRET ?? (import.meta.env.DEV ? "dev-only-swap-secret" : null)

/** Six digits, every value equally likely. */
export function sixDigits(): string {
  const limit = Math.floor(2 ** 32 / 1e6) * 1e6
  const buffer = new Uint32Array(1)
  do crypto.getRandomValues(buffer)
  while (buffer[0] >= limit)
  return String(buffer[0] % 1e6).padStart(6, "0")
}

export async function verifyTurnstile(
  env: WorkerEnv,
  token: unknown
): Promise<void> {
  const secret = env.TURNSTILE_SECRET_KEY
  if (!secret && import.meta.env.DEV) return
  const failed = new SwapHttpError(
    400,
    "The check that you are human did not pass. Try again."
  )
  if (!secret || typeof token !== "string" || !token || token.length > 2048)
    throw failed
  let success = false
  try {
    const res = await fetch(SITEVERIFY, {
      method: "POST",
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(5000)
    })
    success = ((await res.json()) as { success?: boolean }).success === true
  } catch {
    throw new SwapHttpError(
      502,
      "We could not check that you are human. Try again."
    )
  }
  if (!success) throw failed
}

/**
 * Stores a new code for this address unless one was just sent. Returns the
 * challenge id and the code to email.
 */
export async function createChallenge(
  db: D1Database,
  secret: string,
  email: string,
  now: number
) {
  const id = crypto.randomUUID()
  const code = sixDigits()
  const { meta } = await db
    .prepare(
      `INSERT INTO login_codes (id, email, code_hash, created_at, expires_at)
       SELECT ?1, ?2, ?3, ?4, ?5
       WHERE NOT EXISTS (SELECT 1 FROM login_codes WHERE email = ?2 AND created_at > ?6)
         AND (SELECT COUNT(*) FROM login_codes WHERE email = ?2 AND created_at > ?7)
           < ${CODES_PER_HOUR}`
    )
    .bind(
      id,
      email,
      await hmac(secret, `${id}:${code}`),
      now,
      now + CODE_TTL_MS,
      now - CODE_GAP_MS,
      now - 3_600_000
    )
    .run()
  if (!meta.changes)
    throw new SwapHttpError(
      429,
      "Too many codes for this address. Wait a minute, or an hour if you have asked several times."
    )
  return { id, code }
}

export const deleteChallenge = (db: D1Database, id: string) =>
  db.prepare("DELETE FROM login_codes WHERE id = ?1").bind(id).run()

/** The address a code proves, or an error. A code works once. */
export async function redeemChallenge(
  db: D1Database,
  secret: string,
  id: string,
  code: string,
  now: number
): Promise<string> {
  const wrong = new SwapHttpError(
    400,
    "That code is wrong or has expired. Ask for a new one."
  )
  // The attempt is counted before the comparison, in one statement.
  const row = await db
    .prepare(
      `UPDATE login_codes SET attempts = attempts + 1
       WHERE id = ?1 AND attempts < ${CODE_ATTEMPTS} AND expires_at > ?2
       RETURNING email, code_hash`
    )
    .bind(id, now)
    .first<{ email: string; code_hash: string }>()
  if (!row) throw wrong
  if (
    !sameBytes(utf8(await hmac(secret, `${id}:${code}`)), utf8(row.code_hash))
  )
    throw wrong
  // Two right answers at once: only the one that deletes the row signs in.
  const { meta } = await deleteChallenge(db, id)
  if (!meta.changes) throw wrong
  return row.email
}

/** The student for a proven address, made if new, and a session token. */
export async function signIn(
  db: D1Database,
  secret: string,
  email: string,
  purgeAt: number,
  now: number
): Promise<string> {
  const student = await db
    .prepare(
      `INSERT INTO students (id, email, created_at, expires_at, active_at)
       VALUES (?1, ?2, ?3, ?4, ?3)
       ON CONFLICT (email) DO UPDATE
       SET expires_at = max(students.expires_at, excluded.expires_at),
         active_at = excluded.active_at
       RETURNING id, blocked_at, created_at`
    )
    // The same id if they delete the account and come back, so limits hold.
    .bind(await hmac(secret, `student:${email}`), email, now, purgeAt)
    .first<{ id: string; blocked_at: number | null; created_at: number }>()
  if (!student) throw new Error("student upsert returned nothing")
  if (student.blocked_at !== null) throw new BlockedError()
  const token = toBase64Url(crypto.getRandomValues(new Uint8Array(32)))
  await db.batch([
    db
      .prepare(
        "INSERT INTO sessions (token_hash, student_id, expires_at) VALUES (?1, ?2, ?3)"
      )
      .bind(await sha256(token), student.id, now + SESSION_MS),
    logActivity(
      db,
      student.id,
      [student.created_at === now ? "registered" : "signed_in"],
      now
    )
  ])
  return token
}

export class BlockedError extends SwapHttpError {
  constructor() {
    super(
      403,
      "This account is blocked from Index Marketplace after several reports."
    )
  }
}

export const readToken = (request: Request) =>
  request.headers
    .get("cookie")
    ?.match(/(?:^|;\s*)ntumods_swap=([A-Za-z0-9_-]+)/)?.[1] ?? null

export interface Student {
  id: string
  email: string
  name: string | null
  telegram: string | null
  auto_accept: number
  consent_version: string | null
  expires_at: number
  blocked_at: number | null
  active_at: number | null
  /** A match said they never replied; cleared by the next thing they do. */
  auto_hold: number
}

export async function readSession(
  db: D1Database,
  request: Request,
  now: number
): Promise<Student | null> {
  const token = readToken(request)
  if (!token) return null
  return db
    .prepare(
      `SELECT s.id, s.email, s.name, s.telegram, s.auto_accept, s.consent_version,
         s.expires_at, s.blocked_at, s.active_at, s.auto_hold
       FROM sessions x JOIN students s ON s.id = x.student_id
       WHERE x.token_hash = ?1 AND x.expires_at > ?2`
    )
    .bind(await sha256(token), now)
    .first<Student>()
}

export async function endSession(
  db: D1Database,
  request: Request,
  now: number
) {
  const token = readToken(request)
  if (!token) return
  const ended = await db
    .prepare("DELETE FROM sessions WHERE token_hash = ?1 RETURNING student_id")
    .bind(await sha256(token))
    .first<{ student_id: string }>()
  if (ended) await logActivity(db, ended.student_id, ["signed_out"], now).run()
}

export const markActive = (db: D1Database, studentId: string, now: number) =>
  db
    .prepare("UPDATE students SET active_at = ?1, auto_hold = 0 WHERE id = ?2")
    .bind(now, studentId)

/** An empty token clears the cookie. */
export const sessionCookie = (request: Request, token: string) =>
  `${COOKIE}=${token}; Path=/api/swaps; HttpOnly; SameSite=Strict; Max-Age=${token ? SESSION_MS / 1000 : 0}${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`
