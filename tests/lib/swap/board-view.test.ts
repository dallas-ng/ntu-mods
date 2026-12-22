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
    offer("CC0001", "5", [["SC2001", "11"]], 1, 5)
  ],
  recentlyTaken: [
    {
      a: { code: "MH1810", index: "3" },
      b: { code: "MH1810", index: "4" },
      at: 2
    }
  ]
}

const lesson = (day: number, type = "TUT") =>
  ({ day, type, time: "0930-1020" }) as Index

const context: BoardContext = {
  titles: new Map([["SC2001", "Algorithm Design"]]),
  schools: new Map([
    ["SC2001", "CSC"],
    ["MH1810", "MATH"]
  ]),
  plan: {},
  favourites: [],
  watches: [],
  indexes: {
    SC2001: {
      "10": [lesson(5, "LEC"), lesson(1), lesson(0, "SEM")],
      "12": [lesson(5, "LEC"), lesson(1, "LAB"), lesson(2)]
    }
  }
}

const view = (
  filters: Partial<BoardFilters> = {},
  patch: Partial<BoardContext> = {}
) =>
  groupBoard(
    board,
    {
      query: "",
      show: null,
      levels: [],
      schools: [],
      days: [],
      sort: "active",
      ...filters
    },
    { ...context, ...patch }
  )

const rows = (...args: Parameters<typeof view>) =>
  view(...args).flatMap((g) => g.offers.map((o) => `${g.code} ${o.index}`))
const codes = (...args: Parameters<typeof view>) =>
  view(...args).map((g) => g.code)

describe("groupBoard", () => {
  it("sorts by requests, latest or code", () => {
    expect(codes()).toEqual(["SC2001", "MH1810", "CC0001"])
    expect(codes({ sort: "latest" })).toEqual(["MH1810", "SC2001", "CC0001"])
    expect(codes({ sort: "code" })).toEqual(["CC0001", "MH1810", "SC2001"])
  })

  it("puts offers wanting an index I hold first", () => {
    expect(rows({}, { plan: { SC2001: "13" } }).slice(0, 2)).toEqual([
      "SC2001 12",
      "SC2001 10"
    ])
  })

  it("searches code, title and index in offers and wants", () => {
    expect(codes({ query: "algorithm" })).toEqual(["SC2001", "CC0001"])
    expect(rows({ query: "sc2001 13" })).toEqual(["SC2001 12"])
    expect(codes({ query: "mh1810" })).toEqual(["MH1810"])
  })

  it("filters by each preset", () => {
    const plan = { SC2001: "11" }
    expect(rows({ show: "mine" }, { plan })).toEqual(["SC2001 10", "CC0001 5"])
    expect(codes({ show: "modules" }, { plan })).toEqual(["SC2001"])
    expect(
      rows(
        { show: "watching" },
        {
          favourites: ["MH1810"],
          watches: [{ code: "SC2001", index: "12" }]
        }
      )
    ).toEqual(["MH1810 1", "SC2001 12"])
    expect(rows({ show: "cross" })).toEqual(["CC0001 5"])
    expect(codes({ show: "taken" })).toEqual(["MH1810"])
  })

  it("filters by level, school and days", () => {
    expect(codes({ levels: ["1"] })).toEqual(["MH1810"])
    expect(codes({ schools: ["CSC"] })).toEqual(["SC2001"])
    // Index 12 also meets on Tuesday. The shared Friday lecture and the class
    // with no day are ignored.
    expect(rows({ days: [1] })).toEqual(["SC2001 10"])
    expect(rows({ days: [1, 2] })).toEqual(["SC2001 10", "SC2001 12"])
  })
})

describe("parseBoardParams", () => {
  it("ignores unknown values", () => {
    const params = new URLSearchParams(
      "show=nope&sort=nope&level=2,9&school=CSC,XYZ&day=1,0"
    )
    expect(parseBoardParams(params)).toEqual({
      show: null,
      sort: "active",
      levels: ["2"],
      schools: ["CSC"],
      days: [1]
    })
  })
})
