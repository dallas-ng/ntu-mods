import { readFileSync } from "node:fs"

import { describe, expect, it, vi } from "vitest"

// The component is one inline script, so run its source against fakes.
const source = readFileSync(
  "src/astro/components/StaleChunkReload.astro",
  "utf8"
)
const script = /<script is:inline>([\s\S]*)<\/script>/.exec(source)?.[1] ?? ""

const STALE = new TypeError(
  "Failed to fetch dynamically imported module: https://ntumods.com/_astro/old.js"
)

interface OpenOptions {
  href?: string
  initialHtml?: string
  readyState?: "loading" | "interactive" | "complete"
  stored?: Map<string, string>
  throwStorage?: boolean
}

function open(
  liveHtml: string | ((url: string) => string),
  {
    href = "https://ntumods.com/",
    initialHtml = '<script src="/_astro/old.js">',
    readyState = "complete",
    stored = new Map<string, string>(),
    throwStorage = false
  }: OpenOptions = {}
) {
  const target = new EventTarget()
  const docTarget = new EventTarget()
  const doc = Object.assign(docTarget, {
    readyState,
    documentElement: { outerHTML: initialHtml }
  })
  const reload = vi.fn()
  const replace = vi.fn()
  const replaceState = vi.fn()
  const fetchPage = vi.fn(
    async (url: string) =>
      new Response(typeof liveHtml === "function" ? liveHtml(url) : liveHtml)
  )
  const storage = throwStorage
    ? {
        getItem: () => {
          throw new Error("SecurityError")
        },
        setItem: () => {
          throw new Error("SecurityError")
        }
      }
    : {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => stored.set(key, value)
      }
  new Function(
    "window",
    "document",
    "location",
    "history",
    "sessionStorage",
    "fetch",
    script
  )(
    target,
    doc,
    { href, reload, replace },
    { state: null, replaceState },
    storage,
    fetchPage
  )

  const hydrationError = (error: unknown) =>
    target.dispatchEvent(
      new CustomEvent("astro:hydration-error", { detail: { error } })
    )
  const resourceError = (element: { src?: string; href?: string }) => {
    const event = new Event("error")
    Object.defineProperty(event, "target", { value: element })
    target.dispatchEvent(event)
  }
  const finishParsing = (fullHtml: string) => {
    doc.readyState = "interactive"
    doc.documentElement.outerHTML = fullHtml
    doc.dispatchEvent(new Event("DOMContentLoaded"))
  }
  return {
    fetchPage,
    finishParsing,
    hydrationError,
    reload,
    replace,
    replaceState,
    resourceError,
    stored
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("StaleChunkReload", () => {
  it("reloads once when an island's file is gone and a newer build is live", async () => {
    const tab = open('<script src="/_astro/new.js">')
    tab.hydrationError(STALE)
    await settle()
    expect(tab.reload).toHaveBeenCalledOnce()
    expect(tab.replace).not.toHaveBeenCalled()
  })

  it("escalates to _cb replace if location.reload still lands on stale HTML, then stops", async () => {
    const stored = new Map<string, string>()

    // First load: edge appears fresh -> tries clean location.reload().
    const first = open('<script src="/_astro/new.js">', { stored })
    first.hydrationError(STALE)
    await settle()
    expect(first.reload).toHaveBeenCalledOnce()
    expect(first.replace).not.toHaveBeenCalled()

    // Second load: reload landed back on stale HTML -> escalates to _cb replace.
    const second = open('<script src="/_astro/new.js">', { stored })
    second.hydrationError(STALE)
    await settle()
    expect(second.reload).not.toHaveBeenCalled()
    expect(second.replace).toHaveBeenCalledOnce()
    expect(
      new URL(second.replace.mock.calls[0][0]).searchParams.get("_cb")
    ).toMatch(/^\d+$/)

    // Third load: even _cb failed -> stops to prevent an infinite loop.
    const third = open('<script src="/_astro/new.js">', { stored })
    third.hydrationError(STALE)
    await settle()
    expect(third.reload).not.toHaveBeenCalled()
    expect(third.replace).not.toHaveBeenCalled()
  })

  it("bypasses stale edge HTML with a cache-busting probe and replace", async () => {
    const tab = open(
      (url) =>
        url.includes("_cb=")
          ? '<script src="/_astro/new.js">'
          : '<script src="/_astro/old.js">',
      { href: "https://ntumods.com/index-marketplace?tab=mine#top" }
    )
    tab.hydrationError(STALE)
    await settle()
    expect(tab.fetchPage).toHaveBeenCalledTimes(2)
    expect(tab.reload).not.toHaveBeenCalled()
    expect(tab.replace).toHaveBeenCalledOnce()
    const nextUrl = new URL(tab.replace.mock.calls[0][0])
    expect(nextUrl.pathname).toBe("/index-marketplace")
    expect(nextUrl.searchParams.get("tab")).toBe("mine")
    expect(nextUrl.searchParams.get("_cb")).toMatch(/^\d+$/)
    expect(nextUrl.hash).toBe("#top")
  })

  it("retries once after 3s on critical island failures during a mid-rollout PoP lag", async () => {
    vi.useFakeTimers()
    try {
      let rolledOut = false
      const tab = open((url) =>
        rolledOut && url.includes("_cb=")
          ? '<script src="/_astro/new.js">'
          : '<script src="/_astro/old.js">'
      )
      tab.hydrationError(STALE)
      await vi.advanceTimersByTimeAsync(0)
      expect(tab.reload).not.toHaveBeenCalled()
      expect(tab.replace).not.toHaveBeenCalled()

      rolledOut = true
      await vi.advanceTimersByTimeAsync(3000)
      expect(tab.replace).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it("waits for DOMContentLoaded when a head resource fails before body is parsed", async () => {
    const fullSameBuild =
      '<head><script src="/_astro/old.js"></head><body><astro-island component-url="/_astro/body.js"></body>'
    const tab = open(fullSameBuild, {
      initialHtml: '<head><script src="/_astro/old.js"></head>',
      readyState: "loading"
    })
    tab.resourceError({ src: "https://ntumods.com/_astro/old.js" })
    await settle()
    expect(tab.fetchPage).not.toHaveBeenCalled()

    tab.finishParsing(fullSameBuild)
    await settle()
    expect(tab.reload).not.toHaveBeenCalled()
    expect(tab.replace).not.toHaveBeenCalled()
  })

  it("recovers once via _cb when sessionStorage is blocked, then stops", async () => {
    const first = open('<script src="/_astro/new.js">', { throwStorage: true })
    first.hydrationError(STALE)
    await settle()
    expect(first.replace).toHaveBeenCalledOnce()

    const second = open('<script src="/_astro/new.js">', {
      href: "https://ntumods.com/?_cb=123",
      throwStorage: true
    })
    second.hydrationError(STALE)
    await settle()
    expect(second.reload).not.toHaveBeenCalled()
    expect(second.replace).not.toHaveBeenCalled()
  })

  it("strips the _cb param from the address bar on load", () => {
    const tab = open('<script src="/_astro/new.js">', {
      href: "https://ntumods.com/index-marketplace?tab=mine&_cb=123#top"
    })
    expect(tab.replaceState).toHaveBeenCalledWith(
      null,
      "",
      "https://ntumods.com/index-marketplace?tab=mine#top"
    )
  })

  it("catches missing /_astro/ script and stylesheet resource errors", async () => {
    const tab = open('<script src="/_astro/new.js">')
    tab.resourceError({ src: "https://ntumods.com/_astro/old.js" })
    await settle()
    expect(tab.reload).toHaveBeenCalledOnce()
  })

  it("reloads on WebKit Load failed hydration errors", async () => {
    const tab = open('<script src="/_astro/new.js">')
    tab.hydrationError(new TypeError("Load failed"))
    await settle()
    expect(tab.reload).toHaveBeenCalledOnce()
  })

  it("does not reload when the same build is still live", async () => {
    const tab = open('<script src="/_astro/old.js">')
    tab.hydrationError(STALE)
    await settle()
    expect(tab.fetchPage).toHaveBeenCalledTimes(2)
    expect(tab.reload).not.toHaveBeenCalled()
    expect(tab.replace).not.toHaveBeenCalled()
  })

  it("recovers across rapid back-to-back deploys in the same session", async () => {
    const stored = new Map<string, string>()

    // Deploy A: edge still stale -> recovers via _cb replace for Build A.
    const deployA = open(
      (url) =>
        url.includes("_cb=")
          ? '<script src="/_astro/build-a.js">'
          : '<script src="/_astro/build-0.js">',
      { initialHtml: '<script src="/_astro/build-0.js">', stored }
    )
    deployA.hydrationError(STALE)
    await settle()
    expect(deployA.replace).toHaveBeenCalledOnce()

    // Deploy B lands 2 minutes later -> different build key, recovers again.
    const deployB = open(
      (url) =>
        url.includes("_cb=")
          ? '<script src="/_astro/build-b.js">'
          : '<script src="/_astro/build-a.js">',
      { initialHtml: '<script src="/_astro/build-a.js">', stored }
    )
    deployB.hydrationError(STALE)
    await settle()
    expect(deployB.replace).toHaveBeenCalledOnce()
  })

  it("ignores hydration errors that are not a missing file", async () => {
    const tab = open('<script src="/_astro/new.js">')
    tab.hydrationError(new Error("render failed"))
    await settle()
    expect(tab.fetchPage).not.toHaveBeenCalled()
  })
})
