import crypto from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"

import {
  ARCHIVE_CACHE_HEADERS,
  ARTICLE_VIEWS_CACHE_HEADERS,
  MISS_CACHE_HEADERS,
  ON_DEMAND_CACHE_HEADERS,
  POSTHOG_ASSET_CACHE_HEADERS,
  VACANCY_CACHE_HEADERS,
  VERSIONED_CARD_CACHE_HEADERS,
  WALK_CACHE_HEADERS
} from "../src/lib/edge-cache.ts"
import { hashDir } from "./hash-dir.mjs"

export const CACHE_MANIFEST_FILE = "cache-manifest.json"
/** Cloudflare `ctx.cache.purge()` allows up to 100 combined ops per request. */
export const CACHE_PURGE_BATCH_SIZE = 100
/** Collapse per-course purges into coarse group tags above this count. */
export const MAX_COURSE_INDIVIDUAL_PURGES = 100
/** Collapse per-file static purges within a group into its coarse tag above this count. */
export const MAX_STATIC_GROUP_INDIVIDUAL_PURGES = 30

const COURSE_RENDERER_TAGS = [
  "route-module-api",
  "route-module-md",
  "route-module-html",
  "route-og"
]

const STATIC_MEDIA_EXACT = new Set([
  "/favicon.ico",
  "/logo.png",
  "/logo.webp",
  "/logo-lg.webp",
  "/apple-touch-icon.png",
  "/apple-touch-icon-precomposed.png",
  "/not-found.svg"
])

const STATIC_MEDIA_PREFIXES = ["/appearance/", "/landing/", "/logos/"]

const EXACT_INDEX_TAGS = {
  "/": "static-home",
  "/mods": "static-mods-index",
  "/articles": "static-articles-index"
}

const SKIP_CLIENT_FILES = new Set([
  "_headers",
  "_redirects",
  "cache-manifest.json",
  "data-version.json",
  "semester-versions.json",
  "indexnow-manifest.json"
])

const SKIP_CLIENT_PREFIXES = ["_astro/", "_agent-search/"]

const OG_EXTRA_PATHS = [
  "public/og/fonts/inter-500.ttf",
  "public/og/fonts/inter-700.ttf",
  "public/logo.png"
]

const OG_PACKAGE_DEPS = ["satori", "@resvg/resvg-wasm"]

/**
 * Each Worker cache tag is traced automatically from its route entrypoints
 * through the static import graph, plus any non-JS inputs (fonts, logos,
 * package versions, and its own cache headers). `src/lib/edge-cache.ts` is
 * excluded from raw file hashing so editing one route's TTL never invalidates
 * unrelated routes.
 */
export const TAG_SPECS = {
  "route-programme-au": {
    entries: ["src/astro/pages/api/programme-au.ts"],
    extraPaths: ["src/data/api/programme-au"],
    headers: [ON_DEMAND_CACHE_HEADERS, MISS_CACHE_HEADERS]
  },
  "route-module-api": {
    entries: ["src/astro/pages/api/modules/[code].ts"],
    headers: [ON_DEMAND_CACHE_HEADERS, MISS_CACHE_HEADERS]
  },
  "route-module-md": {
    entries: [
      "src/astro/pages/mods/[module].md.ts",
      "src/astro/pages/mods/[module]/[year]/[semester].md.ts"
    ],
    headers: [ON_DEMAND_CACHE_HEADERS, MISS_CACHE_HEADERS]
  },
  "route-module-html": {
    entries: ["src/astro/pages/404.astro", "src/astro/pages/not-found.astro"],
    extraPaths: ["content/articles"],
    includeBuiltNotFound: true,
    headers: [ON_DEMAND_CACHE_HEADERS, MISS_CACHE_HEADERS]
  },
  "route-og": {
    entries: [
      "src/astro/pages/og/mods/[code].png.ts",
      "src/astro/pages/og/mods/[code]/[year]/[semester].png.ts"
    ],
    extraPaths: OG_EXTRA_PATHS,
    pkgDeps: OG_PACKAGE_DEPS,
    headers: [ON_DEMAND_CACHE_HEADERS, MISS_CACHE_HEADERS]
  },
  "og-versioned": {
    entries: [
      "src/astro/pages/og/mods/[code].png.ts",
      "src/astro/pages/og/mods/[code]/[year]/[semester].png.ts"
    ],
    extraPaths: OG_EXTRA_PATHS,
    pkgDeps: OG_PACKAGE_DEPS,
    headers: [VERSIONED_CARD_CACHE_HEADERS]
  },
  "og-calendar": {
    entries: ["src/astro/pages/og/calendar.png.ts"],
    extraPaths: OG_EXTRA_PATHS,
    pkgDeps: OG_PACKAGE_DEPS,
    headers: []
  },
  walk: {
    entries: ["src/astro/pages/api/walk.ts"],
    headers: [WALK_CACHE_HEADERS]
  },
  vacancies: {
    entries: [
      "src/astro/pages/api/vacancies.ts",
      "src/astro/pages/api/vacancies/[code].ts"
    ],
    headers: [VACANCY_CACHE_HEADERS]
  },
  "article-views": {
    entries: ["src/astro/pages/api/article-views.ts"],
    headers: [ARTICLE_VIEWS_CACHE_HEADERS]
  },
  "posthog-assets": {
    entries: ["src/astro/pages/ingest/[...path].ts"],
    headers: [POSTHOG_ASSET_CACHE_HEADERS]
  },
  "not-found": {
    entries: ["src/astro/pages/not-found.astro", "src/astro/pages/404.astro"],
    includeBuiltNotFound: true,
    headers: [MISS_CACHE_HEADERS]
  },
  redirects: {
    entries: ["src/lib/trailing-slash.ts", "src/astro/middleware.ts"],
    headers: []
  },
  "archive-headers": {
    entries: [],
    headers: [ARCHIVE_CACHE_HEADERS]
  }
}

const TRACE_SKIP_FILES = new Set(["src/lib/edge-cache.ts"])
const RESOLVE_EXTENSIONS = [
  "",
  ".ts",
  ".tsx",
  ".mts",
  ".js",
  ".mjs",
  ".astro",
  ".json",
  ".css",
  "/index.ts",
  "/index.tsx",
  "/index.mts",
  "/index.js",
  "/index.mjs"
]
const TRACEABLE_TEXT_EXT = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".js",
  ".mjs",
  ".astro",
  ".css"
])

const shortHash = (bytes) =>
  crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 16)

function extractImportSpecifiers(source) {
  // Strip block comments and line comments (without stripping http:// / https://).
  const cleaned = source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1")
  const specs = new Set()
  const patterns = [
    /\b(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /@import\s+(?:url\(\s*)?["']([^"']+)["']\s*\)?/g
  ]
  for (const re of patterns) {
    for (const match of cleaned.matchAll(re)) {
      const spec = match[1].replace(/\?.*$/, "")
      if (spec.startsWith("@/") || spec.startsWith("./") || spec.startsWith("../")) {
        specs.add(spec)
      }
    }
  }
  return [...specs]
}

async function resolveLocalImport(root, fromFile, spec, statCache) {
  const base = spec.startsWith("@/")
    ? path.join(root, "src", spec.slice(2))
    : path.resolve(path.dirname(fromFile), spec)

  for (const ext of RESOLVE_EXTENSIONS) {
    const candidate = base + ext
    let isFile = statCache.get(candidate)
    if (isFile === undefined) {
      isFile = await fs
        .stat(candidate)
        .then((s) => s.isFile())
        .catch(() => false)
      statCache.set(candidate, isFile)
    }
    if (isFile) return candidate
  }
  return null
}

/**
 * Recursively traces static and dynamic local imports from `entryRelPaths`.
 * Returns sorted project-relative paths (POSIX separators).
 */
export async function traceImportGraph(root, entryRelPaths, shared = {}) {
  const statCache = shared.statCache ?? new Map()
  const textCache = shared.textCache ?? new Map()
  const visited = new Set()
  const queue = entryRelPaths.map((rel) => path.resolve(root, rel))

  while (queue.length > 0) {
    const abs = queue.pop()
    const rel = path.relative(root, abs).split(path.sep).join("/")
    if (rel.startsWith("..") || visited.has(rel) || TRACE_SKIP_FILES.has(rel)) {
      continue
    }
    let isFile = statCache.get(abs)
    if (isFile === undefined) {
      isFile = await fs
        .stat(abs)
        .then((s) => s.isFile())
        .catch(() => false)
      statCache.set(abs, isFile)
    }
    if (!isFile) continue
    visited.add(rel)

    if (!TRACEABLE_TEXT_EXT.has(path.extname(abs))) continue
    let source = textCache.get(abs)
    if (source === undefined) {
      source = await fs.readFile(abs, "utf8")
      textCache.set(abs, source)
    }
    for (const spec of extractImportSpecifiers(source)) {
      const resolved = await resolveLocalImport(root, abs, spec, statCache)
      if (resolved) queue.push(resolved)
    }
  }

  return [...visited].sort()
}

async function hashTagSpec(root, clientDir, pkgDepsMap, spec, shared) {
  const hash = crypto.createHash("sha256")
  const traced = await traceImportGraph(root, spec.entries, shared)
  const paths = [...new Set([...traced, ...(spec.extraPaths ?? [])])].sort()

  for (const rel of paths) {
    const full = path.join(root, rel)
    const stat = await fs.stat(full)
    hash.update(rel)
    if (stat.isDirectory()) {
      hash.update(await hashDir(full))
    } else {
      let bytes = shared.bytesCache.get(full)
      if (bytes === undefined) {
        bytes = await fs.readFile(full)
        shared.bytesCache.set(full, bytes)
      }
      hash.update(bytes)
    }
  }

  if (spec.includeBuiltNotFound && clientDir) {
    const builtNotFound = path.join(clientDir, "not-found.html")
    const bytes = await fs.readFile(builtNotFound).catch(() => null)
    if (bytes) {
      hash.update("built:not-found.html")
      hash.update(bytes)
    }
  }

  for (const dep of spec.pkgDeps ?? []) {
    hash.update(`pkg:${dep}=${pkgDepsMap[dep] ?? ""}`)
  }

  if (spec.headers?.length) {
    hash.update(`headers:${JSON.stringify(spec.headers)}`)
  }

  return hash.digest("hex").slice(0, 16)
}

async function listClientFiles(dir, prefix = "") {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const out = []
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (SKIP_CLIENT_PREFIXES.some((p) => rel.startsWith(p))) continue
    if (entry.isDirectory()) {
      out.push(...(await listClientFiles(path.join(dir, entry.name), rel)))
    } else if (entry.isFile() && !SKIP_CLIENT_FILES.has(rel)) {
      out.push(rel)
    }
  }
  return out
}

/** Map a `dist/client/` relative file path to its public request path. */
export function clientFileToUrlPath(rel) {
  if (rel === "index.html") return "/"
  if (rel.endsWith("/index.html")) return `/${rel.slice(0, -"/index.html".length)}`
  if (rel.endsWith(".html")) return `/${rel.slice(0, -".html".length)}`
  return `/${rel}`
}

/** Coarse `Cache-Tag` group in `public/_headers` for a non-course static path. */
export function staticGroupForPath(urlPath) {
  if (urlPath in EXACT_INDEX_TAGS) return EXACT_INDEX_TAGS[urlPath]
  if (urlPath.startsWith("/articles/")) return "static-articles"
  if (urlPath.startsWith("/mods/")) return "static-mods"
  if (urlPath.startsWith("/data/api/courses/")) return "static-courses"
  if (urlPath.startsWith("/data/api/")) return "static-data"
  if (urlPath.startsWith("/og/fonts/")) return "static-fonts"
  if (
    STATIC_MEDIA_EXACT.has(urlPath) ||
    STATIC_MEDIA_PREFIXES.some((prefix) => urlPath.startsWith(prefix))
  ) {
    return "static-media"
  }
  return "static-site"
}

const COURSE_JSON_REL = /^data\/api\/courses\/([A-Z0-9]+)\.json$/i
const COURSE_PAGE_REL = /^mods\/([A-Z0-9]+)(?:\.(?:html|md)|\/.+)$/i

async function scanClientAssets({ clientDir, coursesDir }) {
  const courseDataHashes = new Map()
  const coursePageFiles = new Map()
  const staticFiles = {}

  if (clientDir) {
    const exists = await fs
      .stat(clientDir)
      .then((s) => s.isDirectory())
      .catch(() => false)
    if (exists) {
      const files = (await listClientFiles(clientDir)).sort()
      await Promise.all(
        files.map(async (rel) => {
          const full = path.join(clientDir, rel)
          const courseJson = COURSE_JSON_REL.exec(rel)
          if (courseJson) {
            const code = courseJson[1].toUpperCase()
            courseDataHashes.set(code, shortHash(await fs.readFile(full)))
            return
          }
          const coursePage = COURSE_PAGE_REL.exec(rel)
          if (coursePage) {
            const code = coursePage[1].toUpperCase()
            let list = coursePageFiles.get(code)
            if (!list) {
              list = []
              coursePageFiles.set(code, list)
            }
            list.push([rel, shortHash(await fs.readFile(full))])
            return
          }
          staticFiles[clientFileToUrlPath(rel)] = shortHash(
            await fs.readFile(full)
          )
        })
      )
    }
  }

  // Fallback to `coursesDir` if `clientDir` had no `data/api/courses/` (e.g. tests).
  if (courseDataHashes.size === 0 && coursesDir) {
    const entries = await fs
      .readdir(coursesDir, { withFileTypes: true })
      .catch(() => [])
    await Promise.all(
      entries
        .filter((e) => e.isFile() && e.name.endsWith(".json"))
        .map(async (e) => {
          const code = e.name.slice(0, -".json".length).toUpperCase()
          const bytes = await fs.readFile(path.join(coursesDir, e.name))
          courseDataHashes.set(code, shortHash(bytes))
        })
    )
  }

  const allCodes = new Set([
    ...courseDataHashes.keys(),
    ...coursePageFiles.keys()
  ])
  const courses = {}
  for (const code of [...allCodes].sort()) {
    const dataHash = courseDataHashes.get(code) ?? "-"
    const pages = coursePageFiles.get(code)
    let pageHash = "-"
    if (pages && pages.length > 0) {
      pages.sort(([a], [b]) => a.localeCompare(b))
      const h = crypto.createHash("sha256")
      for (const [rel, fileHash] of pages) {
        h.update(rel)
        h.update(":")
        h.update(fileHash)
        h.update("\n")
      }
      pageHash = h.digest("hex").slice(0, 16)
    }
    courses[code] = `${dataHash}:${pageHash}`
  }

  const sortedStatic = Object.fromEntries(
    Object.entries(staticFiles).sort(([a], [b]) => a.localeCompare(b))
  )

  return { courses, staticFiles: sortedStatic }
}

/**
 * Builds the complete cache manifest written to `dist/client/cache-manifest.json`
 * on each deploy: auto-traced Worker route hashes, per-course data+page hashes,
 * and per-file static asset hashes.
 */
export async function buildCacheManifest({
  root,
  clientDir = path.join(root, "dist/client"),
  coursesDir = path.join(root, "public/data/api/courses")
}) {
  const pkg = JSON.parse(
    await fs.readFile(path.join(root, "package.json"), "utf8")
  )
  const pkgDepsMap = { ...pkg.dependencies, ...pkg.devDependencies }
  const shared = {
    statCache: new Map(),
    textCache: new Map(),
    bytesCache: new Map()
  }

  const [{ courses, staticFiles }, tagEntries] = await Promise.all([
    scanClientAssets({ clientDir, coursesDir }),
    Promise.all(
      Object.entries(TAG_SPECS).map(async ([tag, spec]) => [
        tag,
        await hashTagSpec(root, clientDir, pkgDepsMap, spec, shared)
      ])
    )
  ])

  return {
    version: 2,
    courses,
    staticFiles,
    tags: Object.fromEntries(tagEntries)
  }
}

const SHORT_HEX = /^[a-f0-9]{16}$/
const COURSE_PAIR = /^(?:[a-f0-9]{16}|-):(?:[a-f0-9]{16}|-)$/
const COURSE_CODE = /^[A-Z0-9]+$/
const VALID_TAG = /^[\x21-\x2b\x2d-\x7e]{1,128}$/
const VALID_PATH = /^\/[^\s?#]{0,512}$/

export function parseCacheManifest(raw) {
  const parsed = JSON.parse(raw)
  if (!parsed || typeof parsed !== "object" || parsed.version !== 2) {
    throw new Error("Invalid cache manifest version")
  }
  const { courses, staticFiles, tags } = parsed
  if (!courses || typeof courses !== "object" || Array.isArray(courses)) {
    throw new Error("Invalid cache manifest courses")
  }
  if (
    !staticFiles ||
    typeof staticFiles !== "object" ||
    Array.isArray(staticFiles)
  ) {
    throw new Error("Invalid cache manifest staticFiles")
  }
  if (!tags || typeof tags !== "object" || Array.isArray(tags)) {
    throw new Error("Invalid cache manifest tags")
  }
  for (const [code, pair] of Object.entries(courses)) {
    if (
      !COURSE_CODE.test(code) ||
      typeof pair !== "string" ||
      !COURSE_PAIR.test(pair)
    ) {
      throw new Error(`Invalid course entry in cache manifest: ${code}`)
    }
  }
  for (const [urlPath, hash] of Object.entries(staticFiles)) {
    if (
      !VALID_PATH.test(urlPath) ||
      typeof hash !== "string" ||
      !SHORT_HEX.test(hash)
    ) {
      throw new Error(`Invalid static file entry in cache manifest: ${urlPath}`)
    }
  }
  for (const [tag, hash] of Object.entries(tags)) {
    if (
      !VALID_TAG.test(tag) ||
      typeof hash !== "string" ||
      !SHORT_HEX.test(hash)
    ) {
      throw new Error(`Invalid tag entry in cache manifest: ${tag}`)
    }
  }
  return { version: 2, courses, staticFiles, tags }
}

const splitCoursePair = (pair) => (pair ? pair.split(":") : ["-", "-"])

/**
 * Computes the minimal `{ tags, pathPrefixes }` to purge between the live
 * manifest and the newly deployed manifest.
 *
 * Unchanged courses, unchanged static assets, immutable `/_astro/*` chunks,
 * `archive` responses (unless `archive-headers` changed), and unchanged
 * `og-versioned` PNGs are never purged.
 */
export function diffCacheManifest(
  previous,
  current,
  {
    maxCoursePurges = MAX_COURSE_INDIVIDUAL_PURGES,
    maxStaticGroupPurges = MAX_STATIC_GROUP_INDIVIDUAL_PURGES
  } = {}
) {
  if (!previous) {
    const initialTags = new Set([
      "course-data",
      "static-site",
      "static-home",
      "static-mods",
      "static-mods-index",
      "static-articles",
      "static-articles-index",
      "static-data",
      "static-courses",
      "static-media",
      "static-fonts",
      ...Object.keys(current.tags).filter(
        (t) => t !== "archive-headers" && t !== "og-versioned"
      )
    ])
    return {
      tags: [...initialTags].sort(),
      pathPrefixes: [],
      noBaseline: true
    }
  }

  const tags = new Set()
  const pathPrefixes = new Set()

  // 1. Worker route tags (auto-traced import graphs + own headers/assets).
  const allTagKeys = new Set([
    ...Object.keys(previous.tags),
    ...Object.keys(current.tags)
  ])
  for (const tag of allTagKeys) {
    if (previous.tags[tag] !== current.tags[tag]) {
      tags.add(tag === "archive-headers" ? "archive" : tag)
    }
  }

  const allCourseRenderersChanged = COURSE_RENDERER_TAGS.every((tag) =>
    tags.has(tag)
  )
  if (allCourseRenderersChanged) {
    // Keep the individual route tags too so 308 canonical redirects tagged only
    // with their route tag are purged alongside `course-data` responses.
    tags.add("course-data")
  }

  // 2. Per-course JSON data and prerendered `/mods/<CODE>*` pages.
  const dataChanged = []
  const pageChanged = []
  const allCourseCodes = new Set([
    ...Object.keys(previous.courses),
    ...Object.keys(current.courses)
  ])
  for (const code of allCourseCodes) {
    const [prevData, prevPage] = splitCoursePair(previous.courses[code])
    const [nextData, nextPage] = splitCoursePair(current.courses[code])
    if (prevData !== nextData) dataChanged.push(code)
    if (prevPage !== nextPage) pageChanged.push(code)
  }

  if (dataChanged.length > maxCoursePurges) {
    tags.add("course-data")
    tags.add("static-courses")
  } else {
    for (const code of dataChanged) {
      if (!tags.has("course-data")) tags.add(`mod-${code}`)
      pathPrefixes.add(`/data/api/courses/${code}.json`)
    }
  }

  if (pageChanged.length > maxCoursePurges) {
    tags.add("static-mods")
  } else {
    for (const code of pageChanged) {
      pathPrefixes.add(`/mods/${code}`)
    }
  }

  // 3. Non-course static files (HTML, `/data/api/*.json`, `/articles/*`, media, fonts).
  const changedByGroup = new Map()
  let addedAnyStaticRoute = false
  const allStaticPaths = new Set([
    ...Object.keys(previous.staticFiles),
    ...Object.keys(current.staticFiles)
  ])
  for (const urlPath of allStaticPaths) {
    const prevHash = previous.staticFiles[urlPath]
    const nextHash = current.staticFiles[urlPath]
    if (prevHash === nextHash) continue
    if (prevHash === undefined) addedAnyStaticRoute = true

    if (urlPath in EXACT_INDEX_TAGS) {
      tags.add(EXACT_INDEX_TAGS[urlPath])
      continue
    }

    const group = staticGroupForPath(urlPath)
    let list = changedByGroup.get(group)
    if (!list) {
      list = []
      changedByGroup.set(group, list)
    }
    list.push(urlPath)
  }

  if (addedAnyStaticRoute) {
    tags.add("not-found")
  }

  for (const [group, paths] of changedByGroup) {
    if (paths.length > maxStaticGroupPurges) {
      tags.add(group)
    } else {
      for (const p of paths) pathPrefixes.add(p)
    }
  }

  // Avoid redundant per-prefix purges already covered by a coarse group tag.
  for (const p of pathPrefixes) {
    if (tags.has(staticGroupForPath(p))) {
      pathPrefixes.delete(p)
    }
  }

  return {
    tags: [...tags].sort(),
    pathPrefixes: [...pathPrefixes].sort(),
    noBaseline: false
  }
}

/**
 * Packs combined `tags` and `pathPrefixes` into purge payloads of at most
 * `batchSize` (100) total operations each, matching Cloudflare's Free-tier
 * `ctx.cache.purge()` per-request limit.
 */
export function batchPurgeOps(
  tags,
  pathPrefixes = [],
  batchSize = CACHE_PURGE_BATCH_SIZE
) {
  const ops = [
    ...tags.map((value) => ({ kind: "tags", value })),
    ...pathPrefixes.map((value) => ({ kind: "pathPrefixes", value }))
  ]
  const batches = []
  for (let i = 0; i < ops.length; i += batchSize) {
    const slice = ops.slice(i, i + batchSize)
    const batch = {}
    const batchTags = slice
      .filter((op) => op.kind === "tags")
      .map((op) => op.value)
    const batchPrefixes = slice
      .filter((op) => op.kind === "pathPrefixes")
      .map((op) => op.value)
    if (batchTags.length > 0) batch.tags = batchTags
    if (batchPrefixes.length > 0) batch.pathPrefixes = batchPrefixes
    batches.push(batch)
  }
  return batches
}
