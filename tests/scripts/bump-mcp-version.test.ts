import { describe, expect, it } from "vitest"

import { bumpMcpSources } from "../../scripts/bump-mcp-version.mjs"

const manifestFor = (version: string) =>
  JSON.stringify({ name: "com.ntumods/mcp", version }, null, 2) + "\n"
const analyticsFor = (version: string) =>
  `export const MCP_SERVER_VERSION = "${version}"\n`

describe("bumpMcpSources", () => {
  it("increments only the patch version in both files", () => {
    const bumped = bumpMcpSources({
      manifest: manifestFor("1.1.0"),
      analytics: analyticsFor("1.1.0")
    })
    expect(bumped.current).toBe("1.1.0")
    expect(bumped.next).toBe("1.1.1")
    expect(JSON.parse(bumped.manifest).version).toBe("1.1.1")
    expect(bumped.analytics).toBe(analyticsFor("1.1.1"))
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
