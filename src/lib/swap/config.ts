/**
 * Index swap settings used by both the browser and the Worker.
 * docs/index-swap.md
 */

/**
 * Turns on the nav link, sitemap entry, module page column and indexing. The
 * page itself always exists, unlinked. Flip it once email sending is set up
 * (see "Going live" in docs/index-swap.md).
 */
export const INDEX_SWAP_LIVE: boolean = false

export const SWAP_PATH = "/index-swap"

/** Bump when the consent wording changes: everyone is asked again. */
export const CONSENT_VERSION = "2026-12-22"

export const MAX_WANTS = 5
export const MAX_LIVE_REQUESTS = 8
export const MAX_WATCHES = 10
export const NAME_MAX = 40

/** How long to accept a match, until we ask how it went, and then to answer. */
export const MATCH_TTL_MS = 24 * 60 * 60_000
/** Auto accept pauses for a student who has done nothing for this long. */
export const AUTO_ACCEPT_IDLE_MS = 3 * 24 * 60 * 60_000
/** Accounts and requests are deleted this long after add/drop ends. */
export const RETENTION_DAYS = 30

/** Student addresses only. No "+", so one inbox is one account. */
const EMAIL = /^[a-z0-9][a-z0-9._-]{0,63}@e\.ntu\.edu\.sg$/

/** The trimmed, lowercase address, or null if it is not a student one. */
export function parseStudentEmail(value: unknown): string | null {
  if (typeof value !== "string") return null
  const email = value.trim().toLowerCase()
  return EMAIL.test(email) ? email : null
}

/**
 * A display name goes into email to another student, so only letters and the
 * punctuation names use: no links, digits or markup.
 */
const NAME = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u

/** The tidied name, null for none given, or undefined if it is not allowed. */
export function parseName(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null
  if (typeof value !== "string") return undefined
  const name = value.normalize("NFC").trim().replace(/ +/g, " ")
  if (!name) return null
  return name.length <= NAME_MAX && NAME.test(name) ? name : undefined
}
