// Bumps the patch version of the MCP server in the two files that carry it:
// server.json (published to the MCP registry) and MCP_SERVER_VERSION in
// src/lib/server/mcp/analytics.ts (reported by the server and its server card).

import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const MANIFEST = path.join(ROOT, "server.json")
const ANALYTICS = path.join(ROOT, "src/lib/server/mcp/analytics.ts")

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/

export function bumpMcpSources({ manifest, analytics }) {
  const current = JSON.parse(manifest).version
  const match = VERSION_RE.exec(current)
  if (!match) {
    throw new Error(`MCP version is not MAJOR.MINOR.PATCH: ${current}`)
  }
  const next = `${match[1]}.${match[2]}.${Number(match[3]) + 1}`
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
    analytics: analytics.replace(analyticsField, `MCP_SERVER_VERSION = "${next}"`)
  }
}

function main() {
  const bumped = bumpMcpSources({
    manifest: readFileSync(MANIFEST, "utf8"),
    analytics: readFileSync(ANALYTICS, "utf8")
  })
  writeFileSync(MANIFEST, bumped.manifest)
  writeFileSync(ANALYTICS, bumped.analytics)
  console.log(`[mcp-version] ${bumped.current} -> ${bumped.next}`)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main()
}
