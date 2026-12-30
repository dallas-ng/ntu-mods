import { sgtDay } from "@/lib/singapore-time"
import { track } from "@/lib/analytics"
import { MODULE_CODE_INPUT } from "@/lib/module-code"
import { SWAP_PATH } from "@/lib/swap/config"
import { INDEX_INPUT } from "@/lib/swap/share"
import { choicesOf, type Choice } from "@/lib/swap/choices"
import type {
  IndexRef,
  MyMatch,
  MyRequest,
  SwapBoard,
  WantRef
} from "@/lib/swap/types"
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

/** One for each of `MAX_CHOICES`. */
export const ORDINALS = [
  "1st",
  "2nd",
  "3rd",
  "4th",
  "5th",
  "6th",
  "7th",
  "8th",
  "9th",
  "10th"
]

export interface Prefill {
  /** The module, when neither index is known yet. */
  code?: string
  have: IndexRef | null
  /** Favourite first. */
  wants: WantRef[]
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

/**
 * What to offer after a swap: the choices ranked above the index they got. None
 * for a swap we only assumed, or once they have asked for the module again.
 */
export function betterChoices(match: MyMatch, requests: MyRequest[]): Choice[] {
  const { status, assumed, closedAt, get } = match
  if (status !== "completed" || assumed || closedAt === null) return []
  const request = requests.find(({ id }) => id === match.requestId)
  const moved = requests.some(
    (r) => r.have.code === get.code && (isLive(r) || r.createdAt > closedAt)
  )
  if (!request || moved) return []
  const choices = choicesOf(request.wants)
  const got = choices.findIndex(({ indexes }) => indexes.includes(get.index))
  return choices.slice(0, Math.max(0, got))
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
