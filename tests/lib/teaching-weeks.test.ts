import { describe, expect, it } from "vitest"

import {
  ALL_TEACHING_WEEKS,
  formatRemarks,
  parseTeachingWeeks,
  weeksOverlap
} from "@/lib/teaching-weeks"

describe("parseTeachingWeeks", () => {
  it("treats empty remarks as all 13 teaching weeks", () => {
    expect(parseTeachingWeeks("")).toEqual(ALL_TEACHING_WEEKS)
  })

  it("returns an empty list when not conducted during teaching weeks", () => {
    expect(parseTeachingWeeks("Not conducted during Teaching Weeks")).toEqual(
      []
    )
    expect(
      parseTeachingWeeks("Not conducted during Teaching Weeks Recess week only")
    ).toEqual([])
  })

  it("reads the weeks when a note follows them", () => {
    expect(parseTeachingWeeks("Teaching Wk3  Online Course")).toEqual([3])
  })

  it("expands ranges and individual weeks", () => {
    expect(parseTeachingWeeks("Teaching Wk1-9,11-13")).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13
    ])
    expect(parseTeachingWeeks("Teaching Wk10")).toEqual([10])
    expect(parseTeachingWeeks("Teaching Wk1,3,5,7,9,11,13")).toEqual([
      1, 3, 5, 7, 9, 11, 13
    ])
  })

  it("falls back to all weeks for custom or non-week remarks", () => {
    expect(parseTeachingWeeks("Gym")).toEqual(ALL_TEACHING_WEEKS)
    expect(parseTeachingWeeks("Online Course")).toEqual(ALL_TEACHING_WEEKS)
  })
})

describe("formatRemarks", () => {
  it.each([
    ["Teaching Wk1,3,5,7,9,11,13", "Odd Weeks"],
    ["Teaching Wk2,4,6,8,10,12", "Even Weeks"]
  ])("names a full odd or even run: %s", (remarks, label) => {
    expect(formatRemarks(remarks)).toBe(label)
  })

  // Real lists from AY2026/27 Semester 2 that used to read "Even Weeks" or
  // "Odd Weeks" while skipping a week or meeting in both.
  it.each([
    "2,4,6,9,12",
    "2,4,6,8,12",
    "1,3,5,7,9,11",
    "1,3,5,6,9,11,13",
    "1,2,4,6-9,11-13"
  ])("keeps the list for %s", (weeks) => {
    expect(formatRemarks(`Teaching Wk${weeks}`)).toBe(`Wk${weeks}`)
  })

  it("labels each remark of a merged slot on its own", () => {
    expect(
      formatRemarks("Teaching Wk1,3,5,7,9,11,13, Teaching Wk2,4,6,9,12")
    ).toBe("Odd Weeks, Wk2,4,6,9,12")
  })

  it("keeps notes and other remarks", () => {
    expect(formatRemarks("Teaching Wk3  Online Course")).toBe(
      "Wk3 Online Course"
    )
    expect(formatRemarks("Not conducted during Teaching Weeks")).toBe(
      "Not conducted during Teaching Weeks"
    )
    expect(formatRemarks("")).toBe("")
  })
})

describe("weeksOverlap", () => {
  it("returns true when two lists share any week", () => {
    expect(weeksOverlap([1, 2, 3], [3, 4, 5])).toBe(true)
  })

  it("returns false for disjoint or empty week lists", () => {
    expect(weeksOverlap([1, 3, 5, 7, 9, 11, 13], [2, 4, 6, 8, 10, 12])).toBe(
      false
    )
    expect(weeksOverlap([1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13], [10])).toBe(
      false
    )
    expect(weeksOverlap([], [1, 2, 3])).toBe(false)
  })
})
