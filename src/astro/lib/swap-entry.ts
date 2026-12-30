import { setPageViewProperties } from "@/lib/analytics"
import { hasAnalyticsConsent } from "@/lib/consent"
import { SWAP_PATH } from "@/lib/swap/config"
import { isGuideDue } from "@/lib/swap/guide"

const KEY = "swap-entry"

const isSwapPath = (path: string) =>
  path === SWAP_PATH || path.startsWith(`${SWAP_PATH}/`)

/** The kind of page someone came to Index Marketplace from. */
export function entryPage(pathname: string) {
  if (pathname === "/") return "home"
  if (pathname.startsWith("/articles/")) return "article"
  if (pathname.startsWith("/mods/")) return "module"
  return isSwapPath(pathname) ? "swap_page" : "other_page"
}

/**
 * Which link into Index Marketplace this is: its own `data-swap-source`, else
 * the menu, else the page it is on. Null for any other link.
 */
export function entryLink(link: HTMLAnchorElement, pathname: string) {
  const url = new URL(link.href)
  if (url.origin !== location.origin || url.pathname !== SWAP_PATH) return null
  if (link.dataset.swapSource) return link.dataset.swapSource
  return link.closest("header, nav") ? "menu" : entryPage(pathname)
}

/** For a visit no click was noted for, such as a new tab or an outside link. */
export function entryReferrer(referrer: string) {
  if (!referrer) return "direct"
  const url = new URL(referrer)
  return url.origin === location.origin ? entryPage(url.pathname) : "external"
}

// Kept for the next page and sent with its $pageview as `swap_entry`, so a
// click is not an event of its own. Set here, as the $pageview can go out
// before SwapPage runs.
if (location.pathname === SWAP_PATH) {
  let entry: string | null = null
  try {
    entry = sessionStorage.getItem(KEY)
    sessionStorage.removeItem(KEY)
  } catch {
    // The referrer still says which page.
  }
  setPageViewProperties({
    swap_entry: entry ?? entryReferrer(document.referrer),
    swap_guide_shown: isGuideDue()
  })
} else {
  // Capturing, so it runs before a menu closes and takes its link away.
  document.addEventListener(
    "click",
    (event) => {
      // In a new tab it would be left for a later visit in this one.
      if (event.metaKey || event.ctrlKey || event.shiftKey) return
      const link = (event.target as Element).closest<HTMLAnchorElement>(
        "a[href]"
      )
      const entry = link && entryLink(link, location.pathname)
      if (!entry || !hasAnalyticsConsent()) return
      try {
        sessionStorage.setItem(KEY, entry)
      } catch {
        // As above.
      }
    },
    true
  )
}
