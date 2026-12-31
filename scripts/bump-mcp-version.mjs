// Bumps the version of the MCP server in the two files that carry it:
// server.json (published to the MCP registry) and MCP_SERVER_VERSION in
// src/lib/server/mcp/analytics.ts (reported by the server and its server card).
// A patch bump is the default; --minor bumps the minor part, and --from <rev>
// chooses minor automatically when MCP_TOOL_NAMES gained a tool since <rev>.

import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const MANIFEST = path.join(ROOT, "server.json")
const ANALYTICS = path.join(ROOT, "src/lib/server/mcp/analytics.ts")
const TOOLS = path.join(ROOT, "src/lib/mcp/tools.ts")

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/
const TOOL_NAMES_RE = /export const MCP_TOOL_NAMES = \[([\s\S]*?)\] as const/

export function nextMcpVersion(current, bump = "patch") {
  const match = VERSION_RE.exec(current)
  if (!match) {
    throw new Error(`MCP version is not MAJOR.MINOR.PATCH: ${current}`)
  }
  const [major, minor, patch] = match.slice(1).map(Number)
  if (bump === "minor") return `${major}.${minor + 1}.0`
  if (bump === "patch") return `${major}.${minor}.${patch + 1}`
  throw new Error(`Unknown MCP version bump: ${bump}`)
}

export function bumpMcpSources({ manifest, analytics, bump = "patch" }) {
  const current = JSON.parse(manifest).version
  const next = nextMcpVersion(current, bump)
  const manifestField = `"version": "${current}"`
  const analyticsField = `MCP_SERVER_VERSION = "${current}"`
  if (!manifest.includes(manifestField)) {
    throw new Error(`server.json has no ${manifestField}`)
  }
  if (!analytics.includes(analyticsField)) {
    throw new Error(`analytics.ts has no ${analyticsField}`)
  }
  return {
    current,
    next,
    manifest: manifest.replace(manifestField, `"version": "${next}"`),
    analytics: analytics.replace(
      analyticsField,
      `MCP_SERVER_VERSION = "${next}"`
    )
  }
}

export function mcpToolNames(source) {
  const block = TOOL_NAMES_RE.exec(source)
  if (!block) throw new Error("tools.ts has no MCP_TOOL_NAMES")
  return [...block[1].matchAll(/"([^"]+)"/g)].map((match) => match[1])
}

export function addedMcpTools(before, after) {
  const existing = new Set(mcpToolNames(before))
  return mcpToolNames(after).filter((name) => !existing.has(name))
}

function parseArgs(args) {
  let bump = "patch"
  let from
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === "--minor") bump = "minor"
    else if (arg === "--from") {
      from = args[index + 1]
      index += 1
      if (!from) throw new Error("--from needs a git revision")
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  return { bump, from }
}

function main(args) {
  let { bump, from } = parseArgs(args)
  if (from) {
    const beforeTools = execFileSync(
      "git",
      ["show", `${from}:src/lib/mcp/tools.ts`],
      { cwd: ROOT, encoding: "utf8" }
    )
    const added = addedMcpTools(beforeTools, readFileSync(TOOLS, "utf8"))
    if (added.length > 0) {
      bump = "minor"
      console.log(`[mcp-version] new MCP tools: ${added.join(", ")}`)
    }
  }
  const bumped = bumpMcpSources({
    manifest: readFileSync(MANIFEST, "utf8"),
    analytics: readFileSync(ANALYTICS, "utf8"),
    bump
  })
  writeFileSync(MANIFEST, bumped.manifest)
  writeFileSync(ANALYTICS, bumped.analytics)
  console.log(`[mcp-version] ${bumped.current} -> ${bumped.next} (${bump})`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2))
}
