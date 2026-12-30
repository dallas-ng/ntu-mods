import { describe, expect, it } from "vitest"

import {
  choiceLabel,
  choiceLabels,
  choicesOf,
  indexTimes,
  sameChoices,
  searchIndex,
  wantsOf,
  withoutIndexes
} from "@/lib/swap/choices"

const session = (day: number, time: string, type = "LAB") =>
  ({ type, day, time, group: "", venue: "", remarks: "" }) as Index

describe("choices in a request", () => {
  it("groups wants by choice and keeps plain wants apart", () => {
    expect(
      choicesOf([
        { code: "SC2001", index: "10002" },
        { code: "SC2001", index: "10003" }
      ])
    ).toEqual([
      { any: false, indexes: ["10002"] },
      { any: false, indexes: ["10003"] }
    ])
    expect(
      choicesOf([
        { code: "SC2001", index: "10002", choice: 2, any: true },
        { code: "SC2001", index: "10003", choice: 2, any: true },
        { code: "SC2001", index: "10004", choice: 7 }
      ])
    ).toEqual([
      { any: true, indexes: ["10002", "10003"] },
      { any: false, indexes: ["10004"] }
    ])
  })

  it("writes a plain list without choice numbers, and a numbered one back", () => {
    expect(
      wantsOf("SC2001", [
        { any: false, indexes: ["10002"] },
        { any: false, indexes: ["10003"] }
      ])
    ).toEqual([
      { code: "SC2001", index: "10002" },
      { code: "SC2001", index: "10003" }
    ])
    const choices = [
      { any: false, indexes: ["10235"] },
      { any: true, indexes: ["10236", "10238"] }
    ]
    const wants = wantsOf("SC2002", choices)
    expect(wants).toEqual([
      { code: "SC2002", index: "10235", choice: 1, any: false },
      { code: "SC2002", index: "10236", choice: 2, any: true },
      { code: "SC2002", index: "10238", choice: 2, any: true }
    ])
    expect(choicesOf(wants)).toEqual(choices)
  })

  it("compares choices whatever order the indexes are in", () => {
    expect(
      sameChoices(
        [{ any: false, indexes: ["1", "2"] }],
        [{ any: false, indexes: ["2", "1"] }]
      )
    ).toBe(true)
    expect(
      sameChoices(
        [{ any: true, indexes: ["1"] }],
        [{ any: false, indexes: ["1"] }]
      )
    ).toBe(false)
    expect(
      sameChoices(
        [
          { any: false, indexes: ["1"] },
          { any: false, indexes: ["2"] }
        ],
        [
          { any: false, indexes: ["2"] },
          { any: false, indexes: ["1"] }
        ]
      )
    ).toBe(false)
  })

  it("drops indexes and turns what is left of a time into named ones", () => {
    const choices = [
      { any: false, indexes: ["1", "2"] },
      { any: true, indexes: ["3", "4"] },
      { any: false, indexes: ["5"] }
    ]
    expect(withoutIndexes(choices, ["2", "5"])).toEqual([
      { any: false, indexes: ["1"] },
      { any: true, indexes: ["3", "4"] }
    ])
    expect(withoutIndexes(choices, ["3"], false)).toEqual([
      { any: false, indexes: ["1", "2"] },
      { any: true, indexes: ["4"] },
      { any: false, indexes: ["5"] }
    ])
    expect(withoutIndexes(choices, ["3"], true)).toEqual([
      { any: false, indexes: ["1", "2"] },
      { any: false, indexes: ["4"] },
      { any: false, indexes: ["5"] }
    ])
    expect(withoutIndexes(choices, ["1", "2", "3", "4", "5"])).toEqual([])
  })
})

describe("times of an index", () => {
  const lecture = session(1, "1000-1200", "LEC")
  const indexes = {
    A: [lecture, session(4, "1230-1420")],
    B: [lecture, session(2, "0830-0920", "TUT"), session(4, "1230-1420")],
    C: [lecture, session(0, "0000-0000", "ONLINE")],
    D: [lecture]
  }

  it("leaves out shared classes and joins its own with a plus", () => {
    const times = indexTimes(indexes)
    expect(times.get("A")).toBe("Thu 1230-1420")
    expect(times.get("B")).toBe("Tue 0830-0920 + Thu 1230-1420")
    expect(times.get("C")).toBe("Online")
    expect(times.get("D")).toBe("")
  })
})

describe("choice labels", () => {
  const times = new Map([
    ["10061", "Thu 1230-1420"],
    ["10062", "Thu 1230-1420"],
    ["10063", "Thu 1230-1420"],
    ["10064", "Tue 0830-0920"]
  ])

  it("says any at a time, or any other when the rest is named", () => {
    const any = { any: true, indexes: ["10061"] }
    expect(choiceLabel(any, times)).toBe("Any Thu 1230-1420")
    expect(choiceLabel(any, times, ["10064"])).toBe("Any Thu 1230-1420")
    expect(choiceLabel(any, times, ["10062"])).toBe("Any other Thu 1230-1420")
  })

  it("names the indexes of one choice, and marks a time another has", () => {
    const choices = [
      { any: false, indexes: ["10062"] },
      { any: true, indexes: ["10061"] }
    ]
    expect(choiceLabels(choices, times)).toEqual([
      "10062",
      "Any other Thu 1230-1420"
    ])
    expect(choiceLabels([choices[1]], times, "10063")).toEqual([
      "Any other Thu 1230-1420"
    ])
    expect(
      choiceLabel({ any: false, indexes: ["84582", "84583"] }, times)
    ).toBe("84582 or 84583")
  })
})

describe("searching for an index", () => {
  const thu = [session(4, "1230-1420")]
  const thuMorning = [session(4, "1030-1220")]
  const tueMorning = [session(2, "1030-1220")]
  const afternoon = [session(1, "1430-1620")]

  it("finds an index by its number", () => {
    expect(searchIndex("84582", thu, "84582")).toBe("number")
    expect(searchIndex("84582", [], "8458")).toBe("number")
  })

  it("finds a class by day, time or both", () => {
    for (const query of ["thu", "thursday", "thu 1230", "1230"])
      expect(searchIndex("10001", thu, query)).toBe("time")
    expect(searchIndex("10001", thuMorning, "thursday 10 to 12")).toBe("time")
    expect(searchIndex("10001", thuMorning, "10-12")).toBe("time")
    expect(searchIndex("10001", afternoon, "2-4pm")).toBe("time")
  })

  it("needs the day and time to be the same class, or else nothing", () => {
    expect(searchIndex("10001", tueMorning, "thursday 10 to 12")).toBeNull()
    expect(searchIndex("10001", thu, "thursday 10 to 12")).toBeNull()
    expect(
      searchIndex(
        "10001",
        [session(1, "1230-1420"), session(4, "1000-1200")],
        "thu 1230"
      )
    ).toBeNull()
    expect(searchIndex("10001", thu, "no such class")).toBeNull()
  })

  it("finds a class by its group name", () => {
    const withGroup = [{ ...session(4, "1230-1420"), group: "T01" }] as Index[]
    expect(searchIndex("10001", withGroup, "T01")).toBe("time")
  })
})
