import { describe, expect, it } from "vitest"

import { getIndexType, indexTypeName } from "@/lib/get-index-type"

describe("getIndexType", () => {
  it.each([
    ["LEC/1", "LEC"],
    ["LAB", "LAB"],
    ["SEM", "SEM"],
    ["TUT", "TUT"],
    ["DES", "DES"],
    ["PRJ", "PRJ"]
  ])("classifies %s as %s", (input, expected) => {
    expect(getIndexType(input)).toBe(expected)
  })

  it("reads the lectures of older semesters", () => {
    expect(getIndexType("LEC/STUDIO")).toBe("LEC")
  })

  it("defaults to LEC for an unrecognized type", () => {
    expect(getIndexType("GYM")).toBe("LEC")
  })
})

describe("indexTypeName", () => {
  it.each([
    ["LEC/STUDIO", "Lecture"],
    ["LAB", "Lab"],
    ["GYM", "GYM"],
    ["", ""]
  ])("names %j %j", (input, expected) => {
    expect(indexTypeName(input)).toBe(expected)
  })
})
