// Checks for a production deploy. `build:production` runs them before the long
// build, and scripts/deploy.mjs again just before deploying.
import { execFileSync } from "node:child_process"
import fs from "node:fs"

// Build variables set on the ntu-mods Workers Builds project (production).
const REQUIRED = [
  "CLOUDFLARE_ACCOUNT_ID",
  "PUBLIC_POSTHOG_TOKEN",
  "CACHE_PURGE_TOKEN"
]
const OPTIONAL = {
  SKIP_DEPENDENCY_INSTALL: "dependencies are installed twice",
  POSTHOG_CLI_API_KEY: "source maps are not uploaded",
  POSTHOG_CLI_PROJECT_ID: "source maps are not uploaded"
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
function queryLive(database, sql) {
  const out = execFileSync(
    "npx",
    ["wrangler", "d1", "execute", database, "--remote", "--yes", "--json", "--command", sql],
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
export function runDeployChecks(options = {}) {
  const { env = process.env, query = queryLive } = options
  const files = options.files ?? fs.readdirSync("db/migrations")
  // A caller supplying only `files` (the old single-database signature) uses
  // that list for both checks; production reads each database's directory.
  const swapsFiles =
    options.swapsFiles ??
    options.files ??
    fs.readdirSync("db/swaps-migrations")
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

  const targets = [
    { database: "ntu-mods", binding: "DB", files },
    { database: "ntu-mods-swaps", binding: "SWAPS_DB", files: swapsFiles }
  ]
  for (const target of targets) {
    // Reads the table rather than `wrangler d1 migrations list`, which creates it.
    let applied
    try {
      applied = query(target.database, "SELECT name FROM d1_migrations")
    } catch (error) {
      // The same credential reads both databases, so one warning is enough.
      console.warn(
        `[Deploy] Could not check ${target.binding} D1 migrations (the API token needs D1 read access):`,
        error.message
      )
      return
    }
    const pending = pendingMigrations(
      target.files,
      applied.map((row) => row.name)
    )
    if (pending.length > 0) {
      throw new Error(
        `Production ${target.database} D1 is missing ${pending.join(", ")}. This writes to production, so ask first, then run: ` +
          `npx wrangler d1 migrations apply ${target.binding} --remote`
      )
    }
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
