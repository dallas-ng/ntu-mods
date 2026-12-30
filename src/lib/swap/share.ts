import { MODULE_CODE_INPUT } from "@/lib/module-code"
import { wantedIndexes, type Choice } from "@/lib/swap/choices"
import { MAX_CHOICES, MAX_WANTS, SWAP_PATH } from "@/lib/swap/config"
import type { IndexRef } from "@/lib/swap/types"

/** What a shared link says: the index someone has and the ones they want. */
interface SharedSwap {
  have: IndexRef
  /** Favourite first. */
  wants: Choice[]
}

/** "SC2002 10234 for 10235": a swap stays in one module, so it is named once. */
export const swapLabel = (give: IndexRef, get: IndexRef) =>
  `${give.code} ${give.index} for ${get.index}`

export const INDEX_INPUT = /^[A-Z0-9]{1,10}$/

/**
 * Choices joined by "-", the indexes in one by ".", and "~" before a time:
 * "10235-~10236.10237". Links from before choices are plain indexes.
 */
const writeWants = (wants: Choice[]) =>
  wants
    .map(({ any, indexes }) => (any ? "~" : "") + indexes.join("."))
    .join("-")

function readWants(text: string, have: string | undefined): Choice[] {
  const seen = new Set([have])
  return text.split("-").flatMap((part) => {
    const any = part.startsWith("~")
    const indexes = part
      .slice(any ? 1 : 0)
      .split(".")
      .filter((index) => !seen.has(index) && seen.add(index))
    return indexes.length ? [{ any, indexes }] : []
  })
}

const parse = (
  code: string | undefined,
  have: string | undefined,
  wanted: string | undefined
): SharedSwap | null => {
  const wants = readWants(wanted ?? "", have)
  const indexes = wantedIndexes(wants)
  return code &&
    have &&
    MODULE_CODE_INPUT.test(code) &&
    INDEX_INPUT.test(have) &&
    wants.length > 0 &&
    wants.length <= MAX_CHOICES &&
    indexes.length <= MAX_WANTS &&
    indexes.every((index) => INDEX_INPUT.test(index))
    ? { have: { code, index: have }, wants }
    : null
}

/**
 * The link to post elsewhere: /index-marketplace/SC2002/10234/10235-10236. It
 * has a preview of its own, then sends people on to `sharedHref`.
 */
export const sharePath = ({ have, wants }: SharedSwap) =>
  `${SWAP_PATH}/${have.code}/${have.index}/${writeWants(wants)}`

/** Its preview picture. */
export const shareImage = (shared: SharedSwap) => `/og${sharePath(shared)}.png`

export const parseSharePath = (params: Record<string, string | undefined>) =>
  parse(params.code, params.have, params.wants)

/** The marketplace with that swap open, seen from the other side. */
export const sharedHref = ({ have, wants }: SharedSwap) =>
  `${SWAP_PATH}?offer=${have.code}:${have.index}&for=${writeWants(wants)}`

export function parseShared(params: URLSearchParams): SharedSwap | null {
  const [code, have] = params.get("offer")?.split(":") ?? []
  return parse(code, have, params.get("for") ?? undefined)
}
