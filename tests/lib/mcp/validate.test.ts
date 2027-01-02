import { describe, expect, it } from "vitest"

import {
  flagOf,
  limitOf,
  moduleCode,
  moduleCodes,
  queryOf,
  searchFilters,
  semesterOf,
  topicOf
} from "@/lib/mcp/validate"
import { MODULE_TOPICS } from "@/lib/module-topics"
import { currentSemester, currentYear } from "@/lib/semesters"
import { ToolError } from "@/lib/webmcp/core"

describe("moduleCode", () => {
  it("uppercases and trims", () => {
    expect(moduleCode({ code: " sc1003 " })).toBe("SC1003")
  })

  it.each(["SC-1003", "", "A", "ABCDEFGHIJKLM", "../x", undefined])(
    "rejects %j",
    (code) => {
      expect(() => moduleCode({ code })).toThrow(ToolError)
    }
  )

  it("truncates long invalid input in the error message", () => {
    const long = "x".repeat(5000)
    let message = ""
    try {
      moduleCode({ code: long })
    } catch (error) {
      message = (error as ToolError).message
    }
    expect(message).toContain(`${"x".repeat(64)}…`)
    expect(message).not.toContain("x".repeat(65))
    expect(message.length).toBeLessThan(120)
  })
})

describe("moduleCodes", () => {
  it("accepts a single code", () => {
    expect(moduleCodes({ code: " sc1003 " })).toEqual({
      mode: "single",
      code: "SC1003"
    })
  })

  it("rejects both or neither with distinct messages", () => {
    for (const [args, message] of [
      [{}, "Pass code (one module) or codes (a list)."],
      [
        { code: "SC1003", codes: ["SC1003"] },
        "Pass either code or codes, not both."
      ]
    ] as const) {
      expect(() => moduleCodes(args)).toThrow(ToolError)
      try {
        moduleCodes(args)
      } catch (error) {
        expect((error as ToolError).code).toBe("invalid_input")
        expect((error as Error).message).toBe(message)
      }
    }
  })

  it("requires an array of 1 to max codes", () => {
    for (const codes of [[], "SC1003", Array(21).fill("SC1003")]) {
      expect(() => moduleCodes({ codes })).toThrow(ToolError)
    }
    expect(() => moduleCodes({ codes: ["SC1003", "SC1004"] }, 1)).toThrow(
      ToolError
    )
  })

  it("dedupes valid codes case-insensitively in order and keeps bad entries", () => {
    const result = moduleCodes({
      codes: [" sc1003 ", "SC1003", "!!", 123, "mh1810"]
    })
    expect(result).toEqual({
      mode: "batch",
      entries: [
        { raw: " sc1003 ", code: "SC1003" },
        {
          raw: "!!",
          error: '"!!" is not a valid module code.'
        },
        {
          raw: "123",
          error: '"123" is not a valid module code.'
        },
        { raw: "mh1810", code: "MH1810" }
      ]
    })
  })
})

describe("semesterOf", () => {
  it("defaults to the current semester", () => {
    expect(semesterOf({})).toEqual({
      year: currentYear,
      semester: currentSemester
    })
  })

  it("accepts a listed older semester", () => {
    expect(semesterOf({ year: "2025", semester: "1" })).toMatchObject({
      year: "2025",
      semester: "1"
    })
  })

  it("trims whitespace and uppercases the semester", () => {
    expect(semesterOf({ year: " 2025 ", semester: " s " })).toMatchObject({
      year: "2025",
      semester: "S"
    })
  })

  it.each([
    { year: "2026", semester: "9" },
    { year: "20261", semester: "1" },
    { year: "../x", semester: "1" },
    { year: "1999", semester: "1" },
    { year: "2025" },
    { semester: "1" }
  ])("rejects %j", (args) => {
    expect(() => semesterOf(args)).toThrow(ToolError)
  })

  it("truncates long invalid input in the error message", () => {
    const long = "2".repeat(5000)
    let message = ""
    try {
      semesterOf({ year: long, semester: "1" })
    } catch (error) {
      message = (error as ToolError).message
    }
    expect(message).toContain(`${"2".repeat(64)}…`)
    expect(message).not.toContain("2".repeat(65))
    expect(message.length).toBeLessThan(140)
  })
})

describe("queryOf", () => {
  it("trims and allows 100 characters", () => {
    expect(queryOf("  data ")).toBe("data")
    expect(queryOf("x".repeat(100))).toHaveLength(100)
  })

  it("rejects 101 characters", () => {
    expect(() => queryOf("x".repeat(101))).toThrow(ToolError)
  })
})

describe("limitOf", () => {
  it("clamps to the maximum and falls back for bad values", () => {
    expect(limitOf(1000, 25, 100)).toBe(100)
    expect(limitOf(10, 25, 100)).toBe(10)
    expect(limitOf(2.9, 25, 100)).toBe(2)
    for (const bad of [0, -5, "abc", NaN, undefined, null]) {
      expect(limitOf(bad, 25, 100)).toBe(25)
    }
  })
})

describe("flagOf", () => {
  it("passes booleans through and leaves missing flags undefined", () => {
    expect(flagOf(true, "noExam")).toBe(true)
    expect(flagOf(false, "noExam")).toBe(false)
    expect(flagOf(undefined, "noExam")).toBeUndefined()
  })

  it.each(["true", 1, null, {}])("rejects %j", (value) => {
    expect(() => flagOf(value, "noExam")).toThrow(ToolError)
  })
})

describe("topicOf", () => {
  it("accepts every known topic slug and leaves a missing one undefined", () => {
    for (const topic of MODULE_TOPICS) {
      expect(topicOf(topic.slug)).toBe(topic.slug)
    }
    expect(topicOf(undefined)).toBeUndefined()
  })

  it("trims and lowercases topic slugs", () => {
    expect(topicOf(" FILM ")).toBe("film")
  })

  it.each(["nope", "", "../film", 1])("rejects %j", (value) => {
    expect(() => topicOf(value)).toThrow(ToolError)
  })
})

describe("searchFilters", () => {
  it("defaults every filter to all", () => {
    expect(searchFilters({})).toEqual({
      category: "all",
      level: "all",
      school: "all",
      au: undefined,
      noExam: undefined,
      noPrerequisites: undefined,
      passFail: undefined,
      topic: undefined,
      allowedDays: undefined,
      timeStart: undefined,
      timeEnd: undefined
    })
  })

  it("carries the intent filters through", () => {
    expect(
      searchFilters({
        noExam: true,
        noPrerequisites: false,
        passFail: true,
        topic: "film"
      })
    ).toMatchObject({
      noExam: true,
      noPrerequisites: false,
      passFail: true,
      topic: "film"
    })
  })

  it("uppercases the school and treats ALL as no filter", () => {
    expect(searchFilters({ school: "csc" }).school).toBe("CSC")
    expect(searchFilters({ school: "all" }).school).toBe("all")
  })

  it("normalizes whitespace and case in filters", () => {
    expect(
      searchFilters({
        category: " core ",
        level: " 2 ",
        school: " csc ",
        topic: " Film "
      })
    ).toMatchObject({
      category: "CORE",
      level: "2",
      school: "CSC",
      topic: "film"
    })
    expect(
      searchFilters({ category: " ALL ", level: " All ", school: " ALL " })
    ).toMatchObject({ category: "all", level: "all", school: "all" })
    expect(searchFilters({ category: " bde " }).category).toBe("GLOAD")
  })

  it("parses and dedupes allowedDays and converts HHMM times to numbers", () => {
    expect(
      searchFilters({
        allowedDays: [3, 1, 3],
        timeStart: " 0930 ",
        timeEnd: "1730"
      })
    ).toMatchObject({
      allowedDays: [3, 1],
      timeStart: 930,
      timeEnd: 1730
    })
  })

  it("accepts midnight and the last minute of the day", () => {
    expect(searchFilters({ timeStart: "0000", timeEnd: "2359" })).toMatchObject(
      { timeStart: 0, timeEnd: 2359 }
    )
  })

  it.each([
    { allowedDays: [] },
    { allowedDays: [0] },
    { allowedDays: [8] },
    { allowedDays: [1.5] },
    { allowedDays: [1, 2, 3, 4, 5, 6, 7, 1] },
    { allowedDays: "1" },
    { timeStart: "930" },
    { timeStart: "2400" },
    { timeStart: "0960" },
    { timeStart: 930 },
    { timeEnd: "17:30" },
    { timeEnd: "12345" }
  ])("rejects %j for schedule filters", (args) => {
    expect(() => searchFilters(args)).toThrow(ToolError)
  })

  it("rejects a timeEnd that is not later than timeStart", () => {
    for (const args of [
      { timeStart: "1000", timeEnd: "1000" },
      { timeStart: "1200", timeEnd: "1100" }
    ]) {
      expect(() => searchFilters(args)).toThrow(
        "timeEnd must be later than timeStart."
      )
      try {
        searchFilters(args)
      } catch (error) {
        expect((error as ToolError).code).toBe("invalid_input")
      }
    }
  })

  it.each([
    { category: "CORE,GLOAD" },
    { category: "nope" },
    { level: "10" },
    { level: "1,2" },
    { school: "C S" },
    { school: "a,b" },
    { au: "three" },
    { noExam: "yes" },
    { noPrerequisites: 1 },
    { passFail: "true" },
    { topic: "everything" }
  ])("rejects %j", (args) => {
    expect(() => searchFilters(args)).toThrow(ToolError)
  })
})
