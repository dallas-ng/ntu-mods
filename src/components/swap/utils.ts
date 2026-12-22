import { SWAP_PATH } from "@/lib/swap/config"
import type { SwapPhase } from "@/lib/swap/phase"
import type { IndexRef, SwapBoard } from "@/lib/swap/types"
import { updatedLabel } from "@/lib/vacancy/format"

const CODE = /^[A-Z0-9]{2,10}$/
const INDEX = /^[A-Z0-9]{1,10}$/i

/** "SC2002:10234" -> its parts, or null. */
export function parseIndexRef(value: string | null): IndexRef | null {
  if (!value) return null
  const [code, index, extra] = value.trim().split(":")
  const upper = code?.toUpperCase() ?? ""
  if (extra !== undefined || !CODE.test(upper) || !INDEX.test(index ?? ""))
    return null
  return { code: upper, index }
}

export const sameIndex = (a: IndexRef, b: IndexRef) =>
  a.code === b.code && a.index === b.index

/** "SC2002 10234 for 10235": a swap stays in one module, so it is named once. */
export const swapLabel = (give: IndexRef, get: IndexRef) =>
  `${give.code} ${give.index} for ${get.index}`

export interface Prefill {
  have: IndexRef | null
  wants: IndexRef[]
}

/**
 * `?have=SC2002:10234&want=SC2002:10235`; `want` may repeat. A swap stays in
 * one module, so a wanted index of another one is dropped.
 */
export function parsePrefill(params: URLSearchParams): Prefill {
  const wants: IndexRef[] = []
  for (const value of params.getAll("want")) {
    const ref = parseIndexRef(value)
    if (ref && !wants.some((w) => sameIndex(w, ref))) wants.push(ref)
  }
  const have = parseIndexRef(params.get("have"))
  const code = have?.code ?? wants[0]?.code
  return { have, wants: wants.filter((want) => want.code === code) }
}

/** The swap page with the form filled in. */
export function swapHref({ have, want }: { have?: IndexRef; want?: IndexRef }) {
  const query = ["tab=mine"]
  if (have) query.push(`have=${have.code}:${have.index}`)
  if (want) query.push(`want=${want.code}:${want.index}`)
  return `${SWAP_PATH}?${query.join("&")}`
}

const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "Asia/Singapore"
})

const TIME = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Asia/Singapore"
})

export const sgtDay = (at: number) => DAY.format(at)
export const sgtDayTime = (at: number) => TIME.format(at)

export function phaseCopy(
  phase: SwapPhase,
  { matchingOpensAt, closesAt }: Pick<SwapBoard, "matchingOpensAt" | "closesAt">
): string {
  if (phase === "closed") return "Opens when registration does. You can browse."
  if (phase === "posting")
    return matchingOpensAt === null
      ? "Post now. Matching starts with add/drop."
      : `Post now. Matching starts on ${sgtDay(matchingOpensAt)}.`
  if (phase === "matching")
    // closesAt is an exclusive midnight, so the last day is the one before.
    return closesAt === null
      ? "Matching now"
      : `Matching now, until ${sgtDay(closesAt - 1)}`
  return "Add/drop has ended. Browse only."
}

/** "Taken 5 min ago", on the same steps as "Updated 5 min ago". */
export const agoLabel = (prefix: string, at: number, now: number) =>
  updatedLabel(at, now).replace("Updated", prefix)
