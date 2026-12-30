import { spawnSync } from "node:child_process"

const SITE = "https://ntumods.com"
const SETTLE_MS = 15_000
const MAX_ATTEMPTS = 4

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const token = process.env.CACHE_PURGE_TOKEN
if (!token) {
  console.error(
    "[Archive Cache] CACHE_PURGE_TOKEN is missing; aborting deploy so `archive` cache cannot go stale on ntumods.com"
  )
  process.exit(1)
}

const deploy = spawnSync(
  "pnpm",
  ["exec", "wrangler", "deploy", "--config", "archive/wrangler.jsonc"],
  { stdio: "inherit" }
)
if (deploy.error) throw deploy.error
if (deploy.status !== 0) process.exit(deploy.status ?? 1)

await sleep(SETTLE_MS)

let lastError
for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
  try {
    const response = await fetch(`${SITE}/api/cache-purge`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ tags: ["archive"] }),
      signal: AbortSignal.timeout(10_000)
    })
    const body = await response.json().catch(() => null)
    if (response.ok && body?.ok === true) {
      console.log("[Archive Cache] purged `archive` tag on ntumods.com")
      process.exit(0)
    }
    lastError = new Error(
      `Purge HTTP ${response.status}: ${JSON.stringify(body)}`
    )
    const retryable =
      response.status === 429 ||
      response.status === 404 ||
      response.status >= 500
    if (!retryable) break
  } catch (error) {
    lastError = error
  }
  if (attempt < MAX_ATTEMPTS) await sleep(2_000 * 2 ** (attempt - 1))
}

console.error("[Archive Cache] Purge failed:", lastError?.message ?? lastError)
process.exit(1)
