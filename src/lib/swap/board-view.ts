/** How the Browse tab groups, filters and sorts the public board. */
import { MODULE_FACULTY } from "@/lib/module-constants"
import { searchModules } from "@/lib/module-search"

import type { BoardOffer, IndexRef, SwapBoard, TakenSwap } from "./types"

export interface BoardFilters {
  query: string
  levels: string[]
  schools: string[]
}

export interface BoardContext {
  titles: Map<string, string>
  /** Module code -> school. */
  schools: Map<string, string>
  /** The current timetable plan: module code -> index held. */
  plan: Record<string, string>
  watched: string[]
  /** Whether the plan's modules count as theirs, as watched ones always do. */
  fromTimetable: boolean
  /** Current-semester modules with more than one index. */
  swappable: Set<string>
}

export interface Group {
  code: string
  /** Empty for a module of theirs that nobody has posted for. */
  offers: BoardOffer[]
  taken: TakenSwap[]
  /** Open requests across the offers. */
  requests: number
  /** When an offer last changed. */
  latest: number
  /** Watched, or in their timetable unless turned off: listed on its own, first. */
  mine: boolean
  /** The index they hold, when someone here wants it. */
  wanted: string | null
}

export const levelOf = (code: string) => code.match(/\d/)?.[0] ?? ""

export const holds = (plan: Record<string, string>, ref: IndexRef) =>
  plan[ref.code] === ref.index

/** The wanted index this student holds, if any. */
export function heldWant(
  offer: BoardOffer,
  plan: Record<string, string>
): IndexRef | null {
  const want = offer.wants.find(([code, index]) => holds(plan, { code, index }))
  return want ? { code: want[0], index: want[1] } : null
}

const list = <T extends string>(
  value: string | null,
  valid: (v: T) => boolean
) => (value?.split(",") ?? []).filter((v): v is T => valid(v as T))

/** `?level=&school=`, ignoring values it does not know. */
export function parseBoardParams(
  params: URLSearchParams
): Omit<BoardFilters, "query"> {
  return {
    levels: list(params.get("level"), (v) => /^[1-7]$/.test(v)),
    schools: list(params.get("school"), (v) => Object.hasOwn(MODULE_FACULTY, v))
  }
}

export function groupBoard(
  board: Pick<SwapBoard, "offers" | "recentlyTaken">,
  { query, levels, schools }: BoardFilters,
  {
    titles,
    plan,
    watched,
    fromTimetable,
    schools: schoolOf,
    swappable
  }: BoardContext
): Group[] {
  const q = query.trim().toUpperCase()
  const allowed = (code: string) =>
    (levels.length === 0 || levels.includes(levelOf(code))) &&
    (schools.length === 0 || schools.includes(schoolOf.get(code) ?? ""))
  const mine = new Set([
    ...(fromTimetable ? Object.keys(plan) : []),
    ...watched
  ])

  // Search only the modules on the board or theirs: this runs per filter.
  const matchedBy: Record<string, string> = q
    ? searchModules(
        [...new Set([...board.offers.map((o) => o.code), ...mine])].map(
          (code) => ({
            code,
            title: titles.get(code) ?? "",
            categories: []
          })
        ),
        query
      ).matchedBy
    : {}
  const codeRank = (code: string) => {
    const how = matchedBy[code]
    if (!how) return undefined
    return how === "code" ? 0 : 1
  }
  const matchesIndex = ({ code, index }: IndexRef) =>
    !!q &&
    (index.toUpperCase().startsWith(q) ||
      `${code} ${index}`.toUpperCase().startsWith(q))
  const matchRank = (ref: IndexRef): number | undefined => {
    if (!q) return 0
    return codeRank(ref.code) ?? (matchesIndex(ref) ? 2 : undefined)
  }

  const rankOf = new Map<string, number>()
  const groups = new Map<string, Group>()
  const groupOf = (code: string) => {
    let group = groups.get(code)
    if (!group)
      groups.set(
        code,
        (group = {
          code,
          offers: [],
          taken: board.recentlyTaken.filter((taken) => taken.a.code === code),
          requests: 0,
          latest: 0,
          mine: mine.has(code),
          wanted: null
        })
      )
    return group
  }
  for (const offer of board.offers) {
    const { code } = offer
    if (!allowed(code)) continue
    const ranks = [matchRank(offer)]
    for (const [wantCode, index] of offer.wants)
      ranks.push(matchRank({ code: wantCode, index }))
    const matched = ranks.filter((rank): rank is number => rank !== undefined)
    if (!matched.length) continue
    const group = groupOf(code)
    group.offers.push(offer)
    group.requests += offer.count
    group.latest = Math.max(group.latest, offer.updatedAt)
    group.wanted ??= heldWant(offer, plan)?.index ?? null
    const rank = Math.min(...matched)
    rankOf.set(code, Math.min(rankOf.get(code) ?? rank, rank))
  }
  // Theirs show even with no offers, or a watched one would seem to be lost.
  // A one-index module has nothing to swap into, so it is left out.
  for (const code of mine) {
    if (!titles.has(code) || !allowed(code) || !swappable.has(code)) continue
    const rank = q ? codeRank(code) : 0
    if (rank === undefined) continue
    rankOf.set(code, Math.min(rankOf.get(code) ?? rank, rank))
    groupOf(code)
  }

  const wantsMine = (offer: BoardOffer) => Number(!!heldWant(offer, plan))
  for (const { offers } of groups.values())
    offers.sort(
      (a, b) =>
        wantsMine(b) - wantsMine(a) ||
        b.count - a.count ||
        b.updatedAt - a.updatedAt
    )

  return [...groups.values()].sort(
    (a, b) =>
      Number(b.mine) - Number(a.mine) ||
      (q ? (rankOf.get(a.code) ?? 3) - (rankOf.get(b.code) ?? 3) : 0) ||
      Number(!!b.wanted) - Number(!!a.wanted) ||
      b.requests - a.requests ||
      b.latest - a.latest ||
      a.code.localeCompare(b.code)
  )
}
