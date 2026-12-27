import { describe, expect, it } from "vitest"

import SEMESTERS from "@/data/api/semesters.json"

import {
  LATEST_SEMESTER_LABEL,
  LATEST_SEMESTER_LABEL_COMPACT,
  LATEST_SEMESTER_LABEL_SHORT,
  formatAcademicYear,
  formatAcademicYearSlash,
  formatSemesterCompact,
  formatSemesterList,
  formatSemesterLong,
  formatSemesterShort,
  isSpecialTermCode,
  latestSemester,
  latestYear,
  parseSemesterCode,
  termNameLong,
  termNameShort
} from "@/lib/semesters"
import {
  CURRENT_SEM,
  CURRENT_SEMESTER_CODE,
  codeToSem,
  semCode,
  semKey,
  semToCode,
  TERM_PATTERN
} from "@/lib/semester-terms"

describe("semester keys", () => {
  it("writes and swaps both forms", () => {
    expect(semKey("2026", "S")).toBe("2026_S")
    expect(semCode("2026", "S")).toBe("2026;S")
    expect(codeToSem("2026;2")).toBe("2026_2")
    expect(semToCode("2026_2")).toBe("2026;2")
  })

  it("lists every term code for a pattern", () => {
    expect(TERM_PATTERN).toBe("1|2|S|T")
  })

  it("agrees on the current semester everywhere", () => {
    expect(SEMESTERS[0].code).toBe(CURRENT_SEMESTER_CODE)
    expect(semKey(latestYear, latestSemester)).toBe(CURRENT_SEM)
  })
})

describe("isSpecialTermCode", () => {
  it("recognises S and T only", () => {
    expect(isSpecialTermCode("S")).toBe(true)
    expect(isSpecialTermCode("T")).toBe(true)
    expect(isSpecialTermCode("1")).toBe(false)
    expect(isSpecialTermCode("2")).toBe(false)
    expect(isSpecialTermCode("X")).toBe(false)
  })
})

describe("term names", () => {
  it.each([
    ["1", "Semester 1", "S1"],
    ["2", "Semester 2", "S2"],
    ["S", "Special Term", "Special Term"],
    ["T", "Special Term", "Special Term"]
  ])("formats %s", (semester, long, short) => {
    expect(termNameLong(semester)).toBe(long)
    expect(termNameShort(semester)).toBe(short)
  })
})

describe("academic year formatting", () => {
  it("formats short, full and compact styles", () => {
    expect(formatAcademicYear("2026")).toBe("AY2026")
    expect(formatAcademicYear("2026", "short")).toBe("AY2026")
    expect(formatAcademicYear("2026", "full")).toBe("AY2026/2027")
    expect(formatAcademicYear("2026", "compact")).toBe("AY26/27")
    expect(formatAcademicYear("2026", "cohort")).toBe("AY2026-27")
    expect(formatAcademicYearSlash("2026")).toBe("AY2026/27")
  })
})

describe("semester formatting", () => {
  it("names the semesters of one year together", () => {
    const both = [
      { year: "2026", semester: "1" },
      { year: "2026", semester: "2" }
    ]
    expect(formatSemesterList(both)).toBe("AY2026 Semester 1 and Semester 2")
    expect(formatSemesterList(both, termNameShort)).toBe("AY2026 S1 and S2")
    expect(formatSemesterList(both.slice(1))).toBe("AY2026 Semester 2")
  })

  it.each([
    ["1", "AY2026 Semester 1", "AY2026 S1", "AY26/27 S1"],
    ["2", "AY2026 Semester 2", "AY2026 S2", "AY26/27 S2"],
    ["S", "AY2026 Special Term", "AY2026 Special Term", "AY26/27 Special Term"],
    ["T", "AY2026 Special Term", "AY2026 Special Term", "AY26/27 Special Term"]
  ])("formats term %s", (semester, long, short, compact) => {
    expect(formatSemesterLong("2026", semester)).toBe(long)
    expect(formatSemesterShort("2026", semester)).toBe(short)
    expect(formatSemesterCompact("2026", semester)).toBe(compact)
  })
})

describe("latest semester labels", () => {
  it("stay in sync with the latest semester data", () => {
    expect(LATEST_SEMESTER_LABEL).toBe(
      formatSemesterLong(latestYear, latestSemester)
    )
    expect(LATEST_SEMESTER_LABEL_SHORT).toBe(
      formatSemesterShort(latestYear, latestSemester)
    )
    expect(LATEST_SEMESTER_LABEL_COMPACT).toBe(
      formatSemesterCompact(latestYear, latestSemester)
    )
  })
})

describe("parseSemesterCode", () => {
  it.each([
    ["2026;1", { year: "2026", semester: "1" }],
    ["2026_2", { year: "2026", semester: "2" }],
    ["2025;S", { year: "2025", semester: "S" }],
    ["2021_T", { year: "2021", semester: "T" }]
  ])("parses %s", (code, expected) => {
    expect(parseSemesterCode(code)).toEqual(expected)
  })

  it.each(["", "2026", "2026;3", "2026-1", "26;1", "2026;X"])(
    "rejects malformed code %j",
    (code) => {
      expect(parseSemesterCode(code)).toBeNull()
    }
  )
})
