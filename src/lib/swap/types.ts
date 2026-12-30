/** The index swap API's shapes, shared by the routes and the page. */
import type { SwapPhase } from "./phase"

/** One class index of one module. */
export interface IndexRef {
  code: string
  index: string
}

/** An index someone wants, and its place in their ranked list of choices. */
export interface WantRef extends IndexRef {
  /** 1 is the favourite. Those with the same number are wanted equally. */
  choice?: number
  /** The choice is "any index at this time". */
  any?: boolean
}

/** `[code, index, how many people]` */
type BoardWant = [code: string, index: string, count: number]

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
  opensAt: number | null
  addDropAt: number | null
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

export interface MyWant extends WantRef {
  /** When we last emailed that it had a vacancy. */
  vacancyEmailedAt: number | null
}

export interface MyRequest {
  id: string
  have: IndexRef
  /** Favourite first. */
  wants: MyWant[]
  status: RequestStatus
  createdAt: number
}

/** How to reach a match: their Telegram username if connected, else email. */
export type MatchContact = { name: string | null } & (
  { telegram: string; email: null } | { telegram: null; email: string }
)

export interface MyMatch {
  id: string
  requestId: string
  status: MatchStatus
  give: IndexRef
  get: IndexRef
  /** Whether each side has accepted. */
  iAccepted: boolean
  theyAccepted: boolean
  /** Proposed: answer by then. Accepted: we ask, or stop asking, then. */
  expiresAt: number
  closedAt: number | null
  /** Accepted, and we are waiting to hear whether the swap happened. */
  asking: boolean
  /** Completed because nobody answered. */
  assumed: boolean
  /** "It did not happen" can still be said. */
  canUndo: boolean
  /** Only once both have accepted, and until the match closes. */
  contact: MatchContact | null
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
      /** Their proven username, which a match sees instead of the email. */
      telegram: string | null
      /** Telegram can be connected. */
      telegramReady: boolean
      autoAccept: boolean
      /** Auto accept is on but not counting until they do something. */
      autoAcceptPaused: boolean
      /**
       * They have had the most contacts allowed: no new matches until then, or
       * at all this semester when `until` is null.
       */
      contactLimit: { until: number | null } | null
      /** When we delete this account. */
      expiresAt: number
      requests: MyRequest[]
      matches: MyMatch[]
    }

export type SignedIn = Extract<SwapMe, { signedIn: true }>

export type MatchAction =
  | "accept"
  | "decline"
  | "completed"
  | "failed"
  /** Failed, and the other student never replied. */
  | "no_reply"
  | "waiting"
  | "undo"
/** What can be said about an accepted or closed match. */
export type OutcomeAction = Exclude<MatchAction, "accept" | "decline">

/** POST /api/swaps/answer: one match, for the holder of an emailed link. */
export interface SwapAnswer {
  give: IndexRef
  get: IndexRef
  status: MatchStatus
  assumed: boolean
  canUndo: boolean
}

export type ReportReason = "not_holding" | "abuse"
