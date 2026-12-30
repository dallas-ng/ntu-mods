// @vitest-environment jsdom
import { describe, expect, it } from "vitest"

import { entryLink, entryReferrer } from "@/astro/lib/swap-entry"

const LINK = '<a href="/index-marketplace?want=SC2002:10235">Swap</a>'

describe("how someone got to Index Marketplace", () => {
  it.each([
    [LINK, "/", "home"],
    [LINK, "/articles/ntu-swap-index", "article"],
    [LINK, "/mods/SC2002", "module"],
    [LINK, "/changelog", "other_page"],
    [`<header>${LINK}</header>`, "/articles/ntu-swap-index", "menu"],
    [
      '<a href="/index-marketplace" data-swap-source="banner">Try</a>',
      "/mods/SC2002",
      "banner"
    ],
    ['<a href="/articles/ntu-swap-index">Guide</a>', "/", null],
    ['<a href="https://example.com/index-marketplace">Other</a>', "/", null]
  ])("link %s on %s is %s", (html, pathname, expected) => {
    document.body.innerHTML = html
    expect(entryLink(document.querySelector("a")!, pathname)).toBe(expected)
  })

  it.each([
    ["", "direct"],
    ["https://www.google.com/", "external"],
    [`${location.origin}/articles/ntu-swap-index`, "article"],
    [`${location.origin}/index-marketplace/SC1001/1/2`, "swap_page"]
  ])("referrer %s is %s", (referrer, expected) => {
    expect(entryReferrer(referrer)).toBe(expected)
  })
})
