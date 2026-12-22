/** How the Browse tab groups, filters and sorts the public board. */
import { MODULE_FACULTY } from "@/lib/module-constants"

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
  favourites: string[]
  watched: string[]
}

export interface Group {
  code: string
  offers: BoardOffer[]
  taken: TakenSwap[]
  /** Open requests across the offers. */
  requests: number
  /** When an offer last changed. */
  latest: number
  /** In their timetable or favourites, or watched: listed on its own, first. */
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

function matcher(query: string, titles: Map<string, string>) {
  const q = query.trim().toUpperCase()
  return ({ code, index }: IndexRef) =>
    !q ||
    `${code} ${index}`.toUpperCase().includes(q) ||
    (titles.get(code)?.toUpperCase().includes(q) ?? false)
}

export function groupBoard(
  board: Pick<SwapBoard, "offers" | "recentlyTaken">,
  { query, levels, schools }: BoardFilters,
  { titles, plan, favourites, watched, schools: schoolOf }: BoardContext
): Group[] {
  const hit = matcher(query, titles)
  const groups = new Map<string, Group>()
  for (const offer of board.offers) {
    const { code } = offer
    if (levels.length > 0 && !levels.includes(levelOf(code))) continue
    if (schools.length > 0 && !schools.includes(schoolOf.get(code) ?? ""))
      continue
    if (
      !hit(offer) &&
      !offer.wants.some(([c, index]) => hit({ code: c, index }))
    )
      continue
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
          mine:
            code in plan || favourites.includes(code) || watched.includes(code),
          wanted: null
        })
      )
    group.offers.push(offer)
    group.requests += offer.count
    group.latest = Math.max(group.latest, offer.updatedAt)
    group.wanted ??= heldWant(offer, plan)?.index ?? null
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
      Number(!!b.wanted) - Number(!!a.wanted) ||
      b.requests - a.requests ||
      b.latest - a.latest ||
      a.code.localeCompare(b.code)
  )
}
