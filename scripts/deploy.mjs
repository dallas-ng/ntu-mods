import { spawnSync } from "node:child_process"
import fs from "node:fs/promises"

import { CURRENT_SEM } from "../src/lib/semester-terms.ts"
import { runDeployChecks } from "./deploy-checks.mjs"

const KEY = "59b2d3cb6fb844b8b9d417ea7c92c380"
const HOST = "ntumods.com"
const SITE = `https://${HOST}`
const ENDPOINT = "https://api.indexnow.org/IndexNow"
const MANIFEST = "indexnow-manifest.json"
const DATA_VERSION = "data-version.json"
const BATCH_SIZE = 100
const PURGE_BATCH_SIZE = 30
/** Above this many changed files (e.g. semester rollover), purge everything. */
const MAX_SELECTIVE_PURGE_URLS = 900
const SHARED_DATA_PURGE_PATHS = [
  "/api/programme-au",
  "/data/api/modules.json",
  "/data/api/status.json",
  "/data/api/semesters.json",
  "/data/api/calendar.json",
  "/data/api/random-samples.json",
  "/data/api/site-changes.json",
  `/data/api/indexes/${CURRENT_SEM}.json`,
  `/data/api/exams/${CURRENT_SEM}.json`,
  `/data/api/search/${CURRENT_SEM}.json`
]

async function readLiveFile(name) {
  const response = await fetch(`${SITE}/${name}?v=${Date.now()}`, {
    signal: AbortSignal.timeout(10_000)
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`${name} HTTP ${response.status}`)
  return response.text()
}

async function readLiveManifest() {
  return readLiveFile(MANIFEST)
}

function parseManifest(raw) {
  const routes = Object.entries(JSON.parse(raw))
  if (
    routes.length === 0 ||
    !routes.every(([route, hash]) =>
      /^\/(?!\/)[a-z0-9/._-]*$/i.test(route) &&
      (hash === null || (typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash)))
    )
  ) {
    throw new Error("Invalid IndexNow manifest")
  }
  return new Map(routes)
}

function parseDataVersion(raw) {
  const version = JSON.parse(raw)?.version
  if (typeof version !== "string" || !/^[a-f0-9]{64}$/.test(version)) {
    throw new Error("Invalid data version")
  }
  return version
}

async function readLocalDataVersion() {
  try {
    return parseDataVersion(await fs.readFile(`dist/client/${DATA_VERSION}`, "utf8"))
  } catch (error) {
    console.warn("[Cache] Could not read local data version:", error.message)
    return null
  }
}

async function readLiveDataVersion() {
  try {
    const raw = await readLiveFile(DATA_VERSION)
    return raw === null ? null : parseDataVersion(raw)
  } catch (error) {
    console.warn("[Cache] Could not read live data version:", error.message)
    return null
  }
}

async function purgeCache(zone, token, payload) {
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/zones/${zone}/purge_cache`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000)
    }
  )
  const body = await response.json().catch(() => null)
  if (!response.ok || body?.success !== true) {
    throw new Error(`Purge HTTP ${response.status}`)
  }
}

/**
 * Purges only URLs affected by a data change so versioned `?v=` OG cards stay
 * warm in Cloudflare's edge cache. Falls back to `purge_everything` when there
 * is no live manifest baseline or when too many routes changed at once.
 */
async function purgeCacheIfDataChanged(localVersion, liveVersion, changedRoutes) {
  if (localVersion === null) {
    console.warn("[Cache] No local data version. Cache not purged.")
    return
  }
  if (liveVersion === localVersion) {
    console.log("[Cache] data unchanged, cache kept")
    return
  }

  const zone = process.env.CLOUDFLARE_ZONE_ID
  const token = process.env.CLOUDFLARE_PURGE_TOKEN
  if (!zone || !token) {
    console.warn(
      "[Cache] data changed, but CLOUDFLARE_ZONE_ID or CLOUDFLARE_PURGE_TOKEN is missing; cache not purged"
    )
    return
  }

  try {
    if (changedRoutes === null) {
      await purgeCache(zone, token, { purge_everything: true })
      console.log("[Cache] data changed (no baseline), purged everything")
      return
    }
    const urls = new Set(
      SHARED_DATA_PURGE_PATHS.map((route) => new URL(route, SITE).href)
    )
    for (const route of changedRoutes) {
      urls.add(new URL(route, SITE).href)
      const mod = /^\/mods\/([A-Z0-9]+)$/.exec(route)
      if (mod) {
        urls.add(new URL(`/api/modules/${mod[1]}`, SITE).href)
        urls.add(new URL(`/mods/${mod[1]}.md`, SITE).href)
        urls.add(new URL(`/data/api/courses/${mod[1]}.json`, SITE).href)
      }
    }
    const list = [...urls]
    if (list.length > MAX_SELECTIVE_PURGE_URLS) {
      await purgeCache(zone, token, { purge_everything: true })
      console.log(
        `[Cache] data changed (${list.length} URLs), purged everything`
      )
      return
    }
    for (let i = 0; i < list.length; i += PURGE_BATCH_SIZE) {
      await purgeCache(zone, token, {
        files: list.slice(i, i + PURGE_BATCH_SIZE)
      })
    }
    console.log(
      `[Cache] data changed, selectively purged ${list.length} URL(s) (versioned OG cards kept)`
    )
  } catch (error) {
    console.warn("[Cache] Purge failed:", error.message)
  }
}

try {
  runDeployChecks()
} catch (error) {
  console.error("[Deploy]", error.message)
  process.exit(1)
}

const local = await fs.readFile(`dist/client/${MANIFEST}`, "utf8")
const current = parseManifest(local)
let previous
try {
  const live = await readLiveManifest()
  if (live !== null) previous = parseManifest(live)
} catch (error) {
  console.warn("[IndexNow] Could not read live baseline:", error.message)
}

// Written here rather than in `pnpm build`, so it ships with every production
// deploy (and only those) whatever the build pipeline looks like.
const writeVersion = spawnSync("node", ["scripts/write-data-version.mjs"], {
  stdio: "inherit"
})
if (writeVersion.status !== 0) {
  console.warn("[Cache] Could not write the data version.")
}

const localDataVersion = await readLocalDataVersion()
const liveDataVersion = await readLiveDataVersion()

const deploy = spawnSync(
  "pnpm",
  ["exec", "wrangler", "deploy", "--config", "dist/server/wrangler.json"],
  { stdio: "inherit" }
)
if (deploy.error) throw deploy.error
if (deploy.status !== 0) process.exit(deploy.status ?? 1)

if (!previous) {
  await purgeCacheIfDataChanged(localDataVersion, liveDataVersion, null)
  console.log("[IndexNow] No live baseline. Skipping submission.")
  process.exit(0)
}

const changed = [...current]
  .filter(([route, hash]) => !previous.has(route) || previous.get(route) !== hash)
  .map(([route]) => route)
const dropped = [...previous.keys()].filter((route) => !current.has(route))

// Purge before IndexNow so cache invalidation never depends on readLiveManifest()
// and HEAD checks on dropped routes see fresh responses.
await purgeCacheIfDataChanged(localDataVersion, liveDataVersion, [
  ...changed,
  ...dropped
])

try {
  if ((await readLiveManifest()) !== local) {
    throw new Error("The deployed manifest is not live yet")
  }

  for (let i = 0; i < dropped.length; i += 20) {
    // Older modules can leave the sitemap while their pages still resolve.
    await Promise.all(dropped.slice(i, i + 20).map(async (route) => {
      try {
        const response = await fetch(`${SITE}${route}`, {
          method: "HEAD",
          redirect: "manual",
          signal: AbortSignal.timeout(5_000)
        })
        if ([301, 302, 307, 308, 404, 410].includes(response.status)) changed.push(route)
      } catch (error) {
        console.warn(`[IndexNow] Could not check ${route}:`, error.message)
      }
    }))
  }

  console.log(`[IndexNow] ${changed.length} changed URLs`)
  for (let i = 0; i < changed.length; i += BATCH_SIZE) {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        host: HOST,
        key: KEY,
        keyLocation: `${SITE}/${KEY}.txt`,
        urlList: changed.slice(i, i + BATCH_SIZE).map((route) =>
          new URL(route, SITE).href
        )
      }),
      signal: AbortSignal.timeout(10_000)
    })
    if (!response.ok) throw new Error(`Submission HTTP ${response.status}`)
    console.log(`[IndexNow] Accepted (${response.status})`)
  }
} catch (error) {
  console.warn("[IndexNow]", error.message)
}
