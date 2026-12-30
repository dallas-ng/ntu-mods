import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"

import {
  batchTags,
  buildCacheManifest,
  diffCacheManifest,
  parseCacheManifest,
  TAG_SOURCES
} from "../../scripts/cache-manifest.mjs"

const ROOT = path.resolve(__dirname, "../..")

const sampleManifest = (
  courses: Record<string, string>,
  tags: Record<string, string> = {
    "programme-au": "1111111111111111",
    "route-programme-au": "2222222222222222",
    "route-module-api": "3333333333333333",
    "route-module-md": "4444444444444444",
    "route-module-html": "5555555555555555",
    "route-og": "6666666666666666",
    "og-calendar": "7777777777777777",
    walk: "8888888888888888"
  }
) => ({ version: 1, courses, tags })

describe("cache-manifest", () => {
  it("tracks only existing source paths in TAG_SOURCES", async () => {
    for (const [tag, paths] of Object.entries(TAG_SOURCES)) {
      for (const rel of paths) {
        await expect(
          fs.stat(path.join(ROOT, rel)),
          `${tag} references missing path ${rel}`
        ).resolves.toBeDefined()
      }
    }
  })

  it("hashes course files and tag sources into a valid manifest", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "cache-manifest-"))
    try {
      await fs.writeFile(
        path.join(tmp, "SC1003.json"),
        '{"code":"SC1003","title":"Intro"}\n'
      )
      await fs.writeFile(
        path.join(tmp, "CZ2001.json"),
        '{"code":"CZ2001","title":"Algo"}\n'
      )
      const manifest = await buildCacheManifest({ root: ROOT, coursesDir: tmp })
      const parsed = parseCacheManifest(JSON.stringify(manifest))
      expect(Object.keys(parsed.courses)).toEqual(["CZ2001", "SC1003"])
      expect(Object.keys(parsed.tags).sort()).toEqual(
        Object.keys(TAG_SOURCES).sort()
      )
    } finally {
      await fs.rm(tmp, { recursive: true, force: true })
    }
  })

  it("purges zero tags on a UI-only deploy where courses and renderers did not change", () => {
    const base = sampleManifest({
      SC1003: "aaaaaaaaaaaaaaaa",
      CZ2001: "bbbbbbbbbbbbbbbb"
    })
    const diff = diffCacheManifest(base, structuredClone(base))
    expect(diff.tags).toEqual([])
    expect(diff.changedCourses).toEqual([])
    expect(diff.changedRouteTags).toEqual([])
  })

  it("purges only added, modified and deleted course tags on a data refresh", () => {
    const prev = sampleManifest({
      SC1003: "aaaaaaaaaaaaaaaa",
      CZ2001: "bbbbbbbbbbbbbbbb",
      MH1810: "cccccccccccccccc"
    })
    const next = sampleManifest({
      SC1003: "aaaaaaaaaaaaaaaa", // unchanged
      CZ2001: "dddddddddddddddd", // modified
      SC9999: "eeeeeeeeeeeeeeee" // added; MH1810 deleted
    })
    const diff = diffCacheManifest(prev, next)
    expect(diff.tags).toEqual(["mod-CZ2001", "mod-MH1810", "mod-SC9999"])
    expect(diff.collapsedToCourseData).toBe(false)
  })

  it("purges only the affected route tag when a single renderer changes", () => {
    const prev = sampleManifest({ SC1003: "aaaaaaaaaaaaaaaa" })
    const next = sampleManifest(
      { SC1003: "aaaaaaaaaaaaaaaa" },
      { ...prev.tags, "route-module-md": "ffffffffffffffff" }
    )
    const diff = diffCacheManifest(prev, next)
    expect(diff.tags).toEqual(["route-module-md"])
    expect(diff.collapsedToCourseData).toBe(false)
  })

  it("collapses mass course changes to course-data without touching immutable tags", () => {
    const prevCourses: Record<string, string> = {}
    const nextCourses: Record<string, string> = {}
    for (let i = 0; i < 160; i++) {
      const code = `SC${1000 + i}`
      prevCourses[code] = "aaaaaaaaaaaaaaaa"
      nextCourses[code] = "bbbbbbbbbbbbbbbb"
    }
    const diff = diffCacheManifest(
      sampleManifest(prevCourses),
      sampleManifest(nextCourses)
    )
    expect(diff.tags).toEqual(["course-data"])
    expect(diff.collapsedToCourseData).toBe(true)
    expect(diff.tags).not.toContain("og-versioned")
    expect(diff.tags).not.toContain("archive")
    expect(diff.tags).not.toContain("posthog-assets")
    expect(diff.tags).not.toContain("walk")
  })

  it("batches tag lists cleanly into groups of 30", () => {
    const tags = Array.from({ length: 65 }, (_, i) => `mod-SC${1000 + i}`)
    const batches = batchTags(tags)
    expect(batches.map((b) => b.length)).toEqual([30, 30, 5])
  })
})
