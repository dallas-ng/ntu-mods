// @vitest-environment jsdom
import React from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { AllModule } from "@/types/mods"

const mod = (overrides: Partial<AllModule> = {}): AllModule => ({
  code: "CE2001",
  title: "Civil Engineering",
  au: 3,
  faculty: "CEE",
  categories: ["CORE"],
  latestYear: "2026",
  latestSemester: "2",
  isCurrentSemester: true,
  ...overrides
})

const MODULES = [
  mod({ code: "AB1000", title: "Finance" }),
  mod({ code: "CE2001", title: "Civil Engineering" }),
  mod({ code: "DP2001", title: "Sculpture" }),
  mod({ code: "SC1001", title: "Scripting" }),
  mod({ code: "MH1801", title: "Calculus" }),
  mod({ code: "MH9999", title: "Old Module", isCurrentSemester: false })
]

vi.mock("@/hooks/use-all-modules", () => ({
  useAllModules: () => ({ modules: MODULES, isLoading: false })
}))

import { useModuleSearchApi } from "@/hooks/use-module-search-api"

let cleanup: (() => Promise<void>) | null = null

describe("useModuleSearchApi", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  })

  afterEach(async () => {
    await cleanup?.()
    cleanup = null
  })

  const mount = async (query: string) => {
    const seen: Array<ReturnType<typeof useModuleSearchApi>> = []
    const Probe = () => {
      seen.push(useModuleSearchApi(query, 0))
      return null
    }
    const root = createRoot(document.createElement("div"))
    await React.act(async () => {
      root.render(React.createElement(Probe))
    })
    cleanup = () => React.act(async () => root.unmount())
    return seen.at(-1)!
  }

  it("ranks short code prefixes before title matches", async () => {
    const result = await mount("sc")
    expect(result.results.map((m) => m.code)).toEqual(["SC1001", "DP2001"])
  })

  it("does not match title substrings for short queries", async () => {
    const result = await mount("ce")
    expect(result.results.map((m) => m.code)).toEqual(["CE2001"])
  })

  it("searches only current-semester modules", async () => {
    const result = await mount("mh")
    expect(result.results.map((m) => m.code)).toEqual(["MH1801"])
  })
})
