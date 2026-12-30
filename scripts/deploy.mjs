import { spawnSync } from "node:child_process"
import fs from "node:fs/promises"

import {
  batchTags,
  CACHE_MANIFEST_FILE,
  diffCacheManifest,
  parseCacheManifest
} from "./cache-manifest.mjs"
import { runDeployChecks } from "./deploy-checks.mjs"

const KEY = "59b2d3cb6fb844b8b9d417ea7c92c380"
const HOST = "ntumods.com"
const SITE = `https://${HOST}`
const ENDPOINT = "https://api.indexnow.org/IndexNow"
const MANIFEST = "indexnow-manifest.json"
const BATCH_SIZE = 100
const LIVE_PROPAGATION_ATTEMPTS = 5
const LIVE_PROPAGATION_DELAY_MS = 2_000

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

async function waitForLiveFile(name, expectedText) {
  for (let attempt = 1; attempt <= LIVE_PROPAGATION_ATTEMPTS; attempt++) {
    try {
      if ((await readLiveFile(name)) === expectedText) return true
    } catch {
      // Retry while the newly deployed Worker version propagates.
    }
    if (attempt < LIVE_PROPAGATION_ATTEMPTS) {
      await new Promise((resolve) =>
        setTimeout(resolve, LIVE_PROPAGATION_DELAY_MS)
      )
    }
  }
  return false
}

async function purgeChangedWorkerCache(previousCache, currentCache) {
  if (!currentCache) {
    console.warn("[Cache] No local cache manifest. Workers Cache not purged.")
    return
  }
  const diff = diffCacheManifest(previousCache, currentCache)
  if (diff.tags.length === 0) {
    console.log(
      "[Cache] no cached Worker routes or courses changed; keeping 100% of Workers Cache warm"
    )
    return
  }

  const token = process.env.CACHE_PURGE_TOKEN
  if (!token) {
    console.warn(
      `[Cache] ${diff.tags.length} tag(s) changed, but CACHE_PURGE_TOKEN is missing; Workers Cache not purged`
    )
    return
  }

  const batches = batchTags(diff.tags)
  try {
    for (const tags of batches) {
      const response = await fetch(`${SITE}/api/cache-purge`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ tags }),
        signal: AbortSignal.timeout(10_000)
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.ok !== true) {
        throw new Error(
          `Purge HTTP ${response.status}: ${JSON.stringify(body)}`
        )
      }
    }
    const sample = diff.tags.slice(0, 8).join(", ")
    const suffix = diff.tags.length > 8 ? ", ..." : ""
    console.log(
      `[Cache] selectively purged ${diff.tags.length} tag(s) in ${batches.length} request(s) (${sample}${suffix}); unchanged courses, versioned OG cards, walks and archive kept warm`
    )
  } catch (error) {
    console.warn("[Cache] Workers Cache purge failed:", error.message)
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
let previousCache = null
try {
  const [live, liveCache] = await Promise.all([
    readLiveManifest(),
    readLiveFile(CACHE_MANIFEST_FILE).catch((error) => {
      console.warn("[Cache] Could not read live cache manifest:", error.message)
      return null
    })
  ])
  if (live !== null) previous = parseManifest(live)
  if (liveCache !== null) previousCache = parseCacheManifest(liveCache)
} catch (error) {
  console.warn("[IndexNow] Could not read live baseline:", error.message)
}

// Written here rather than in `pnpm build`, so it ships with every production
// deploy (and only those) whatever the build pipeline looks like.
const writeVersion = spawnSync("node", ["scripts/write-data-version.mjs"], {
  stdio: "inherit"
})
if (writeVersion.status !== 0) {
  console.warn("[Deploy] Could not write the data version.")
}

let localCacheRaw = null
let currentCache = null
try {
  localCacheRaw = await fs.readFile(`dist/client/${CACHE_MANIFEST_FILE}`, "utf8")
  currentCache = parseCacheManifest(localCacheRaw)
} catch (error) {
  console.warn("[Cache] Could not read local cache manifest:", error.message)
}

// Workers Cache uses `cross_version_cache: true` (wrangler.jsonc), so deploy
// keeps unchanged entries warm and only changed `Cache-Tag`s are purged below.
const deploy = spawnSync(
  "pnpm",
  ["exec", "wrangler", "deploy", "--config", "dist/server/wrangler.json"],
  { stdio: "inherit" }
)
if (deploy.error) throw deploy.error
if (deploy.status !== 0) process.exit(deploy.status ?? 1)

if (localCacheRaw) {
  const liveReady = await waitForLiveFile(CACHE_MANIFEST_FILE, localCacheRaw)
  if (!liveReady) {
    console.warn(
      "[Cache] New cache manifest not observed yet; attempting purge anyway."
    )
  }
}
await purgeChangedWorkerCache(previousCache, currentCache)

if (!previous) {
  console.log("[IndexNow] No live baseline. Skipping submission.")
  process.exit(0)
}

const changed = [...current]
  .filter(([route, hash]) => !previous.has(route) || previous.get(route) !== hash)
  .map(([route]) => route)
const dropped = [...previous.keys()].filter((route) => !current.has(route))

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
