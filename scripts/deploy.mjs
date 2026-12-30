import { spawnSync } from "node:child_process"
import fs from "node:fs/promises"

import {
  batchPurgeOps,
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
const LIVE_PROPAGATION_ATTEMPTS = 6
const LIVE_PROPAGATION_DELAY_MS = 2_000
/**
 * Extra settle time after the runner's PoP serves the new manifest so global
 * PoPs finish switching to the new Worker version before Instant Purge runs.
 */
const GLOBAL_PROPAGATION_SETTLE_MS = 15_000
const PURGE_MAX_ATTEMPTS = 4

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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
      await sleep(LIVE_PROPAGATION_DELAY_MS)
    }
  }
  return false
}

async function sendPurgeBatch(token, batch) {
  let lastError
  for (let attempt = 1; attempt <= PURGE_MAX_ATTEMPTS; attempt++) {
    try {
      const response = await fetch(`${SITE}/api/cache-purge`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(10_000)
      })
      const body = await response.json().catch(() => null)
      if (response.ok && body?.ok === true) return
      lastError = new Error(
        `Purge HTTP ${response.status}: ${JSON.stringify(body)}`
      )
      const retryable =
        response.status === 429 ||
        response.status === 404 ||
        response.status >= 500
      if (!retryable) throw lastError
    } catch (error) {
      lastError = error
    }
    if (attempt < PURGE_MAX_ATTEMPTS) {
      await sleep(2_000 * 2 ** (attempt - 1))
    }
  }
  throw lastError
}

async function purgeChangedWorkerCache(previousCache, currentCache, localCacheRaw) {
  const diff = diffCacheManifest(previousCache, currentCache)
  const totalOps = diff.tags.length + diff.pathPrefixes.length
  if (totalOps === 0) {
    console.log(
      "[Cache] no cached Worker routes or static files changed; keeping 100% of Workers Cache warm"
    )
    return
  }

  const token = process.env.CACHE_PURGE_TOKEN
  if (!token) {
    throw new Error(
      `${totalOps} cache op(s) need purging, but CACHE_PURGE_TOKEN is missing`
    )
  }

  const batches = batchPurgeOps(diff.tags, diff.pathPrefixes)
  const purgeAll = async () => {
    for (const batch of batches) {
      await sendPurgeBatch(token, batch)
    }
  }

  const liveReady = await waitForLiveFile(CACHE_MANIFEST_FILE, localCacheRaw)
  if (liveReady) {
    // Purge immediately once the new manifest is live to minimise the window
    // where cross_version_cache serves old HTML pointing to deleted /_astro/*
    // chunks, then re-purge after the global settle delay to clear any
    // straggler PoP that re-cached the previous version during rollout.
    await purgeAll()
  } else {
    console.warn(
      "[Cache] New cache manifest not observed yet; waiting settle period before purging."
    )
  }
  await sleep(GLOBAL_PROPAGATION_SETTLE_MS)
  await purgeAll()

  const sample = [...diff.tags, ...diff.pathPrefixes].slice(0, 8).join(", ")
  const suffix = totalOps > 8 ? ", ..." : ""
  console.log(
    `[Cache] selectively purged ${diff.tags.length} tag(s) and ${diff.pathPrefixes.length} path prefix(es) in ${batches.length} request(s) (${sample}${suffix})`
  )
}

try {
  runDeployChecks()
} catch (error) {
  console.error("[Deploy]", error.message)
  process.exit(1)
}

const local = await fs.readFile(`dist/client/${MANIFEST}`, "utf8")
const current = parseManifest(local)

// Read live baselines independently so an IndexNow failure never forces a
// baseline-less cache purge (and vice versa).
let previous
try {
  const live = await readLiveManifest()
  if (live !== null) previous = parseManifest(live)
} catch (error) {
  console.warn("[IndexNow] Could not read live baseline:", error.message)
}

let previousCache = null
try {
  const liveCache = await readLiveFile(CACHE_MANIFEST_FILE)
  if (liveCache !== null) previousCache = parseCacheManifest(liveCache)
} catch (error) {
  console.warn("[Cache] Could not read live cache manifest:", error.message)
}

// Written here rather than in `pnpm build`, so it ships with every production
// deploy (and only those) whatever the build pipeline looks like. Fatal on
// error so we never deploy without a fresh cache-manifest.json.
const writeVersion = spawnSync("node", ["scripts/write-data-version.mjs"], {
  stdio: "inherit"
})
if (writeVersion.error) throw writeVersion.error
if (writeVersion.status !== 0) {
  console.error("[Deploy] write-data-version.mjs failed; aborting deploy.")
  process.exit(writeVersion.status ?? 1)
}

const localCacheRaw = await fs.readFile(
  `dist/client/${CACHE_MANIFEST_FILE}`,
  "utf8"
)
const currentCache = parseCacheManifest(localCacheRaw)

// Workers Cache uses `cross_version_cache: true` (wrangler.jsonc), so deploy
// keeps unchanged entries warm and only changed tags/prefixes are purged below.
const deploy = spawnSync(
  "pnpm",
  ["exec", "wrangler", "deploy", "--config", "dist/server/wrangler.json"],
  { stdio: "inherit" }
)
if (deploy.error) throw deploy.error
if (deploy.status !== 0) process.exit(deploy.status ?? 1)

try {
  await purgeChangedWorkerCache(previousCache, currentCache, localCacheRaw)
} catch (error) {
  console.error("[Cache] Workers Cache purge failed:", error.message)
  process.exit(1)
}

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
