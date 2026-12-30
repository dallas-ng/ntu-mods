import { describe, expect, it } from "vitest"

import {
  deriveCategories,
  deriveFaculty,
  isProgrammeYear
} from "@/lib/course-rules"

describe("deriveFaculty", () => {
  it("takes the last known school", () => {
    expect(deriveFaculty(["CSC;;1;F", "EEE;;2;F"])).toBe("EEE")
    expect(deriveFaculty(["CSC;;1;F", "XYZ;;2;F"])).toBe("CSC")
  })

  it("is empty when no school is known", () => {
    expect(deriveFaculty(["XYZ;;1;F"])).toBe("")
    expect(deriveFaculty(["constructor;;1;F"])).toBe("")
    expect(deriveFaculty([])).toBe("")
  })
})

describe("deriveCategories", () => {
  it("tags every course that has a programme key as CORE", () => {
    expect(deriveCategories(["CSC;;1;F"])).toEqual(["CORE"])
    expect(deriveCategories([])).toEqual([])
  })

  it("reads the elective lists, each once and in the order found", () => {
    expect(
      deriveCategories(["GLOAD;;X;F", "MLOAD;;X;F", "GLOAD;;X;P", "GERP;;X;F"])
    ).toEqual(["CORE", "GLOAD", "MLOAD", "GERP"])
  })

  it("files the University Scholars list under CNY", () => {
    expect(deriveCategories(["USP;;X;F"])).toEqual(["CORE", "CNY"])
  })
})

it("tells a study year from a list of electives", () => {
  expect(isProgrammeYear("CSC;;1;F")).toBe(true)
  expect(isProgrammeYear("GLOAD;;X;F")).toBe(false)
})
