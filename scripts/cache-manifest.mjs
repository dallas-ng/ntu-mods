import crypto from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"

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

export const EXACT_INDEX_TAGS = {
  "/": "static-home",
  "/mods": "static-mods-index",
  "/articles": "static-articles-index",
  "/bde": "static-bde-index",
  "/calendar": "static-calendar-index",
  "/developers": "static-developers-index",
  "/developers/api": "static-developers-api-index",
  "/developers/github": "static-developers-github-index",
  "/developers/mcp": "static-developers-mcp-index",
  "/developers/mcp/tools": "static-developers-mcp-tools-index",
  "/developers/webmcp": "static-developers-webmcp-index",
  "/developers/webmcp/tools": "static-developers-webmcp-tools-index",
  "/sitemap": "static-sitemap-index",
  "/tools": "static-tools-index",
  "/topics": "static-topics-index"
}

const ALL_STATIC_GROUPS = [
  "static-site",
  "static-mods",
  "static-articles",
  "static-data",
  "static-courses",
  "static-media",
  "static-fonts",
  ...Object.values(EXACT_INDEX_TAGS)
]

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
 * through the runtime import graph (ignoring `import type` / `export type`),
 * plus non-JS inputs (fonts, logos, package versions, and its own cache
 * headers). `src/lib/edge-cache.ts` is excluded from raw file hashing so
 * editing one route's TTL never invalidates unrelated routes.
 */
export const TAG_SPECS = {
  "route-programme-au": {
    entries: ["src/astro/pages/api/programme-au.ts"],
    // `programmeAuArgs` in `src/lib/mcp/validate.ts` never reads semester data.
    skipFiles: [
      "src/data/api/current-semester.json",
      "src/data/api/semesters.json"
    ],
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
    includeModuleAstroRefs: true,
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
    // `?v=cardVersion(data)` already changes URL when semester status changes,
    // so only renderer/font/logo/dependency edits should purge `og-versioned`.
    skipFiles: ["src/data/api/current-semester.json"],
    extraPaths: OG_EXTRA_PATHS,
    pkgDeps: OG_PACKAGE_DEPS,
    headers: [VERSIONED_CARD_CACHE_HEADERS]
  },
  "og-calendar": {
    entries: ["src/astro/pages/og/calendar.png.ts"],
    extraPaths: OG_EXTRA_PATHS,
    pkgDeps: OG_PACKAGE_DEPS,
    headers: [edgeCacheHeaders(3600, 86400, { swr: 300, staleIfError: 3600 })]
  },
  walk: {
    entries: ["src/astro/pages/api/walk.ts"],
    // `isPipelineOn(db, "walks")` only checks the `"walks"` switch key in D1.
    skipFiles: ["pipelines/registry.json"],
    headers: [WALK_CACHE_HEADERS]
  },
  vacancies: {
    entries: [
      "src/astro/pages/api/vacancies.ts",
      "src/astro/pages/api/vacancies/[code].ts"
    ],
    headers: [VACANCY_CACHE_HEADERS]
  },
  "swap-board": {
    entries: ["src/astro/pages/api/swaps/board.ts"],
    headers: [SWAP_BOARD_CACHE_HEADERS, SWAP_BOARD_OFF_SEASON_CACHE_HEADERS]
  },
  "article-views": {
    entries: ["src/astro/pages/api/article-views.ts"],
    // Dev-only fallback `if (import.meta.env.DEV) import("@/astro/lib/articles")`.
    skipFiles: ["src/astro/lib/articles.ts"],
    headers: [ARTICLE_VIEWS_CACHE_HEADERS]
  },
  "posthog-assets": {
    entries: ["src/astro/pages/ingest/[...path].ts"],
    headers: [POSTHOG_ASSET_CACHE_HEADERS]
  },
  "not-found": {
    entries: [
      "src/astro/pages/not-found.astro",
      "src/lib/server/edge/worker-not-found.ts"
    ],
    // Hash `404.astro` itself (without tracing its module-page imports) so
    // edits to dynamic-path 404 markup or headers purge `not-found`.
    extraPaths: ["src/astro/pages/404.astro"],
    includeBuiltNotFound: true,
    headers: [MISS_CACHE_HEADERS]
  },
  redirects: {
    entries: [
      "src/lib/server/edge/worker-redirects.ts",
      "src/astro/middleware.ts"
    ],
    headers: []
  },
  "archive-headers": {
    entries: ["src/lib/server/edge/worker-archive.ts"],
    // `TERM_PATTERN` comes from `src/config/semester-terms.json`, not `current-semester.json`.
    skipFiles: ["src/data/api/current-semester.json"],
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

function isAllTypeNamedClause(clause) {
  const inner = /^\{\s*([\s\S]*?)\s*\}$/.exec(clause.trim())
  if (!inner) return false
  const items = inner[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
  return items.length > 0 && items.every((item) => /^type\s+/.test(item))
}

/**
 * Extracts runtime local module specifiers from JS/TS/Astro/CSS source.
 * Ignores `import type` / `export type` and all-type `{ type Foo }` clauses so
 * type-only references never create false-positive cache invalidations, while
 * matching bare side-effect imports (e.g. `import "@/styles/globals.css"`).
 */
export function extractImportSpecifiers(source) {
  // Strip block comments and line comments (preserving http:// and https://).
  const cleaned = source
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1")
  const specs = new Set()
  const add = (raw) => {
    const spec = raw.replace(/\?.*$/, "")
    if (
      spec.startsWith("@/") ||
      spec.startsWith("./") ||
      spec.startsWith("../")
    ) {
      specs.add(spec)
    }
  }

  // 1. Bare side-effect imports: `import "@/styles/globals.css"`
  for (const match of cleaned.matchAll(
    /(?:^|[;\n])\s*import\s+["']([^"']+)["']/g
  )) {
    add(match[1])
  }

  // 2. Runtime `import ... from "..."` and `export ... from "..."` (excluding
  //    `import type` / `export type` and all-type named imports).
  for (const match of cleaned.matchAll(
    /\b(?:import|export)\s+(?!type\b)(\*\s*(?:as\s+[\w$]+\s+)?|[\w$]+(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+[\w$]+))?|\{[^}]*\})\s+from\s+["']([^"']+)["']/g
  )) {
    const [, clause, spec] = match
    if (!isAllTypeNamedClause(clause)) add(spec)
  }

  // 3. Dynamic `import("...")`
  for (const match of cleaned.matchAll(
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g
  )) {
    add(match[1])
  }

  // 4. CSS `@import "..."` or `@import url("...")`
  for (const match of cleaned.matchAll(
    /@import\s+(?:url\(\s*)?["']([^"']+)["']\s*\)?/g
  )) {
    add(match[1])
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
 * Recursively traces runtime local imports from `entryRelPaths`.
 * Returns sorted project-relative paths (POSIX separators).
 */
export async function traceImportGraph(root, entryRelPaths, shared = {}) {
  const statCache = shared.statCache ?? new Map()
  const textCache = shared.textCache ?? new Map()
  const extraSkip = new Set(shared.skipFiles ?? [])
  const visited = new Set()
  const queue = entryRelPaths.map((rel) => path.resolve(root, rel))

  while (queue.length > 0) {
    const abs = queue.pop()
    const rel = path.relative(root, abs).split(path.sep).join("/")
    if (
      rel.startsWith("..") ||
      visited.has(rel) ||
      TRACE_SKIP_FILES.has(rel) ||
      extraSkip.has(rel)
    ) {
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

async function hashTagSpec(
  root,
  clientDir,
  pkgDepsMap,
  spec,
  shared,
  moduleAstroRefs = []
) {
  const hash = crypto.createHash("sha256")
  const traced = await traceImportGraph(root, spec.entries, {
    ...shared,
    skipFiles: spec.skipFiles
  })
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

  if (spec.includeModuleAstroRefs && moduleAstroRefs.length > 0) {
    hash.update(`module-astro-refs:${moduleAstroRefs.join(",")}`)
  }

  for (const dep of spec.pkgDeps ?? []) {
    hash.update(`pkg:${dep}=${pkgDepsMap[dep] ?? ""}`)
  }

  if (spec.headers?.length) {
    hash.update(`headers:${JSON.stringify(spec.headers)}`)
  }

  return hash.digest("hex").slice(0, 16)
}

/**
 * Hashes the full runtime import graph and edge cache headers of
 * `/api/vacancies/[code]` so `caches.default` keys rotate automatically
 * whenever any transitive runtime contributor or header changes (and stay
 * stable when unrelated routes' TTLs in `edge-cache.ts` change).
 */
export async function computeVacancyCacheVersion(root) {
  const shared = {
    statCache: new Map(),
    textCache: new Map(),
    bytesCache: new Map()
  }
  const full = await hashTagSpec(
    root,
    null,
    {},
    {
      entries: ["src/astro/pages/api/vacancies/[code].ts"],
      headers: [VACANCY_CACHE_HEADERS]
    },
    shared
  )
  return full.slice(0, 12)
}

/**
 * Parses `public/_headers` and hashes the effective source rules for each
 * static asset group (ignoring build-time `X-Data-Version` injection so daily
 * refreshes never falsely purge every static data file).
 */
export async function hashPublicHeadersByGroup(root) {
  const raw = await fs
    .readFile(path.join(root, "public/_headers"), "utf8")
    .catch(() => "")
  const blocks = raw
    .split(/\n{2,}/)
    .map((block) =>
      block
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith("#"))
    )
    .filter((lines) => lines.length > 0)

  const byGroup = new Map(ALL_STATIC_GROUPS.map((g) => [g, []]))
  const addTo = (groups, blockText) => {
    for (const g of groups) byGroup.get(g)?.push(blockText)
  }

  for (const [pattern, ...rules] of blocks) {
    if (
      pattern === "/_astro/*" ||
      pattern === "/_agent-search/*" ||
      SKIP_CLIENT_FILES.has(pattern.slice(1))
    ) {
      continue
    }
    const blockText = `${pattern}\n${rules.join("\n")}`
    if (pattern === "/*") {
      addTo(ALL_STATIC_GROUPS, blockText)
    } else if (pattern === "/*.md") {
      addTo(["static-site", "static-mods", "static-articles"], blockText)
    } else if (pattern === "/data/api/*") {
      addTo(["static-data", "static-courses"], blockText)
    } else if (pattern === "/data/api/courses/*") {
      addTo(["static-courses"], blockText)
    } else if (pattern === "/data/api/courses-latest/*") {
      addTo(["static-courses"], blockText)
    } else if (pattern === "/mods/*") {
      addTo(["static-mods"], blockText)
    } else if (pattern === "/articles/*") {
      addTo(["static-articles"], blockText)
    } else if (pattern === "/og/fonts/*") {
      addTo(["static-fonts"], blockText)
    } else {
      const sample = pattern.endsWith("/*")
        ? `${pattern.slice(0, -1)}x`
        : pattern
      addTo([staticGroupForPath(sample)], blockText)
    }
  }

  const out = {}
  for (const group of [...byGroup.keys()].sort()) {
    out[group] = shortHash(byGroup.get(group).join("\n---\n"))
  }
  return out
}

async function readRedirects(root, clientDir) {
  let raw = null
  if (clientDir) {
    raw = await fs
      .readFile(path.join(clientDir, "_redirects"), "utf8")
      .catch(() => null)
  }
  if (raw === null) {
    raw = await fs
      .readFile(path.join(root, "public/_redirects"), "utf8")
      .catch(() => "")
  }
  const byFrom = new Map()
  for (const line of raw.split("\n")) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const [from] = trimmed.split(/\s+/)
    if (from && from.startsWith("/")) {
      const list = byFrom.get(from) ?? []
      list.push(trimmed)
      byFrom.set(from, list)
    }
  }
  const entries = {}
  for (const [from, lines] of byFrom) {
    entries[from] = shortHash(lines.join("\n"))
  }
  return entries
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
  if (
    urlPath.startsWith("/data/api/courses/") ||
    urlPath.startsWith("/data/api/courses-latest/")
  ) {
    return "static-courses"
  }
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

async function scanClientAssets({ root, clientDir, coursesDir }) {
  const courseDataHashes = new Map()
  const coursePageFiles = new Map()
  const moduleAstroRefs = new Set()
  const staticFiles = await readRedirects(root, clientDir)

  if (clientDir) {
    const exists = await fs
      .stat(clientDir)
      .then((s) => s.isDirectory())
      .catch(() => false)
    if (exists) {
      const files = (await listClientFiles(clientDir)).sort()
      let next = 0
      const worker = async () => {
        while (next < files.length) {
          const rel = files[next++]
          const full = path.join(clientDir, rel)
          const courseJson = COURSE_JSON_REL.exec(rel)
          if (courseJson) {
            const code = courseJson[1].toUpperCase()
            courseDataHashes.set(code, shortHash(await fs.readFile(full)))
            continue
          }
          const coursePage = COURSE_PAGE_REL.exec(rel)
          if (coursePage) {
            const code = coursePage[1].toUpperCase()
            let list = coursePageFiles.get(code)
            if (!list) {
              list = []
              coursePageFiles.set(code, list)
            }
            const bytes = await fs.readFile(full)
            list.push([rel, shortHash(bytes)])
            if (rel.endsWith(".html")) {
              for (const match of bytes
                .toString("utf8")
                .matchAll(/\/_astro\/[A-Za-z0-9._-]+/g)) {
                moduleAstroRefs.add(match[0])
              }
            }
            continue
          }
          staticFiles[clientFileToUrlPath(rel)] = shortHash(
            await fs.readFile(full)
          )
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(64, files.length) }, worker)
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

  return {
    courses,
    staticFiles: sortedStatic,
    moduleAstroRefs: [...moduleAstroRefs].sort()
  }
}

/**
 * Builds the complete cache manifest written to `dist/client/cache-manifest.json`
 * on each deploy: auto-traced Worker route hashes, per-course data+page hashes,
 * per-file static asset hashes (including built `_redirects`), and per-group
 * `public/_headers` hashes.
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

  const [{ courses, staticFiles, moduleAstroRefs }, headerGroups] =
    await Promise.all([
      scanClientAssets({ root, clientDir, coursesDir }),
      hashPublicHeadersByGroup(root)
    ])

  const tagEntries = await Promise.all(
    Object.entries(TAG_SPECS).map(async ([tag, spec]) => [
      tag,
      await hashTagSpec(
        root,
        clientDir,
        pkgDepsMap,
        spec,
        shared,
        moduleAstroRefs
      )
    ])
  )

  return {
    version: 3,
    courses,
    staticFiles,
    headerGroups,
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
  if (!parsed || typeof parsed !== "object" || parsed.version !== 3) {
    throw new Error("Invalid cache manifest version")
  }
  const { courses, staticFiles, headerGroups, tags } = parsed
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
  if (
    !headerGroups ||
    typeof headerGroups !== "object" ||
    Array.isArray(headerGroups)
  ) {
    throw new Error("Invalid cache manifest headerGroups")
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
  for (const [group, hash] of Object.entries(headerGroups)) {
    if (
      !VALID_TAG.test(group) ||
      typeof hash !== "string" ||
      !SHORT_HEX.test(hash)
    ) {
      throw new Error(`Invalid header group in cache manifest: ${group}`)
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
  return { version: 3, courses, staticFiles, headerGroups, tags }
}

const splitCoursePair = (pair) => (pair ? pair.split(":") : ["-", "-"])

/**
 * Computes the minimal `{ tags, pathPrefixes }` to purge between the live
 * manifest and the newly deployed manifest.
 *
 * Unchanged courses, unchanged static assets, immutable `/_astro/*` chunks,
 * `archive` responses (unless archive code/headers changed), and unchanged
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
      ...ALL_STATIC_GROUPS,
      ...Object.keys(current.tags).map((t) =>
        t === "archive-headers" ? "archive" : t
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

  // 1. Worker route tags (auto-traced runtime import graphs + own headers/assets).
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

  // 2. `public/_headers` per-group rule changes.
  const allHeaderGroups = new Set([
    ...Object.keys(previous.headerGroups),
    ...Object.keys(current.headerGroups)
  ])
  for (const group of allHeaderGroups) {
    if (previous.headerGroups[group] !== current.headerGroups[group]) {
      tags.add(group)
    }
  }

  // 3. Per-course JSON data and prerendered `/mods/<CODE>*` pages.
  const dataChanged = []
  const pageChanged = []
  let addedAnyNewCourse = false
  const allCourseCodes = new Set([
    ...Object.keys(previous.courses),
    ...Object.keys(current.courses)
  ])
  for (const code of allCourseCodes) {
    const [prevData, prevPage] = splitCoursePair(previous.courses[code])
    const [nextData, nextPage] = splitCoursePair(current.courses[code])
    if (prevData !== nextData) {
      dataChanged.push(code)
      if (prevData === "-" && nextData !== "-") addedAnyNewCourse = true
    }
    if (prevPage !== nextPage) {
      pageChanged.push(code)
      if (prevPage === "-" && nextPage !== "-") addedAnyNewCourse = true
    }
  }

  if (addedAnyNewCourse) {
    // Newly added courses may have pre-cached 404s on `/data/api/courses/<CODE>.json`
    // (tagged `not-found`), even when bulk changes collapse to `static-courses`.
    tags.add("not-found")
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

  // 4. Non-course static files (HTML, `/data/api/*.json`, `/articles/*`, media, fonts, `_redirects`).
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

  const toPurgePrefix = (p) => (p.endsWith("/*") ? p.slice(0, -1) : p)

  for (const [group, paths] of changedByGroup) {
    if (paths.length > maxStaticGroupPurges) {
      tags.add(group)
    } else {
      for (const p of paths) pathPrefixes.add(toPurgePrefix(p))
    }
  }

  // Avoid redundant per-prefix purges already covered by a coarse group tag.
  for (const p of pathPrefixes) {
    if (p !== "/" && tags.has(staticGroupForPath(p))) {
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
