import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"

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

describe("the course data", () => {
  // Prerequisite links, transcripts and social cards find codes by this shape,
  // so a new one from NTU has to be added to MODULE_CODE_PATTERN.
  it.each(["metadata", "indexes", "exams"])(
    "has only codes of a known shape in %s",
    (folder) => {
      const dir = path.join(process.cwd(), "src/data/api", folder)
      const codes = readdirSync(dir).flatMap((file) =>
        Object.keys(JSON.parse(readFileSync(path.join(dir, file), "utf8")))
      )
      expect(codes.length).toBeGreaterThan(500)
      expect(codes.filter((code) => !MODULE_CODE_RE.test(code))).toEqual([])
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
    const related = relatedModules(groupByPrefix(all), "SC1001")
    expect(related).toHaveLength(RELATED_LIMIT)
    expect(related[0].code).toBe("SC1003")
  })

  it("goes by the first two letters when nothing else has the prefix", () => {
    const codes = ["AAE18A", "AB1201", "AAB20D", "AAA18D", "AAA08B"]
    const groups = groupByPrefix(codes.map((code) => ({ code })))
    const related = (code: string) =>
      relatedModules(groups, code).map((module) => module.code)
    expect(related("AAB20D")).toEqual(["AAA08B", "AAA18D", "AAE18A"])
    expect(related("AAA08B")).toEqual(["AAA18D"])
    expect(related("AB1201")).toEqual([])
  })
})
