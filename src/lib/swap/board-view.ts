/** How the Browse tab groups, filters and sorts the public board. */
import { ownSessions } from "@/lib/common-lecture"
import { MODULE_FACULTY } from "@/lib/module-constants"

import type { BoardOffer, IndexRef, SwapBoard, TakenSwap } from "./types"

export const PRESETS = [
  "mine",
  "modules",
  "watching",
  "cross",
  "taken"
] as const
export type Preset = (typeof PRESETS)[number]

export const SORTS = ["active", "latest", "code"] as const
export type SwapSort = (typeof SORTS)[number]

export interface BoardFilters {
  query: string
  show: Preset | null
  levels: string[]
  schools: string[]
  days: number[]
  sort: SwapSort
}

export interface BoardContext {
  titles: Map<string, string>
  /** Module code -> school. */
  schools: Map<string, string>
  /** The current timetable plan: module code -> index held. */
  plan: Record<string, string>
  favourites: string[]
  /** Indexes with a vacancy alert. */
  watches: IndexRef[]
  /** The season's classes, needed only by the day filter. */
  indexes?: Record<string, Record<string, Index[]>>
}

export interface Group {
  code: string
  offers: BoardOffer[]
  taken: TakenSwap[]
  /** Open requests across the offers. */
  requests: number
  /** When an offer last changed or a swap was taken. */
  latest: number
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

/** `?show=&level=&school=&day=&sort=`, ignoring values it does not know. */
export function parseBoardParams(
  params: URLSearchParams
): Omit<BoardFilters, "query"> {
  const show = params.get("show") as Preset
  const sort = params.get("sort") as SwapSort
  return {
    show: PRESETS.includes(show) ? show : null,
    sort: SORTS.includes(sort) ? sort : "active",
    levels: list(params.get("level"), (v) => /^[1-7]$/.test(v)),
    schools: list(params.get("school"), (v) =>
      Object.hasOwn(MODULE_FACULTY, v)
    ),
    days: list(params.get("day"), (v) => /^[1-7]$/.test(v)).map(Number)
  }
}

function matcher(query: string, titles: Map<string, string>) {
  const q = query.trim().toUpperCase()
  return ({ code, index }: IndexRef) =>
    !q ||
    `${code} ${index}`.toUpperCase().includes(q) ||
    (titles.get(code)?.toUpperCase().includes(q) ?? false)
}

/**
 * Whether the offered index's own classes all fall on the chosen days. Classes
 * every index shares, usually the lectures, stay put whichever one you take.
 */
function dayFilter(days: number[], indexes: BoardContext["indexes"]) {
  const own = new Map<string, Record<string, Index[]>>()
  return ({ code, index }: BoardOffer) => {
    let classes = own.get(code)
    if (!classes) own.set(code, (classes = ownSessions(indexes?.[code] ?? {})))
    const timed = classes[index]?.filter((c) => c.day) ?? []
    return timed.length > 0 && timed.every((c) => days.includes(c.day))
  }
}

export function groupBoard(
  board: Pick<SwapBoard, "offers" | "recentlyTaken">,
  { query, show, levels, schools, days, sort }: BoardFilters,
  context: BoardContext
): Group[] {
  const { titles, plan, favourites, watches, indexes } = context
  const hit = matcher(query, titles)
  const onDays = dayFilter(days, indexes)
  const watched = (ref: IndexRef) =>
    watches.some((w) => w.code === ref.code && w.index === ref.index)

  const moduleShown = (code: string) =>
    (levels.length === 0 || levels.includes(levelOf(code))) &&
    (schools.length === 0 ||
      schools.includes(context.schools.get(code) ?? "")) &&
    (show !== "modules" || code in plan) &&
    (show !== "taken" ||
      board.recentlyTaken.some((taken) => taken.a.code === code))

  const offerShown = (offer: BoardOffer) => {
    if (show === "mine" && !heldWant(offer, plan)) return false
    if (show === "cross" && offer.wants.every(([code]) => code === offer.code))
      return false
    if (show === "watching" && !favourites.includes(offer.code))
      if (!watched(offer)) return false
    if (days.length > 0 && !onDays(offer)) return false
    return (
      hit(offer) || offer.wants.some(([code, index]) => hit({ code, index }))
    )
  }

  // A completed swap offers nothing, so filters about offers leave it out.
  const takenShown = ({ a, b }: TakenSwap) => {
    if (show === "mine" || show === "cross" || days.length > 0) return false
    if (show === "watching" && !favourites.includes(a.code))
      if (!watched(a) && !watched(b)) return false
    return hit(a) || hit(b)
  }

  const groups = new Map<string, Group>()
  const group = (code: string) => {
    let found = groups.get(code)
    if (!found)
      groups.set(
        code,
        (found = { code, offers: [], taken: [], requests: 0, latest: 0 })
      )
    return found
  }
  for (const offer of board.offers) {
    if (!moduleShown(offer.code) || !offerShown(offer)) continue
    const found = group(offer.code)
    found.offers.push(offer)
    found.requests += offer.count
    found.latest = Math.max(found.latest, offer.updatedAt)
  }
  for (const taken of board.recentlyTaken) {
    if (!moduleShown(taken.a.code) || !takenShown(taken)) continue
    const found = group(taken.a.code)
    found.taken.push(taken)
    found.latest = Math.max(found.latest, taken.at)
  }

  const mine = (offer: BoardOffer) => Number(!!heldWant(offer, plan))
  for (const { offers } of groups.values())
    offers.sort(
      (a, b) =>
        mine(b) - mine(a) || b.count - a.count || b.updatedAt - a.updatedAt
    )

  const byCode = (a: Group, b: Group) => a.code.localeCompare(b.code)
  return [...groups.values()].sort((a, b) => {
    if (sort === "code") return byCode(a, b)
    const requests = sort === "active" ? b.requests - a.requests : 0
    return requests || b.latest - a.latest || byCode(a, b)
  })
}
