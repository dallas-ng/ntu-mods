/** The index swap API's shapes, shared by the routes and the page. */
import type { SwapPhase } from "./phase"

/** One class index of one module. */
export interface IndexRef {
  code: string
  index: string
}

/** `[code, index, how many people]` */
export type BoardWant = [code: string, index: string, count: number]

/** Everyone offering one index, grouped, so no row points at one person's list. */
export interface BoardOffer extends IndexRef {
  /** Open requests offering this index. */
  count: number
  wants: BoardWant[]
  updatedAt: number
}

export interface TakenSwap {
  a: IndexRef
  b: IndexRef
  at: number
}

/** `[offering now, wanted now, taken ever, last updated, last taken or null]` */
export type IndexSwapStats = [
  offering: number,
  wanted: number,
  taken: number,
  updatedAt: number,
  takenAt: number | null
]

/** GET /api/swaps/board: public, one cached response for everyone. */
export interface SwapBoard {
  /** "2026_2", or null when there is no swap database yet. */
  semester: string | null
  phase: SwapPhase
  matchingOpensAt: number | null
  closesAt: number | null
  offers: BoardOffer[]
  /** Newest first, last 7 days, at most 50. */
  recentlyTaken: TakenSwap[]
  /** Code -> index -> stats. */
  stats: Record<string, Record<string, IndexSwapStats>>
}

export type RequestStatus = "open" | "matched" | "stale" | "done" | "cancelled"
export type MatchStatus =
  "proposed" | "accepted" | "completed" | "declined" | "expired" | "failed"

export interface MyRequest {
  id: string
  have: IndexRef
  /** Favourite first. */
  wants: IndexRef[]
  status: RequestStatus
  createdAt: number
  updatedAt: number
}

export interface MyMatch {
  id: string
  requestId: string
  status: MatchStatus
  give: IndexRef
  get: IndexRef
  /** Whether each side has accepted. */
  iAccepted: boolean
  theyAccepted: boolean
  createdAt: number
  /** Proposed: answer by then. Accepted: confirm by then. */
  expiresAt: number
  closedAt: number | null
  /** Only once both have accepted, and until the match closes. */
  contact: { email: string; name: string | null } | null
}

export interface MyWatch extends IndexRef {
  createdAt: number
}

/** GET /api/swaps/me, and the reply to every change, so the page has one state. */
export type SwapMe =
  | {
      signedIn: false
      /** False until email, secrets and Turnstile are all set up. */
      signInReady: boolean
      turnstileSiteKey: string | null
    }
  | {
      signedIn: true
      /** Opted in to the current consent version. */
      onboarded: boolean
      email: string
      name: string | null
      autoAccept: boolean
      /** When we delete this account. */
      expiresAt: number
      requests: MyRequest[]
      matches: MyMatch[]
      watches: MyWatch[]
    }

export type MatchAction = "accept" | "decline" | "completed" | "failed"
export type ReportReason = "no_reply" | "not_holding" | "abuse"

/** Every failed call: a sentence that can be shown as is. */
export interface SwapError {
  error: string
}
