import { describe, expect, it } from "vitest"

import { commonLectures, mergeVenues } from "@/lib/common-lectures"

const item = (patch: Partial<Index>): Index =>
  ({
    type: "LEC",
    group: "L1",
    day: 2,
    time: "1230-1320",
    venue: "LT3",
    remarks: "",
    duration: 2,
    ...patch
  }) as Index

describe("common lectures", () => {
  it("joins a class listed once per venue", () => {
    const merged = mergeVenues([item({}), item({ venue: "ONLINE" }), item({})])
    expect(merged.map((c) => c.venue)).toEqual(["LT3, ONLINE"])
  })

  it("returns the lecture every index shares", () => {
    const lab = item({ type: "LAB", day: 3 })
    expect(commonLectures({ a: [item({}), lab], b: [item({})] })).toHaveLength(
      1
    )
  })

  it("returns nothing when lectures differ or there are none", () => {
    expect(commonLectures({ a: [item({})], b: [item({ day: 4 })] })).toEqual([])
    expect(commonLectures({ a: [item({ type: "TUT" })] })).toEqual([])
  })
})
