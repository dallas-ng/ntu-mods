const KEY = "ntumods-consent"
const EVENT = "ntumods:consent"

export type Consent = "granted" | "denied"

const REGION_KEY = "ntumods-consent-default"
const REGION_TTL_MS = 12 * 3_600_000

let sessionChoice: Consent | undefined
// Singapore visitors with no saved choice are on by default. `null` until the
// lookup finishes, and for visitors outside Singapore.
let regionDefault: Consent | null = null
let regionResolved = false

function readCachedRegion(): boolean | null {
  try {
    const raw = localStorage.getItem(REGION_KEY)
    if (raw) {
      const [flag, expires] = raw.split(":", 2)
      if ((flag === "1" || flag === "0") && Number(expires) > Date.now()) {
        return flag === "1"
      }
      localStorage.removeItem(REGION_KEY)
    }
  } catch {}
  try {
    const legacy = sessionStorage.getItem(REGION_KEY)
    if (legacy === "1" || legacy === "0") return legacy === "1"
  } catch {}
  return null
}

function writeCachedRegion(defaultOn: boolean) {
  const flag = defaultOn ? "1" : "0"
  try {
    localStorage.setItem(REGION_KEY, `${flag}:${Date.now() + REGION_TTL_MS}`)
  } catch {}
  try {
    sessionStorage.setItem(REGION_KEY, flag)
  } catch {}
}

export function getStoredConsent(): Consent | null {
  try {
    const value = localStorage.getItem(KEY)
    return (
      sessionChoice ??
      (value === "granted" || value === "denied" ? value : null)
    )
  } catch {
    return sessionChoice ?? null
  }
}

export function hasAnalyticsConsent() {
  return (getStoredConsent() ?? regionDefault) === "granted"
}

/** True once we know the visitor must pick, so the banner can show. */
export function needsConsentChoice() {
  return getStoredConsent() === null && regionResolved && regionDefault === null
}

function resolveRegion(defaultOn: boolean) {
  regionResolved = true
  regionDefault = defaultOn ? "granted" : null
  if (typeof window.dispatchEvent === "function")
    window.dispatchEvent(new Event(EVENT))
}

// The pages are prerendered, so the country is only known at the edge. Asked
// at most once every 12 hours (matching /api/consent-region's Cache-Control),
// and only when the visitor has not chosen. If the lookup fails, they are asked.
if (typeof window !== "undefined" && getStoredConsent() === null) {
  const cached = readCachedRegion()
  if (cached !== null) queueMicrotask(() => resolveRegion(cached))
  else
    void fetch("/api/consent-region")
      .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
      .then(({ defaultOn }: { defaultOn?: boolean }) => {
        const on = defaultOn === true
        writeCachedRegion(on)
        resolveRegion(on)
      })
      .catch(() => resolveRegion(false))
}

export function setConsent(value: Consent) {
  try {
    localStorage.setItem(KEY, value)
    sessionChoice = undefined
  } catch {
    sessionChoice = value
  }
  window.dispatchEvent(new Event(EVENT))
}

export function onConsentChange(callback: (granted: boolean) => void) {
  const notify = () => callback(hasAnalyticsConsent())
  const onStorage = (event: StorageEvent) => {
    if (
      event.storageArea === localStorage &&
      (event.key === KEY || event.key === null)
    ) {
      sessionChoice = undefined
      notify()
    }
  }
  window.addEventListener(EVENT, notify)
  window.addEventListener("storage", onStorage)
  return () => {
    window.removeEventListener(EVENT, notify)
    window.removeEventListener("storage", onStorage)
  }
}

/** Run once, when analytics have been explicitly accepted. */
export function whenConsented(callback: () => void) {
  if (hasAnalyticsConsent()) {
    callback()
    return () => {}
  }
  const unsubscribe = onConsentChange((granted) => {
    if (!granted) return
    unsubscribe()
    callback()
  })
  return unsubscribe
}
