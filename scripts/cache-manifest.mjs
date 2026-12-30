import crypto from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"

import { hashDir } from "./hash-dir.mjs"

export const CACHE_MANIFEST_FILE = "cache-manifest.json"
export const CACHE_PURGE_BATCH_SIZE = 30
/**
 * Free-tier `ctx.cache.purge()` allows 5 req/min; 150 tags at 30/req fits in
 * one burst. Above that (e.g. semester rollover), purge the single
 * `course-data` tag instead while still keeping versioned OG cards, archive
 * responses, walks and PostHog assets warm.
 */
export const MAX_COURSE_TAG_PURGES = 150

const COURSE_RENDERER_TAGS = [
  "route-module-api",
  "route-module-md",
  "route-module-html",
  "route-og"
]

/**
 * Source files and directories whose contents determine each cached Worker
 * route's output. Any change to a path listed under a tag changes that tag's
 * hash in `cache-manifest.json`, causing `scripts/deploy.mjs` to purge only
 * that tag (leaving every unrelated cache entry warm).
 */
export const TAG_SOURCES = {
  "programme-au": ["src/data/api/programme-au"],
  "route-programme-au": [
    "src/astro/pages/api/programme-au.ts",
    "src/lib/programme-au.ts",
    "src/lib/programme-au-query.ts",
    "src/lib/mcp/validate.ts",
    "src/lib/mcp/limits.ts",
    "src/lib/edge-cache.ts",
    "src/lib/server/json.ts"
  ],
  "route-module-api": [
    "src/astro/pages/api/modules/[code].ts",
    "src/lib/module-json.ts",
    "src/lib/course-file.ts",
    "src/lib/edge-cache.ts",
    "src/lib/server/json.ts"
  ],
  "route-module-md": [
    "src/astro/pages/mods/[module].md.ts",
    "src/astro/pages/mods/[module]/[year]/[semester].md.ts",
    "src/lib/server/edge/module-markdown.ts",
    "src/lib/markdown",
    "src/lib/markdown-footer.ts",
    "src/lib/course-file.ts",
    "src/lib/edge-cache.ts"
  ],
  "route-module-html": [
    "src/astro/pages/404.astro",
    "src/astro/components/ModsModulePage.astro",
    "src/astro/components/ModsOfferingPage.astro",
    "src/lib/course-file.ts",
    "src/lib/edge-cache.ts"
  ],
  "route-og": [
    "src/lib/server/edge/module-card.ts",
    "src/lib/server/edge/draw-card.ts",
    "src/lib/og",
    "src/lib/course-file.ts",
    "src/lib/edge-cache.ts"
  ],
  "og-calendar": [
    "src/astro/pages/og/calendar.png.ts",
    "src/lib/og/calendar.ts",
    "src/lib/og/cards.ts",
    "src/lib/academic-calendar.ts",
    "src/lib/edge-cache.ts"
  ],
  walk: [
    "src/astro/pages/api/walk.ts",
    "src/lib/walk-route.ts",
    "src/lib/venue-map.ts",
    "src/data/venues/routes.json",
    "src/lib/edge-cache.ts"
  ]
}

const shortHash = (bytes) =>
  crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 16)

async function hashPaths(root, entries) {
  const hash = crypto.createHash("sha256")
  for (const rel of [...entries].sort()) {
    const full = path.join(root, rel)
    const stat = await fs.stat(full)
    hash.update(rel)
    if (stat.isDirectory()) {
      hash.update(await hashDir(full))
    } else {
      hash.update(await fs.readFile(full))
    }
  }
  return hash.digest("hex").slice(0, 16)
}

async function hashCourseFiles(coursesDir) {
  const entries = await fs.readdir(coursesDir, { withFileTypes: true })
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort()
  const courses = {}
  await Promise.all(
    files.map(async (name) => {
      const code = name.slice(0, -".json".length).toUpperCase()
      const bytes = await fs.readFile(path.join(coursesDir, name))
      courses[code] = shortHash(bytes)
    })
  )
  return Object.fromEntries(
    Object.entries(courses).sort(([a], [b]) => a.localeCompare(b))
  )
}

/**
 * Builds the per-course and per-renderer hash manifest written to
 * `dist/client/cache-manifest.json` on each deploy.
 */
export async function buildCacheManifest({
  root,
  coursesDir = path.join(root, "public/data/api/courses")
}) {
  const [courses, tagEntries] = await Promise.all([
    hashCourseFiles(coursesDir),
    Promise.all(
      Object.entries(TAG_SOURCES).map(async ([tag, paths]) => [
        tag,
        await hashPaths(root, paths)
      ])
    )
  ])
  return {
    version: 1,
    courses,
    tags: Object.fromEntries(tagEntries)
  }
}

const SHORT_HEX = /^[a-f0-9]{16}$/
const COURSE_CODE = /^[A-Z0-9]+$/
const VALID_TAG = /^[\x21-\x2b\x2d-\x7e]{1,128}$/

export function parseCacheManifest(raw) {
  const parsed = JSON.parse(raw)
  if (!parsed || typeof parsed !== "object" || parsed.version !== 1) {
    throw new Error("Invalid cache manifest version")
  }
  const { courses, tags } = parsed
  if (!courses || typeof courses !== "object" || Array.isArray(courses)) {
    throw new Error("Invalid cache manifest courses")
  }
  if (!tags || typeof tags !== "object" || Array.isArray(tags)) {
    throw new Error("Invalid cache manifest tags")
  }
  for (const [code, hash] of Object.entries(courses)) {
    if (!COURSE_CODE.test(code) || typeof hash !== "string" || !SHORT_HEX.test(hash)) {
      throw new Error(`Invalid course entry in cache manifest: ${code}`)
    }
  }
  for (const [tag, hash] of Object.entries(tags)) {
    if (!VALID_TAG.test(tag) || typeof hash !== "string" || !SHORT_HEX.test(hash)) {
      throw new Error(`Invalid tag entry in cache manifest: ${tag}`)
    }
  }
  return { version: 1, courses, tags }
}

/**
 * Computes the minimal set of `Cache-Tag` values to purge between the
 * previously live manifest and the newly deployed manifest.
 *
 * Unchanged courses, versioned `?v=` OG cards (`og-versioned`), archived
 * offerings (`archive`), and PostHog assets (`posthog-assets`) are never
 * included.
 */
export function diffCacheManifest(
  previous,
  current,
  { maxCourseTags = MAX_COURSE_TAG_PURGES } = {}
) {
  if (!previous) {
    return {
      tags: ["course-data", ...Object.keys(current.tags)].sort(),
      changedCourses: [],
      changedRouteTags: Object.keys(current.tags).sort(),
      collapsedToCourseData: true,
      noBaseline: true
    }
  }

  const changedRouteTags = []
  const allTagKeys = new Set([
    ...Object.keys(previous.tags),
    ...Object.keys(current.tags)
  ])
  for (const tag of allTagKeys) {
    if (previous.tags[tag] !== current.tags[tag]) {
      changedRouteTags.push(tag)
    }
  }
  changedRouteTags.sort()

  const changedCourses = []
  const allCourseCodes = new Set([
    ...Object.keys(previous.courses),
    ...Object.keys(current.courses)
  ])
  for (const code of allCourseCodes) {
    if (previous.courses[code] !== current.courses[code]) {
      changedCourses.push(code)
    }
  }
  changedCourses.sort()

  const tags = new Set(changedRouteTags)
  const allCourseRenderersChanged = COURSE_RENDERER_TAGS.every((tag) =>
    tags.has(tag)
  )
  const collapsedToCourseData =
    changedCourses.length > maxCourseTags ||
    (changedCourses.length > 0 && allCourseRenderersChanged)

  if (collapsedToCourseData) {
    tags.add("course-data")
  } else {
    for (const code of changedCourses) {
      tags.add(`mod-${code}`)
    }
  }

  return {
    tags: [...tags].sort(),
    changedCourses,
    changedRouteTags,
    collapsedToCourseData,
    noBaseline: false
  }
}

export function batchTags(tags, batchSize = CACHE_PURGE_BATCH_SIZE) {
  const batches = []
  for (let i = 0; i < tags.length; i += batchSize) {
    batches.push(tags.slice(i, i + batchSize))
  }
  return batches
}
