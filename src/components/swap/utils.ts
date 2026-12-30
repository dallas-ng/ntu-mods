import { SINGAPORE_TIME_ZONE } from "@/lib/singapore-time"
import { track } from "@/lib/analytics"
import { MODULE_CODE_INPUT } from "@/lib/module-code"
import { SWAP_PATH } from "@/lib/swap/config"
import { INDEX_INPUT } from "@/lib/swap/share"
import type { IndexRef, MyMatch, MyRequest, SwapBoard } from "@/lib/swap/types"
import { updatedLabel } from "@/lib/vacancy/format"

/** "SC2002:10234" -> its parts, or null. */
function parseIndexRef(value: string | null): IndexRef | null {
  if (!value) return null
  const [code, index, extra] = value.trim().split(":")
  const upper = code?.toUpperCase() ?? ""
  if (
    extra !== undefined ||
    !MODULE_CODE_INPUT.test(upper) ||
    !INDEX_INPUT.test(index ?? "")
  )
    return null
  return { code: upper, index }
}

export const sameIndex = (a: IndexRef, b: IndexRef) =>
  a.code === b.code && a.index === b.index

export const ORDINALS = ["1st", "2nd", "3rd", "4th", "5th"]

/** "SC2002 10234 for 10235": a swap stays in one module, so it is named once. */
export const swapLabel = (give: IndexRef, get: IndexRef) =>
  `${give.code} ${give.index} for ${get.index}`

export interface Prefill {
  /** The module, when neither index is known yet. */
  code?: string
  have: IndexRef | null
  wants: IndexRef[]
  /** The waiting request being edited, which posting replaces. */
  edit?: string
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

/** The swap page with a new request open, filled in. */
export function swapHref({ have, want }: { have?: IndexRef; want?: IndexRef }) {
  const query: string[] = []
  if (have) query.push(`have=${have.code}:${have.index}`)
  if (want) query.push(`want=${want.code}:${want.index}`)
  return `${SWAP_PATH}?${query.join("&")}`
}

const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: SINGAPORE_TIME_ZONE
})

const TIME = new Intl.DateTimeFormat("en-GB", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: SINGAPORE_TIME_ZONE
})

export const sgtDay = (at: number) => DAY.format(at)
/** Joined here: browsers differ on what goes between a day and a time. */
export const sgtDayTime = (at: number) =>
  `${DAY.format(at)}, ${TIME.format(at)}`

/** "19 hr left": days from two on, minutes in the last hour. Rounds down. */
export function timeLeft(at: number, now: number) {
  const minutes = Math.floor((at - now) / 60_000)
  if (minutes < 1) return "Time is up"
  if (minutes < 60) return `${minutes} min left`
  const hours = Math.floor(minutes / 60)
  return hours < 48 ? `${hours} hr left` : `${Math.floor(hours / 24)} days left`
}

/** Waiting on this student, which holds back a new request on the server too. */
export const owesAnswer = (match: MyMatch, now: number) =>
  match.asking ||
  (match.status === "proposed" && !match.iAccepted && match.expiresAt > now)

/** Still going: a module can have one of these at a time. */
export const isLive = ({ status }: MyRequest) =>
  status !== "done" && status !== "cancelled"

/** "10061", "10061 or 10062", "10061, 10062 or 10063". */
export const orList = (items: string[]) =>
  items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} or ${items.at(-1)}`

/**
 * What to offer after a swap: the choices ranked above the index they got. None
 * for a swap we only assumed, or once they have asked for the module again.
 */
export function betterChoices(match: MyMatch, requests: MyRequest[]): string[] {
  const { status, assumed, closedAt, get } = match
  if (status !== "completed" || assumed || closedAt === null) return []
  const request = requests.find(({ id }) => id === match.requestId)
  const moved = requests.some(
    (r) => r.have.code === get.code && (isLive(r) || r.createdAt > closedAt)
  )
  if (!request || moved) return []
  const wants = request.wants.map(({ index }) => index)
  return wants.slice(0, Math.max(0, wants.indexOf(get.index)))
}

/** One at a time: a new one takes the place of the last. */
export const SWAP_TOAST = { id: "swap" }

/** A student starting on a request, once however many dialogs it takes. */
export const trackFormOpened = (
  source: "new" | "swap" | "all_indexes" | "module" | "edit" | "link" | "share",
  code?: string
) => track("index_swap_form_opened", { source, module_code: code })

export const students = (count: number) =>
  `${count} ${count === 1 ? "student" : "students"}`

/** Where the semester is, and its dates. closesAt is an exclusive midnight. */
export function phaseText({
  phase,
  opensAt,
  addDropAt,
  closesAt
}: Pick<SwapBoard, "phase" | "opensAt" | "addDropAt" | "closesAt">) {
  if (opensAt === null || addDropAt === null || closesAt === null)
    return { title: "Not open yet", detail: "You can browse until then." }
  const opens = sgtDay(opensAt)
  const addDrop = sgtDay(addDropAt)
  const closes = sgtDay(closesAt - 1)
  return {
    closed: {
      title: `Opens ${opens}`,
      detail: `Agree a swap from ${opens}, then swap when the add/drop period starts on ${addDrop}.`
    },
    early: {
      title: `Open now until ${closes}`,
      detail: `Agree a swap now, then swap when the add/drop period starts on ${addDrop}.`
    },
    add_drop: {
      title: `Open now until ${closes}`,
      detail:
        "The add/drop period is on, so you can swap as soon as you both agree."
    },
    ended: {
      title: `Closed on ${closes}`,
      detail: "The add/drop period is over. You can still browse."
    }
  }[phase]
}

/** "Taken 5 min ago", on the same steps as "Updated 5 min ago". */
export const agoLabel = (prefix: string, at: number, now: number) =>
  updatedLabel(at, now).replace("Updated", prefix)
