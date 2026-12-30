import { describe, expect, it } from "vitest"

import {
  groupBoard,
  parseBoardParams,
  type BoardContext,
  type BoardFilters
} from "@/lib/swap/board-view"
import type { BoardOffer, SwapBoard } from "@/lib/swap/types"

const offer = (
  code: string,
  index: string,
  wants: [string, string][],
  count = 1,
  updatedAt = 1
): BoardOffer => ({
  code,
  index,
  count,
  updatedAt,
  wants: wants.map(([c, i]) => [c, i, 1])
})

const board: Pick<SwapBoard, "offers" | "recentlyTaken"> = {
  offers: [
    offer("MH1810", "1", [["MH1810", "2"]], 1, 30),
    offer("SC2001", "10", [["SC2001", "11"]], 4, 10),
    offer("SC2001", "12", [["SC2001", "13"]], 1, 20),
    offer("CC0001", "5", [["CC0001", "6"]], 1, 5)
  ],
  recentlyTaken: [
    {
      a: { code: "MH1810", index: "3" },
      b: { code: "MH1810", index: "4" },
      at: 2
    }
  ]
}

const context: BoardContext = {
  titles: new Map([["SC2001", "Algorithm Design"]]),
  schools: new Map([
    ["SC2001", "CSC"],
    ["MH1810", "MATH"]
  ]),
  plan: {},
  watched: [],
  fromTimetable: true,
  swappable: new Set(["SC2001", "MH1810", "CC0001"])
}

const view = (
  filters: Partial<BoardFilters> = {},
  patch: Partial<BoardContext> = {}
) =>
  groupBoard(
    board,
    {
      query: "",
      levels: [],
      schools: [],
      ...filters
    },
    { ...context, ...patch }
  )

const rows = (...args: Parameters<typeof view>) =>
  view(...args).flatMap((g) => g.offers.map((o) => `${g.code} ${o.index}`))
const codes = (...args: Parameters<typeof view>) =>
  view(...args).map((g) => g.code)

describe("groupBoard", () => {
  it("puts modules with the most requests first", () => {
    expect(codes()).toEqual(["SC2001", "MH1810", "CC0001"])
  })

  it("puts my modules first, led by one where my index is wanted", () => {
    const groups = view(
      {},
      { plan: { MH1810: "2", CC0001: "9" }, watched: ["SC2001"] }
    )
    expect(groups.map((g) => [g.code, g.mine, g.wanted])).toEqual([
      ["MH1810", true, "2"],
      ["SC2001", true, null],
      ["CC0001", true, null]
    ])
    expect(view().some((g) => g.mine)).toBe(false)
  })

  it("lists my modules with no offers, under the same filters", () => {
    const mine = { watched: ["SC9001"] }
    const titles = new Map([...context.titles, ["SC9001", "Quiet Module"]])
    const patch = {
      ...mine,
      titles,
      swappable: new Set([...context.swappable, "SC9001"])
    }
    expect(view({}, patch)[0]).toMatchObject({
      code: "SC9001",
      mine: true,
      offers: [],
      requests: 0
    })
    expect(codes({ query: "quiet" }, patch)).toEqual(["SC9001"])
    expect(codes({ query: "algorithm" }, patch)).toEqual(["SC2001"])
    // A code that is no longer a module.
    expect(codes({}, { watched: ["XX0000"] })).not.toContain("XX0000")
  })

  it("leaves out a one-index module of mine with no offers", () => {
    const titles = new Map([["SC9002", "Single Index"]])
    const patch = {
      plan: { SC9002: "1" },
      watched: ["SC9002"],
      titles,
      swappable: new Set(["SC2001"])
    }
    expect(codes({}, patch)).not.toContain("SC9002")
    // An offer always shows, even for a module that is not swappable.
    expect(codes({}, { swappable: new Set() })).toEqual([
      "SC2001",
      "MH1810",
      "CC0001"
    ])
  })

  it("puts offers wanting an index I hold first", () => {
    expect(rows({}, { plan: { SC2001: "13" } }).slice(0, 2)).toEqual([
      "SC2001 12",
      "SC2001 10"
    ])
  })

  it("searches code, title and index in offers and wants", () => {
    expect(codes({ query: "algorithm" })).toEqual(["SC2001"])
    expect(rows({ query: "sc2001 13" })).toEqual(["SC2001 12"])
    expect(rows({ query: "12" })).toEqual(["SC2001 12"])
    expect(codes({ query: "mh1810" })).toEqual(["MH1810"])
  })

  it("ranks a code match above a title match", () => {
    const titleMatchFirst: Pick<SwapBoard, "offers" | "recentlyTaken"> = {
      offers: [
        offer("MH1810", "1", [["MH1810", "2"]], 9, 20),
        offer("SC2001", "10", [["SC2001", "11"]], 1, 10)
      ],
      recentlyTaken: []
    }
    const titles = new Map([
      ["MH1810", "SC2 Maths"],
      ["SC2001", "Programming"]
    ])
    expect(
      groupBoard(
        titleMatchFirst,
        { query: "sc2", levels: [], schools: [] },
        { ...context, titles }
      ).map((g) => g.code)
    ).toEqual(["SC2001", "MH1810"])
  })

  it("filters by level and school", () => {
    expect(codes({ levels: ["1"] })).toEqual(["MH1810"])
    expect(codes({ schools: ["CSC"] })).toEqual(["SC2001"])
  })
})

describe("parseBoardParams", () => {
  it("ignores unknown values", () => {
    const params = new URLSearchParams("level=2,9&school=CSC,XYZ")
    expect(parseBoardParams(params)).toEqual({
      levels: ["2"],
      schools: ["CSC"]
    })
  })
})
