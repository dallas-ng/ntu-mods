// Checks for a production deploy. `build:production` runs them before the long
// build, and scripts/deploy.mjs again just before deploying.
import { execFileSync } from "node:child_process"
import fs from "node:fs"

// Build variables set on the ntu-mods Workers Builds project (production).
const REQUIRED = ["CLOUDFLARE_ACCOUNT_ID", "PUBLIC_POSTHOG_TOKEN"]
const OPTIONAL = {
  SKIP_DEPENDENCY_INSTALL: "dependencies are installed twice",
  POSTHOG_CLI_API_KEY: "source maps are not uploaded",
  POSTHOG_CLI_PROJECT_ID: "source maps are not uploaded",
  CLOUDFLARE_ZONE_ID: "the cache is not purged when data changes",
  CLOUDFLARE_PURGE_TOKEN: "the cache is not purged when data changes"
}

export function missingVariables(env) {
  return {
    required: REQUIRED.filter((name) => !env[name]),
    optional: Object.entries(OPTIONAL).filter(([name]) => !env[name])
  }
}

export function pendingMigrations(files, applied) {
  const done = new Set(applied)
  return files.filter((name) => name.endsWith(".sql") && !done.has(name)).sort()
}

/**
 * Rows from the live database. Wrangler prints a banner before the JSON and can
 * print warnings after it.
 */
function queryLive(sql) {
  const out = execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "ntu-mods", "--remote", "--yes", "--json", "--command", sql],
    { encoding: "utf-8" }
  )
  const start = out.indexOf("[")
  for (let end = out.lastIndexOf("]"); end > start; end = out.lastIndexOf("]", end - 1)) {
    try {
      return JSON.parse(out.slice(start, end + 1)).flatMap((r) => r.results ?? [])
    } catch {
      // The payload ends earlier.
    }
  }
  throw new Error("Wrangler printed no JSON")
}

/** Throws when the deploy should stop; only warns when it can still go ahead. */
export function runDeployChecks({
  env = process.env,
  files = fs.readdirSync("db/migrations"),
  query = queryLive
} = {}) {
  // A deploy from a laptop has none of these, so check them in Workers Builds only.
  if (env.WORKERS_CI === "1") {
    const { required, optional } = missingVariables(env)
    for (const [name, effect] of optional) {
      console.warn(`[Deploy] Build variable ${name} is not set: ${effect}.`)
    }
    if (required.length > 0) {
      throw new Error(`Missing Workers Builds variables: ${required.join(", ")}`)
    }
  }

  // Reads the table rather than `wrangler d1 migrations list`, which creates it.
  let applied
  try {
    applied = query("SELECT name FROM d1_migrations")
  } catch (error) {
    console.warn(
      "[Deploy] Could not check D1 migrations (the API token needs D1 read access):",
      error.message
    )
    return
  }
  const pending = pendingMigrations(
    files,
    applied.map((row) => row.name)
  )
  if (pending.length > 0) {
    throw new Error(
      `Production D1 is missing ${pending.join(", ")}. This writes to production, so ask first, then run: ` +
        "npx wrangler d1 migrations apply DB --remote"
    )
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    runDeployChecks()
  } catch (error) {
    console.error("[Deploy]", error.message)
    process.exit(1)
  }
}
