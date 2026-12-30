/**
 * Index swap settings used by both the browser and the Worker. Secrets, the off
 * switch and queries are in docs/deployment.md.
 */

/**
 * Turns on the nav link, sitemap entry, module page column and indexing. The
 * page itself always exists, unlinked.
 */
export const INDEX_SWAP_LIVE: boolean = true

/**
 * Puts the marketplace's banner on every page in place of the announcement, and
 * its video at the top of the landing page, until swaps close.
 */
export const SWAP_BANNER_LIVE: boolean = true

export const SWAP_PATH = "/index-marketplace"
/** Its first address, still in sent emails and shared links. */
export const OLD_SWAP_PATH = "/index-swap"
/** Where Telegram returns. Registered with @BotFather, so it did not move. */
export const TELEGRAM_RETURN_PATH = `${OLD_SWAP_PATH}/telegram`

/** The hours the vacancy schedule leaves out: the swap job runs on both. */
export const SWAP_CRON = "* 0,14-23 * * *"

/** Bump when the consent wording changes: everyone is asked again. */
export const CONSENT_VERSION = "2026-12-22"

/** Entries in a request's ranked list: a time, or an index. */
export const MAX_CHOICES = 10
/** Indexes across all of them. One time can have ten or more. */
export const MAX_WANTS = 50
export const MAX_LIVE_REQUESTS = 8
export const NAME_MAX = 40

/**
 * Stops one account from collecting addresses by swapping with everyone. Room
 * for a full set of modules and a few that fall through, and no more.
 */
export const SWAP_LIMITS = {
  /** Students whose contact one student can be given in 24 hours. */
  contactsPerDay: 5,
  /** And in 30 days, which is all of a semester's swaps. */
  contactsPerSemester: 15,
  /** New requests in 24 hours, replaced and cancelled ones included. */
  requestsPerDay: 20
}

/** Singapore dates, each including the whole of that day. */
export interface SwapDates {
  /** Requests open, and are matched from the start. */
  opens: string
  /** Students can swap in STARS from here. */
  addDropStarts: string
  /** Students who both accept before add/drop have until then to swap. */
  earlySwapsUntil: string
  /** Last day of add/drop. */
  closes: string
}

/**
 * Add the next semester here once its add/drop dates are out. One that is not
 * listed takes its dates from the academic calendar and `SWAP_DEFAULT_DAYS`.
 */
export const SWAP_DATES: Record<string, SwapDates> = {
  "2026_2": {
    opens: "2026-12-30",
    addDropStarts: "2027-01-11",
    earlySwapsUntil: "2027-01-13",
    closes: "2027-01-24"
  }
}

/** Counted from the Monday of teaching week 1, when add/drop starts. */
export const SWAP_DEFAULT_DAYS = {
  opensBefore: 7,
  /** Days of add/drop that students matched early get to swap. */
  earlySwaps: 3,
  addDrop: 14
}

export const SWAP_TIMING = {
  /** A sign-up step takes at least this long, so its button does not flicker. */
  signUpStepMs: 600,
  /** To accept a match found during add/drop. */
  acceptHours: 24,
  /** To accept one found before it, when fewer students check their email. */
  earlyAcceptHours: 48,
  /**
   * From both accepting until we ask whether they swapped, or later before
   * add/drop.
   */
  askAfterHours: 24,
  /** To answer that, before we assume they did. */
  answerHours: 24,
  /** Auto accept pauses for a student who has done nothing for this long. */
  autoAcceptIdleHours: 24,
  /** To say a swap did not happen after all, and to report a closed match. */
  undoDays: 7,
  reportDays: 7,
  /** Accounts and requests are deleted this long after add/drop ends. */
  retentionDays: 30
}

export const HOUR_MS = 3_600_000
export const DAY_MS = 24 * HOUR_MS

/** What every student address ends in. Sign-in adds it for them. */
export const STUDENT_EMAIL_SUFFIX = "@e.ntu.edu.sg"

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
