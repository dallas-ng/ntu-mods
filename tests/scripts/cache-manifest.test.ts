import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"

import {
  batchPurgeOps,
  buildCacheManifest,
  diffCacheManifest,
  parseCacheManifest,
  TAG_SPECS,
  traceImportGraph
} from "../../scripts/cache-manifest.mjs"

const ROOT = path.resolve(__dirname, "../..")

const BASE_TAGS = {
  "route-programme-au": "1111111111111111",
  "route-module-api": "2222222222222222",
  "route-module-md": "3333333333333333",
  "route-module-html": "4444444444444444",
  "route-og": "5555555555555555",
  "og-versioned": "6666666666666666",
  "og-calendar": "7777777777777777",
  walk: "8888888888888888",
  vacancies: "9999999999999999",
  "article-views": "aaaaaaaaaaaaaaaa",
  "posthog-assets": "bbbbbbbbbbbbbbbb",
  "not-found": "cccccccccccccccc",
  redirects: "dddddddddddddddd",
  "archive-headers": "eeeeeeeeeeeeeeee"
}

const sampleManifest = ({
  courses = {},
  staticFiles = {},
  tags = BASE_TAGS
}: {
  courses?: Record<string, string>
  staticFiles?: Record<string, string>
  tags?: Record<string, string>
} = {}) => ({
  version: 2,
  courses,
  staticFiles,
  tags
})

describe("traceImportGraph", () => {
  it("automatically traces critical transitive dependencies and skips edge-cache.ts", async () => {
    const apiFiles = await traceImportGraph(
      ROOT,
      TAG_SPECS["route-module-api"].entries
    )
    expect(apiFiles).toContain("src/data/api/current-semester.json")
    expect(apiFiles).toContain("src/lib/semester-terms.ts")
    expect(apiFiles).toContain("src/lib/module-labels.ts")
    expect(apiFiles).not.toContain("src/lib/edge-cache.ts")

    const calFiles = await traceImportGraph(
      ROOT,
      TAG_SPECS["og-calendar"].entries
    )
    expect(calFiles).toContain("src/data/api/calendar.json")
    expect(calFiles).toContain("src/lib/og/render.ts")

    const htmlFiles = await traceImportGraph(
      ROOT,
      TAG_SPECS["route-module-html"].entries
    )
    expect(htmlFiles).toContain("src/lib/render-offering-html.ts")
    expect(htmlFiles).toContain("src/astro/layouts/BaseLayout.astro")

    const auFiles = await traceImportGraph(
      ROOT,
      TAG_SPECS["route-programme-au"].entries
    )
    expect(auFiles).toContain("src/lib/programme-au-buckets.ts")

    const walkFiles = await traceImportGraph(ROOT, TAG_SPECS.walk.entries)
    expect(walkFiles).toContain("src/lib/server/walks.ts")
    expect(walkFiles).toContain("src/data/venues/routes.json")
  })
})

describe("buildCacheManifest", () => {
  it("tracks static assets, course data+page pairs, and skips _astro and manifests", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cache-manifest-"))
    try {
      await fs.mkdir(path.join(tmp, "_astro"), { recursive: true })
      await fs.mkdir(path.join(tmp, "articles"), { recursive: true })
      await fs.mkdir(path.join(tmp, "mods/SC1003/2026"), { recursive: true })
      await fs.mkdir(path.join(tmp, "data/api/courses"), { recursive: true })

      await fs.writeFile(path.join(tmp, "index.html"), "<html>home</html>")
      await fs.writeFile(path.join(tmp, "mods.html"), "<html>mods</html>")
      await fs.writeFile(
        path.join(tmp, "articles.html"),
        "<html>articles</html>"
      )
      await fs.writeFile(
        path.join(tmp, "articles/guide.html"),
        "<html>g</html>"
      )
      await fs.writeFile(path.join(tmp, "mods/SC1003.html"), "<html>sc</html>")
      await fs.writeFile(path.join(tmp, "mods/SC1003.md"), "# SC1003")
      await fs.writeFile(
        path.join(tmp, "mods/SC1003/2026/2.html"),
        "<html>s2</html>"
      )
      await fs.writeFile(
        path.join(tmp, "data/api/courses/SC1003.json"),
        '{"code":"SC1003"}'
      )
      await fs.writeFile(
        path.join(tmp, "data/api/modules.json"),
        '{"modules":[]}'
      )
      await fs.writeFile(
        path.join(tmp, "_astro/app.123456.js"),
        "console.log(1)"
      )
      await fs.writeFile(path.join(tmp, "cache-manifest.json"), "{}")

      const manifest = await buildCacheManifest({ root: ROOT, clientDir: tmp })
      const parsed = parseCacheManifest(JSON.stringify(manifest))

      expect(Object.keys(parsed.courses)).toEqual(["SC1003"])
      expect(parsed.courses.SC1003).toMatch(/^[a-f0-9]{16}:[a-f0-9]{16}$/)
      expect(Object.keys(parsed.staticFiles)).toEqual([
        "/",
        "/articles",
        "/articles/guide",
        "/data/api/modules.json",
        "/mods"
      ])
      expect(Object.keys(parsed.tags).sort()).toEqual(
        Object.keys(TAG_SPECS).sort()
      )
    } finally {
      await fs.rm(tmp, { recursive: true, force: true })
    }
  })
})

describe("diffCacheManifest", () => {
  it("purges nothing when nothing changed", () => {
    const base = sampleManifest({
      courses: { SC1003: "1111111111111111:2222222222222222" },
      staticFiles: {
        "/": "3333333333333333",
        "/articles/a": "4444444444444444"
      }
    })
    const diff = diffCacheManifest(base, structuredClone(base))
    expect(diff.tags).toEqual([])
    expect(diff.pathPrefixes).toEqual([])
  })

  it("purges only the changed article path (and never module or data caches)", () => {
    const prev = sampleManifest({
      courses: { SC1003: "1111111111111111:2222222222222222" },
      staticFiles: {
        "/": "3333333333333333",
        "/articles": "4444444444444444",
        "/articles/a": "5555555555555555"
      }
    })
    const next = sampleManifest({
      courses: prev.courses,
      staticFiles: {
        ...prev.staticFiles,
        "/articles/a": "6666666666666666"
      }
    })
    const diff = diffCacheManifest(prev, next)
    expect(diff.tags).toEqual([])
    expect(diff.pathPrefixes).toEqual(["/articles/a"])
  })

  it("purges exact index tags for /, /mods and /articles instead of dangerous prefix matches", () => {
    const prev = sampleManifest({
      staticFiles: {
        "/": "1111111111111111",
        "/mods": "2222222222222222",
        "/articles": "3333333333333333"
      }
    })
    const next = sampleManifest({
      staticFiles: {
        "/": "aaaaaaaaaaaaaaaa",
        "/mods": "bbbbbbbbbbbbbbbb",
        "/articles": "cccccccccccccccc"
      }
    })
    const diff = diffCacheManifest(prev, next)
    expect(diff.tags).toEqual([
      "static-articles-index",
      "static-home",
      "static-mods-index"
    ])
    expect(diff.pathPrefixes).toEqual([])
  })

  it("purges not-found when a brand-new static route is added", () => {
    const prev = sampleManifest({ staticFiles: { "/": "1111111111111111" } })
    const next = sampleManifest({
      staticFiles: {
        "/": "1111111111111111",
        "/articles/new-guide": "2222222222222222"
      }
    })
    const diff = diffCacheManifest(prev, next)
    expect(diff.tags).toEqual(["not-found"])
    expect(diff.pathPrefixes).toEqual(["/articles/new-guide"])
  })

  it("purges only static-mods on a UI/chunk deploy where course data did not change", () => {
    const prevCourses: Record<string, string> = {}
    const nextCourses: Record<string, string> = {}
    for (let i = 0; i < 120; i++) {
      const code = `SC${1000 + i}`
      prevCourses[code] = "1111111111111111:2222222222222222"
      nextCourses[code] = "1111111111111111:3333333333333333"
    }
    const diff = diffCacheManifest(
      sampleManifest({ courses: prevCourses }),
      sampleManifest({ courses: nextCourses })
    )
    expect(diff.tags).toEqual(["static-mods"])
    expect(diff.pathPrefixes).toEqual([])
    expect(diff.tags).not.toContain("course-data")
    expect(diff.tags).not.toContain("static-courses")
    expect(diff.tags).not.toContain("og-versioned")
  })

  it("purges changed course tags and static paths on a small data refresh", () => {
    const prev = sampleManifest({
      courses: {
        SC1003: "1111111111111111:2222222222222222",
        CZ2001: "3333333333333333:4444444444444444"
      },
      staticFiles: { "/data/api/modules.json": "5555555555555555" }
    })
    const next = sampleManifest({
      courses: {
        SC1003: "1111111111111111:2222222222222222",
        CZ2001: "aaaaaaaaaaaaaaaa:bbbbbbbbbbbbbbbb"
      },
      staticFiles: { "/data/api/modules.json": "cccccccccccccccc" }
    })
    const diff = diffCacheManifest(prev, next)
    expect(diff.tags).toEqual(["mod-CZ2001"])
    expect(diff.pathPrefixes).toEqual([
      "/data/api/courses/CZ2001.json",
      "/data/api/modules.json",
      "/mods/CZ2001"
    ])
  })

  it("purges course-data and route tags when all 4 course renderers change (e.g. semester rollover)", () => {
    const prev = sampleManifest()
    const next = sampleManifest({
      tags: {
        ...BASE_TAGS,
        "route-module-api": "0000000000000001",
        "route-module-md": "0000000000000002",
        "route-module-html": "0000000000000003",
        "route-og": "0000000000000004"
      }
    })
    const diff = diffCacheManifest(prev, next)
    expect(diff.tags).toEqual([
      "course-data",
      "route-module-api",
      "route-module-html",
      "route-module-md",
      "route-og"
    ])
  })

  it("packs combined tags and pathPrefixes into 100-op batches", () => {
    const tags = Array.from({ length: 60 }, (_, i) => `mod-SC${1000 + i}`)
    const prefixes = Array.from({ length: 75 }, (_, i) => `/mods/SC${1000 + i}`)
    const batches = batchPurgeOps(tags, prefixes)
    expect(batches).toHaveLength(2)
    expect(
      (batches[0].tags?.length ?? 0) + (batches[0].pathPrefixes?.length ?? 0)
    ).toBe(100)
    expect(
      (batches[1].tags?.length ?? 0) + (batches[1].pathPrefixes?.length ?? 0)
    ).toBe(35)
  })
})
