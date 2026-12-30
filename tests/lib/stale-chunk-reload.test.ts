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

function open(
  liveHtml: string | ((url: string) => string),
  href = "https://ntumods.com/"
) {
  const target = new EventTarget()
  const stored = new Map<string, string>()
  const reload = vi.fn()
  const replace = vi.fn()
  const replaceState = vi.fn()
  const fetchPage = vi.fn(
    async (url: string) =>
      new Response(typeof liveHtml === "function" ? liveHtml(url) : liveHtml)
  )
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
    { documentElement: { outerHTML: '<script src="/_astro/old.js">' } },
    { href, reload, replace },
    { state: null, replaceState },
    {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value)
    },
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
  return {
    fetchPage,
    hydrationError,
    reload,
    replace,
    replaceState,
    resourceError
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
    tab.hydrationError(STALE)
    await settle()
    expect(tab.reload).toHaveBeenCalledOnce()
  })

  it("bypasses stale edge HTML with a cache-busting probe and replace", async () => {
    const tab = open(
      (url) =>
        url.includes("_cb=")
          ? '<script src="/_astro/new.js">'
          : '<script src="/_astro/old.js">',
      "https://ntumods.com/index-marketplace?tab=mine#top"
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

  it("strips the _cb param from the address bar on load", () => {
    const tab = open(
      '<script src="/_astro/new.js">',
      "https://ntumods.com/index-marketplace?tab=mine&_cb=123#top"
    )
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

  it("ignores hydration errors that are not a missing file", async () => {
    const tab = open('<script src="/_astro/new.js">')
    tab.hydrationError(new Error("render failed"))
    await settle()
    expect(tab.fetchPage).not.toHaveBeenCalled()
  })
})
