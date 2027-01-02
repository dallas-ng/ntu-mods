import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

import {
  ARCHIVE_CACHE_HEADERS,
  ARTICLE_VIEWS_CACHE_HEADERS,
  edgeCacheHeaders,
  MISS_CACHE_HEADERS,
  ON_DEMAND_CACHE_HEADERS,
  POSTHOG_ASSET_CACHE_HEADERS,
  SWAP_BOARD_CACHE_HEADERS,
  SWAP_BOARD_OFF_SEASON_CACHE_HEADERS,
  VACANCY_CACHE_HEADERS,
  VERSIONED_CARD_CACHE_HEADERS,
  WALK_CACHE_HEADERS
} from "@/lib/edge-cache"
import { getModuleMarkdown } from "@/lib/server/edge/module-markdown"

const HEADERS_FILE = path.resolve(__dirname, "../../public/_headers")

describe("edge cache headers", () => {
  it("never combines s-maxage with stale-while-revalidate or stale-if-error", () => {
    const sets: Record<string, string>[] = [
      ON_DEMAND_CACHE_HEADERS,
      VACANCY_CACHE_HEADERS,
      SWAP_BOARD_CACHE_HEADERS,
      SWAP_BOARD_OFF_SEASON_CACHE_HEADERS,
      MISS_CACHE_HEADERS,
      ARCHIVE_CACHE_HEADERS,
      WALK_CACHE_HEADERS,
      ARTICLE_VIEWS_CACHE_HEADERS,
      POSTHOG_ASSET_CACHE_HEADERS,
      VERSIONED_CARD_CACHE_HEADERS,
      edgeCacheHeaders(3600, 86400, { swr: 300, staleIfError: 3600 })
    ]
    for (const headers of sets) {
      for (const value of Object.values(headers)) {
        expect(value).not.toMatch(/\bs-maxage\b/i)
      }
    }
  })

  it("sets swap board cache headers for open and off-season phases", () => {
    expect(SWAP_BOARD_CACHE_HEADERS).toEqual({
      "Cache-Control": "public, max-age=60",
      "Cloudflare-CDN-Cache-Control":
        "public, max-age=60, stale-while-revalidate=300, stale-if-error=3600",
      "Cache-Tag": "swap-board"
    })
    expect(SWAP_BOARD_OFF_SEASON_CACHE_HEADERS).toEqual({
      "Cache-Control": "public, max-age=300",
      "Cloudflare-CDN-Cache-Control":
        "public, max-age=3600, stale-while-revalidate=86400, stale-if-error=86400",
      "Cache-Tag": "swap-board"
    })
  })

  it("detaches Cloudflare-CDN-Cache-Control whenever public/_headers overrides Cache-Control", () => {
    const raw = readFileSync(HEADERS_FILE, "utf8")
    const blocks = raw
      .split(/\n{2,}/)
      .map((block) =>
        block
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line && !line.startsWith("#"))
      )
      .filter((lines) => lines.length > 0)

    for (const [pattern, ...rules] of blocks) {
      const cacheRules = rules.filter((r) => /^Cache-Control:/i.test(r))
      for (const rule of cacheRules) {
        expect(
          rule,
          `${pattern} mixes s-maxage with stale-while-revalidate`
        ).not.toMatch(/\bs-maxage\b/i)
      }
      if (rules.includes("! Cache-Control")) {
        expect(
          rules,
          `${pattern} overrides Cache-Control without detaching Cloudflare-CDN-Cache-Control`
        ).toContain("! Cloudflare-CDN-Cache-Control")
      }
      if (rules.includes("Cache-Control: no-cache")) {
        expect(
          rules,
          `${pattern} sets no-cache without detaching Cache-Tag`
        ).toContain("! Cache-Tag")
      }
    }
    const rootBlock = blocks.find(([pattern]) => pattern === "/*")
    expect(rootBlock).toContain(
      "Cache-Control: public, max-age=0, must-revalidate"
    )
    expect(rootBlock).toContain(
      "Cloudflare-CDN-Cache-Control: public, max-age=86400, stale-while-revalidate=604800"
    )
  })
})

describe("getModuleMarkdown canonical cache keys", () => {
  it("redirects lowercase codes and query strings with 308", async () => {
    const lowerUrl = new URL("https://ntumods.com/mods/sc1003.md")
    const lower = await getModuleMarkdown({
      params: { module: "sc1003" },
      url: lowerUrl,
      site: new URL("https://ntumods.com")
    } as unknown as Parameters<typeof getModuleMarkdown>[0])
    expect(lower.status).toBe(308)
    expect(lower.headers.get("location")).toBe("/mods/SC1003.md")

    const queryUrl = new URL("https://ntumods.com/mods/SC1003/2025/1.md?utm=1")
    const query = await getModuleMarkdown({
      params: { module: "SC1003", year: "2025", semester: "1" },
      url: queryUrl,
      site: new URL("https://ntumods.com")
    } as unknown as Parameters<typeof getModuleMarkdown>[0])
    expect(query.status).toBe(308)
    expect(query.headers.get("location")).toBe("/mods/SC1003/2025/1.md")
  })
})
