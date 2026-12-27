import { describe, expect, it } from "vitest"

import {
  MODULE_CODE_RE,
  RELATED_LIMIT,
  getModuleLevel,
  getModulePrefix,
  groupByPrefix,
  relatedModules
} from "@/lib/module-code"

// One of each shape NTU has published.
const CODES = [
  ["SC1003", "SC", "1"],
  ["AB0601", "AB", "0"],
  ["AAA08A", "AAA", "0"],
  ["AAE18F", "AAE", "1"],
  ["ADP26D", "ADP", "2"],
  ["E1102L", "E", "1"],
  ["CS9A17", "CS", "9"],
  ["SC1003L", "SC", "1"]
] as const

describe("module codes", () => {
  it.each(CODES)("%s has prefix %s and level %s", (code, prefix, level) => {
    expect(MODULE_CODE_RE.test(code)).toBe(true)
    expect(getModulePrefix(code)).toBe(prefix)
    expect(getModuleLevel(code)).toBe(level)
  })

  it.each(["", "OR", "SC", "(SC1003", "SC1003 &", "Year 2", "sc1003", "1003"])(
    "does not take %j as a code",
    (text) => {
      expect(MODULE_CODE_RE.test(text)).toBe(false)
    }
  )
})

describe("related modules", () => {
  const all = [
    "SC1003",
    "SC1001",
    "E1102L",
    "SCI100",
    ...Array.from({ length: 12 }, (_, i) => `SC20${10 + i}`)
  ].map((code) => ({ code }))

  it("groups by the whole prefix, in code order", () => {
    const groups = groupByPrefix(all)
    expect([...groups.keys()].sort()).toEqual(["E", "SC", "SCI"])
    expect(groups.get("SC")!.map((m) => m.code)).toEqual(
      all
        .map((m) => m.code)
        .filter((code) => /^SC\d/.test(code))
        .sort()
    )
  })

  it("links the first few with the same prefix, never the module itself", () => {
    const related = relatedModules(groupByPrefix(all).get("SC")!, "SC1001")
    expect(related).toHaveLength(RELATED_LIMIT)
    expect(related[0].code).toBe("SC1003")
  })
})
