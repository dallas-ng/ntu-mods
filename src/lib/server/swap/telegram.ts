import {
  fromBase64Url,
  hmac,
  sameBytes,
  sha256,
  utf8
} from "@/lib/server/crypto"
import { HOUR_MS, SWAP_PATH } from "@/lib/swap/config"
import type { MatchContact } from "@/lib/swap/types"

import { SwapHttpError } from "./errors"

/**
 * Proves a student's Telegram username with Telegram's own login (OpenID
 * Connect, authorisation code with PKCE), so a match can be given it instead of
 * their email. https://core.telegram.org/widgets/login
 */

const ISSUER = "https://oauth.telegram.org"
/** Where Telegram sends them back. Registered with @BotFather. */
const RETURN_PATH = `${SWAP_PATH}/telegram`
const USERNAME = /^[A-Za-z][A-Za-z0-9_]{3,31}$/

const configured = (env: WorkerEnv) =>
  !!(env.TELEGRAM_CLIENT_ID && env.TELEGRAM_CLIENT_SECRET)

/** In dev without a bot, a stand-in connects "@dev_student". */
export const telegramReady = (env: WorkerEnv) =>
  configured(env) || import.meta.env.DEV

const returnUrl = (request: Request) =>
  new URL(RETURN_PATH, request.url).toString()

/** Only good for this student, and only until it runs out. */
const signState = async (secret: string, studentId: string, until: number) =>
  `${until}.${await hmac(secret, `telegram-state:${studentId}:${until}`)}`

const verifierFor = (secret: string, state: string) =>
  hmac(secret, `telegram-verifier:${state}`)

/** The Telegram page to send this student to. */
export async function startTelegram(
  env: WorkerEnv,
  request: Request,
  secret: string,
  studentId: string,
  now: number
): Promise<string> {
  const state = await signState(secret, studentId, now + HOUR_MS)
  if (!configured(env))
    return `${returnUrl(request)}?${new URLSearchParams({ code: "dev", state })}`
  return `${ISSUER}/auth?${new URLSearchParams({
    client_id: env.TELEGRAM_CLIENT_ID!,
    redirect_uri: returnUrl(request),
    response_type: "code",
    scope: "openid profile",
    state,
    code_challenge: await sha256(await verifierFor(secret, state)),
    code_challenge_method: "S256"
  })}`
}

interface Claims {
  iss?: unknown
  aud?: unknown
  exp?: unknown
  sub?: unknown
  preferred_username?: unknown
}

function readClaims(idToken: unknown): Claims | null {
  if (typeof idToken !== "string") return null
  const bytes = fromBase64Url(idToken.split(".")[1] ?? "")
  try {
    return bytes && JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    return null
  }
}

/** The Telegram account behind the code Telegram sent them back with. */
export async function finishTelegram(
  env: WorkerEnv,
  request: Request,
  secret: string,
  studentId: string,
  { code, state }: { code?: unknown; state?: unknown },
  now: number
): Promise<{ username: string; key: string }> {
  const failed = new SwapHttpError(
    400,
    "Telegram did not confirm it is you. Close this and connect again."
  )
  if (typeof code !== "string" || !code || typeof state !== "string")
    throw failed
  const until = Number(state.split(".", 1)[0])
  if (
    !(until > now) ||
    !sameBytes(utf8(state), utf8(await signState(secret, studentId, until)))
  )
    throw failed

  if (!configured(env)) {
    if (!import.meta.env.DEV)
      throw new SwapHttpError(503, "Telegram is not set up yet.")
    return { username: "dev_student", key: `dev:${studentId}` }
  }

  const id = env.TELEGRAM_CLIENT_ID!
  let reply: { id_token?: unknown } | null = null
  try {
    const res = await fetch(`${ISSUER}/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${id}:${env.TELEGRAM_CLIENT_SECRET}`)}`
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: returnUrl(request),
        client_id: id,
        code_verifier: await verifierFor(secret, state)
      }),
      signal: AbortSignal.timeout(8000)
    })
    if (res.ok) reply = await res.json()
    else console.error(`[swaps] Telegram token request: ${res.status}`)
  } catch {
    throw new SwapHttpError(502, "We could not reach Telegram. Try again.")
  }
  // The token comes straight from Telegram over TLS, never through the
  // browser, which is what vouches for it (OpenID Connect Core 3.1.3.7).
  const claims = readClaims(reply?.id_token)
  if (
    !claims ||
    claims.iss !== ISSUER ||
    String(claims.aud) !== id ||
    !(Number(claims.exp) * 1000 > now) ||
    !claims.sub
  )
    throw failed
  const username = claims.preferred_username
  if (typeof username !== "string" || !USERNAME.test(username))
    throw new SwapHttpError(
      400,
      "Your Telegram account has no username. Add one in Telegram under Settings, then connect again."
    )
  return { username, key: await hmac(secret, `telegram:${claims.sub}`) }
}

/** `null` disconnects. One Telegram account belongs to one student. */
export async function saveTelegram(
  db: D1Database,
  studentId: string,
  account: { username: string; key: string } | null
) {
  try {
    await db
      .prepare(
        "UPDATE students SET telegram = ?1, telegram_key = ?2 WHERE id = ?3"
      )
      .bind(account?.username ?? null, account?.key ?? null, studentId)
      .run()
  } catch (error) {
    if (String(error).includes("UNIQUE constraint failed"))
      throw new SwapHttpError(
        409,
        "That Telegram account is already connected to another NTU email."
      )
    throw error
  }
}

/** What a match is given: the username when there is one, else the email. */
export const contactOf = (them: {
  name: string | null
  telegram: string | null
  email: string
}): MatchContact =>
  them.telegram
    ? { name: them.name, telegram: them.telegram, email: null }
    : { name: them.name, telegram: null, email: them.email }
