import { CACHE_TAGS } from "@/lib/edge-cache"
import {
  OLD_SWAP_PATH,
  SWAP_PATH,
  TELEGRAM_RETURN_PATH
} from "@/lib/swap/config"
import { trailingSlashRedirect } from "@/lib/trailing-slash"

export const MODULE_PATH = /^\/mods\/([A-Za-z0-9]+)((?:\/[A-Za-z0-9]+)*)$/

/** The marketplace's old address, with its share links and their pictures. */
const OLD_SWAP = new RegExp(`^(/og)?${OLD_SWAP_PATH}(\\.md|/.*)?$`)

export function redirectResponse(location: string, status: number): Response {
  return new Response(null, {
    status,
    headers: {
      Location: location,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=86400",
      "Cache-Tag": CACHE_TAGS.redirects
    }
  })
}

export function matchWorkerRedirect(
  method: string,
  pathname: string,
  search: string
): Response | null {
  const slashless = trailingSlashRedirect(pathname, search)
  if (slashless) {
    return redirectResponse(slashless, method === "GET" ? 301 : 308)
  }
  const oldSwap = OLD_SWAP.exec(pathname)
  if (oldSwap && !pathname.startsWith(TELEGRAM_RETURN_PATH)) {
    const [, og = "", rest = ""] = oldSwap
    return redirectResponse(`${og}${SWAP_PATH}${rest}${search}`, 301)
  }
  const moduleMatch = MODULE_PATH.exec(pathname)
  if (moduleMatch) {
    const [, code, rest] = moduleMatch
    if (code !== code.toUpperCase()) {
      return redirectResponse(
        `/mods/${code.toUpperCase()}${rest}${search}`,
        301
      )
    }
  }
  return null
}
