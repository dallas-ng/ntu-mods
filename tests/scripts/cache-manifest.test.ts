import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"

import {
  batchPurgeOps,
  buildCacheManifest,
  computeVacancyCacheVersion,
  diffCacheManifest,
  EXACT_INDEX_TAGS,
  extractImportSpecifiers,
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
  "swap-board": "1212121212121212",
  "article-views": "aaaaaaaaaaaaaaaa",
  "posthog-assets": "bbbbbbbbbbbbbbbb",
  "not-found": "cccccccccccccccc",
  redirects: "dddddddddddddddd",
  "archive-headers": "eeeeeeeeeeeeeeee"
}

const BASE_HEADER_GROUPS = {
  "static-site": "1000000000000001",
  "static-home": "1000000000000002",
  "static-mods": "1000000000000003",
  "static-mods-index": "1000000000000004",
  "static-articles": "1000000000000005",
  "static-articles-index": "1000000000000006",
  "static-data": "1000000000000007",
  "static-courses": "1000000000000008",
  "static-media": "1000000000000009",
  "static-fonts": "100000000000000a"
}

const sampleManifest = ({
  courses = {},
  staticFiles = {},
  headerGroups = BASE_HEADER_GROUPS,
  tags = BASE_TAGS
}: {
  courses?: Record<string, string>
  staticFiles?: Record<string, string>
  headerGroups?: Record<string, string>
  tags?: Record<string, string>
} = {}) => ({
  version: 3,
  courses,
  staticFiles,
  headerGroups,
  tags
})

describe("extractImportSpecifiers & traceImportGraph", () => {
  it("captures side-effect CSS imports and skips type-only imports", () => {
    const src = `
      import "@/styles/globals.css"
      import type { WeekKind } from "@/lib/academic-calendar-days"
      import { type Foo, type Bar } from "@/lib/type-only"
      import { value, type Mixed } from "@/lib/runtime"
      export type { Baz } from "@/lib/export-type"
      export { real } from "@/lib/re-export"
    `
    expect(extractImportSpecifiers(src).sort()).toEqual([
      "@/lib/re-export",
      "@/lib/runtime",
      "@/styles/globals.css"
    ])
  })

  it("keeps daily-refresh data out of og-versioned, route-og, article-views, not-found and walk", async () => {
    const traceTag = (name: keyof typeof TAG_SPECS) => {
      const spec = TAG_SPECS[name]
      return traceImportGraph(ROOT, spec.entries, {
        skipFiles: "skipFiles" in spec ? spec.skipFiles : undefined
      })
    }

    const ogVersioned = await traceTag("og-versioned")
    expect(ogVersioned).not.toContain("src/data/data-updates.json")
    expect(ogVersioned).not.toContain("src/data/api/programme-au/cohorts.json")
    expect(ogVersioned).not.toContain("src/data/api/calendar.json")
    expect(ogVersioned).not.toContain("src/data/api/current-semester.json")
    expect(ogVersioned).toContain("src/lib/og/cards.ts")
    expect(ogVersioned).toContain("src/lib/og/render.ts")

    const routeOg = await traceTag("route-og")
    expect(routeOg).not.toContain("src/data/data-updates.json")
    expect(routeOg).not.toContain("src/data/api/calendar.json")
    expect(routeOg).toContain("src/data/api/current-semester.json")

    const articleViews = await traceTag("article-views")
    expect(articleViews).not.toContain("src/data/data-updates.json")
    expect(articleViews).not.toContain("src/astro/lib/articles.ts")

    expect(TAG_SPECS["swap-board"].entries).toEqual([
      "src/astro/pages/api/swaps/board.ts"
    ])
    const swapBoard = await traceTag("swap-board")
    expect(swapBoard).toContain("src/lib/server/swap/board.ts")
    expect(swapBoard).not.toContain("src/lib/edge-cache.ts")

    const notFound = await traceTag("not-found")
    expect(notFound).not.toContain("src/data/data-updates.json")
    expect(notFound).not.toContain("src/astro/components/ModsModulePage.astro")
    expect(notFound).toContain("src/lib/server/edge/worker-not-found.ts")
    expect(notFound).toContain("src/styles/globals.css")
    expect(TAG_SPECS["not-found"].extraPaths).toContain(
      "src/astro/pages/404.astro"
    )

    const au = await traceTag("route-programme-au")
    expect(au).not.toContain("src/data/api/current-semester.json")
    expect(au).not.toContain("src/data/api/semesters.json")
    expect(au).toContain("src/lib/programme-au-buckets.ts")

    const walk = await traceTag("walk")
    expect(walk).toContain("src/lib/server/walks.ts")
    expect(walk).toContain("src/data/venues/routes.json")
    expect(walk).not.toContain("src/lib/venue-map.ts")
    expect(walk).not.toContain("src/data/venues/venues.json")
    expect(walk).not.toContain("pipelines/registry.json")

    const redirects = await traceTag("redirects")
    expect(redirects).toContain("src/lib/server/edge/worker-redirects.ts")

    const archive = await traceTag("archive-headers")
    expect(archive).toContain("src/lib/server/edge/worker-archive.ts")
  })

  it("traces critical transitive runtime dependencies and skips edge-cache.ts", async () => {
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
    expect(htmlFiles).toContain("src/styles/globals.css")
    expect(htmlFiles).toContain("src/styles/article-thumb.css")
    expect(htmlFiles).not.toContain("src/data/data-updates.json")

    const auFiles = await traceImportGraph(
      ROOT,
      TAG_SPECS["route-programme-au"].entries
    )
    expect(auFiles).toContain("src/lib/programme-au-buckets.ts")

    const vacancyFiles = await traceImportGraph(ROOT, [
      "src/astro/pages/api/vacancies/[code].ts"
    ])
    expect(vacancyFiles).toContain("src/lib/vacancy/history.ts")
    expect(vacancyFiles).toContain("src/lib/vacancy/schedule.ts")
    expect(vacancyFiles).toContain("src/data/api/calendar.json")
    expect(vacancyFiles).not.toContain("src/lib/edge-cache.ts")
    expect(await computeVacancyCacheVersion(ROOT)).toMatch(/^[a-f0-9]{12}$/)
  })
})

describe("buildCacheManifest", () => {
  it("tracks static assets, course pairs, headerGroups, island chunk refs, and skips _astro", async () => {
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
      await fs.writeFile(
        path.join(tmp, "mods/AAA08A.html"),
        '<html><script src="/_astro/base.aaa111.js"></script></html>'
      )
      await fs.writeFile(
        path.join(tmp, "mods/SC1003.html"),
        '<html><script src="/_astro/base.aaa111.js"></script><script src="/_astro/prereq-graph.ccc333.js"></script></html>'
      )
      await fs.writeFile(path.join(tmp, "mods/SC1003.md"), "# SC1003")
      await fs.writeFile(
        path.join(tmp, "mods/SC1003/2026/2.html"),
        '<html><script src="/_astro/offering.ddd444.js"></script></html>'
      )
      await fs.writeFile(
        path.join(tmp, "_redirects"),
        "/stars /timetable 301\n/old/* /new/:splat 301\n"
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
        path.join(tmp, "_astro/react.aaa111.js"),
        "console.log(1)"
      )
      await fs.writeFile(path.join(tmp, "cache-manifest.json"), "{}")

      const first = await buildCacheManifest({ root: ROOT, clientDir: tmp })
      const parsed = parseCacheManifest(JSON.stringify(first))

      expect(Object.keys(parsed.courses)).toEqual(["AAA08A", "SC1003"])
      expect(parsed.courses.SC1003).toMatch(/^[a-f0-9]{16}:[a-f0-9]{16}$/)
      expect(Object.keys(parsed.staticFiles)).toEqual([
        "/",
        "/articles",
        "/articles/guide",
        "/data/api/modules.json",
        "/mods",
        "/old/*",
        "/stars"
      ])
      expect(Object.keys(parsed.tags).sort()).toEqual(
        Object.keys(TAG_SPECS).sort()
      )
      expect(Object.keys(parsed.headerGroups)).toContain("static-data")
      expect(Object.keys(parsed.headerGroups)).toContain("static-site")

      // Rotating a conditional island chunk present only on a later course
      // (not `AAA08A.html`) still rotates `route-module-html`.
      await fs.writeFile(
        path.join(tmp, "mods/SC1003.html"),
        '<html><script src="/_astro/base.aaa111.js"></script><script src="/_astro/prereq-graph.eee555.js"></script></html>'
      )
      const second = await buildCacheManifest({ root: ROOT, clientDir: tmp })
      expect(second.tags["route-module-html"]).not.toBe(
        first.tags["route-module-html"]
      )

      // Editing built `_redirects` updates staticFiles and diffs cleanly
      // (stripping trailing `*` on splat redirects to a literal pathPrefix).
      await fs.writeFile(
        path.join(tmp, "_redirects"),
        "/stars /planner 301\n/old/* /v2/:splat 301\n"
      )
      const third = await buildCacheManifest({ root: ROOT, clientDir: tmp })
      const redirectDiff = diffCacheManifest(second, third)
      expect(redirectDiff.tags).toEqual([])
      expect(redirectDiff.pathPrefixes).toEqual(["/old/", "/stars"])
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

  it("purges exact index tags for all parent index pages instead of prefix matches", () => {
    const prevStatic: Record<string, string> = {}
    const nextStatic: Record<string, string> = {}
    for (const p of Object.keys(EXACT_INDEX_TAGS)) {
      prevStatic[p] = "1111111111111111"
      nextStatic[p] = "aaaaaaaaaaaaaaaa"
    }
    const diff = diffCacheManifest(
      sampleManifest({ staticFiles: prevStatic }),
      sampleManifest({ staticFiles: nextStatic })
    )
    expect(diff.tags).toEqual(Object.values(EXACT_INDEX_TAGS).sort())
    expect(diff.pathPrefixes).toEqual([])
  })

  it("purges not-found when a brand-new static route or bulk new course is added", () => {
    const prevStatic = sampleManifest({
      staticFiles: { "/": "1111111111111111" }
    })
    const nextStatic = sampleManifest({
      staticFiles: {
        "/": "1111111111111111",
        "/articles/new-guide": "2222222222222222"
      }
    })
    expect(diffCacheManifest(prevStatic, nextStatic)).toMatchObject({
      tags: ["not-found"],
      pathPrefixes: ["/articles/new-guide"]
    })

    // Bulk rollover adding >100 new courses must still purge `not-found`.
    const nextCourses: Record<string, string> = {}
    for (let i = 0; i < 120; i++) {
      nextCourses[`NW${1000 + i}`] = "1111111111111111:2222222222222222"
    }
    const bulkDiff = diffCacheManifest(
      sampleManifest({ courses: {} }),
      sampleManifest({ courses: nextCourses })
    )
    expect(bulkDiff.tags).toEqual([
      "course-data",
      "not-found",
      "static-courses",
      "static-mods"
    ])
  })

  it("purges only affected header groups when public/_headers changes", () => {
    const prev = sampleManifest()
    const next = sampleManifest({
      headerGroups: { ...BASE_HEADER_GROUPS, "static-data": "ffffffffffffffff" }
    })
    const diff = diffCacheManifest(prev, next)
    expect(diff.tags).toEqual(["static-data"])
    expect(diff.pathPrefixes).toEqual([])
  })

  it("includes og-versioned and archive in noBaseline fallback purge", () => {
    const diff = diffCacheManifest(null, sampleManifest())
    expect(diff.noBaseline).toBe(true)
    expect(diff.tags).toContain("og-versioned")
    expect(diff.tags).toContain("archive")
    expect(diff.tags).toContain("static-site")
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
