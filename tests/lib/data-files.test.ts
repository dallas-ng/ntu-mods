import { afterEach, describe, expect, it, vi } from "vitest"

vi.hoisted(() => {
  // Test files share modules, so an earlier one may have loaded the real thing.
  vi.resetModules()
})

import { modulesFile } from "@/lib/data-files"

afterEach(() => vi.unstubAllGlobals())

describe("modulesFile", () => {
  it("reads AU as a number from a copy saved while it was text", async () => {
    const modules = [
      { code: "AA1001", au: "3.0" },
      { code: "AA1002", au: 0 }
    ]
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ modules }))
    )
    const loaded = await modulesFile.load()
    expect(loaded.map((module) => module.au)).toEqual([3, 0])
  })
})
