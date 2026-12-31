import { describe, expect, it } from "vitest"

import {
  addedMcpTools,
  bumpMcpSources,
  mcpToolNames,
  nextMcpVersion
} from "../../scripts/bump-mcp-version.mjs"

const manifestFor = (version: string) =>
  JSON.stringify({ name: "com.ntumods/mcp", version }, null, 2) + "\n"
const analyticsFor = (version: string) =>
  `export const MCP_SERVER_VERSION = "${version}"\n`
const toolsFor = (...names: string[]) => `export const MCP_TOOL_NAMES = [
${names.map((name) => `  "${name}"`).join(",\n")}
] as const
`

describe("bumpMcpSources", () => {
  it("increments only the patch version by default", () => {
    const bumped = bumpMcpSources({
      manifest: manifestFor("1.1.0"),
      analytics: analyticsFor("1.1.0")
    })
    expect(bumped.current).toBe("1.1.0")
    expect(bumped.next).toBe("1.1.1")
    expect(JSON.parse(bumped.manifest).version).toBe("1.1.1")
    expect(bumped.analytics).toBe(analyticsFor("1.1.1"))
  })

  it("increments the minor version and resets the patch when asked", () => {
    const bumped = bumpMcpSources({
      manifest: manifestFor("1.1.3"),
      analytics: analyticsFor("1.1.3"),
      bump: "minor"
    })
    expect(bumped.next).toBe("1.2.0")
    expect(JSON.parse(bumped.manifest).version).toBe("1.2.0")
    expect(bumped.analytics).toBe(analyticsFor("1.2.0"))
  })

  it("rejects a version that is not MAJOR.MINOR.PATCH", () => {
    expect(() =>
      bumpMcpSources({
        manifest: manifestFor("1.1"),
        analytics: analyticsFor("1.1")
      })
    ).toThrow("not MAJOR.MINOR.PATCH")
  })

  it("fails when the two files disagree", () => {
    expect(() =>
      bumpMcpSources({
        manifest: manifestFor("1.1.0"),
        analytics: analyticsFor("1.2.0")
      })
    ).toThrow("analytics.ts has no")
  })
})

describe("MCP version bump kind", () => {
  it("uses a minor bump only when new tools were added", () => {
    expect(nextMcpVersion("1.1.0", "minor")).toBe("1.2.0")
    expect(nextMcpVersion("1.1.0")).toBe("1.1.1")
  })

  it("reads tool names and finds added tools", () => {
    const before = toolsFor("search_modules", "get_module")
    const after = toolsFor("get_module", "search_modules", "get_exam")
    expect(mcpToolNames(after)).toEqual([
      "get_module",
      "search_modules",
      "get_exam"
    ])
    expect(addedMcpTools(before, after)).toEqual(["get_exam"])
    expect(addedMcpTools(after, before)).toEqual([])
    expect(
      addedMcpTools(before, toolsFor("search_modules", "get_module"))
    ).toEqual([])
  })

  it("fails when the tool list cannot be read", () => {
    expect(() => mcpToolNames("export const OTHER = []")).toThrow(
      "MCP_TOOL_NAMES"
    )
  })
})
