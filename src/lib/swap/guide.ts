const KEY = "swap-guide-seen"

/**
 * Whether Index Marketplace opens its guide by itself: on Browse until they
 * press Got it once, unless they came from a swap link.
 */
export function isGuideDue() {
  try {
    if (localStorage.getItem(KEY) !== null) return false
  } catch {
    return false
  }
  const query = new URLSearchParams(window.location.search)
  if (query.get("tab") === "mine") return false
  return !["have", "want", "offer"].some((key) => query.has(key))
}

export function markGuideSeen() {
  try {
    localStorage.setItem(KEY, "1")
  } catch {
    // Only a reload would show it again.
  }
}
