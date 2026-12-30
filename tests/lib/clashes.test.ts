import { describe, expect, it } from "vitest"

import { clashesWith, findClashes } from "@/lib/clashes"

const slot = (overrides: Partial<Index> = {}): Index => ({
  key: "1",
  type: "LEC",
  group: "L1",
  day: 1,
  time: "0830-0930",
  venue: "LT1A",
  remarks: "",
  duration: 2,
  ...overrides
})

const season = (indexes: Record<string, Index[]>) =>
  Object.fromEntries(
    Object.entries(indexes).map(([code, classes]) => [code, { "1": classes }])
  )

describe("clashesWith", () => {
  it("finds a module whose class overlaps in time", () => {
    expect(
      clashesWith(
        [slot({ time: "0830-0930" })],
        { MH1810: "1" },
        season({ MH1810: [slot({ time: "0900-1000" })] }),
        "SC2002"
      )
    ).toEqual(["MH1810"])
  })

  it("allows back to back classes", () => {
    expect(
      clashesWith(
        [slot({ time: "0830-0930" })],
        { MH1810: "1" },
        season({ MH1810: [slot({ time: "0930-1030" })] }),
        "SC2002"
      )
    ).toEqual([])
  })

  it("allows classes in odd and even weeks", () => {
    expect(
      clashesWith(
        [slot({ remarks: "Teaching Wk1,3,5,7,9,11,13" })],
        { MH1810: "1" },
        season({ MH1810: [slot({ remarks: "Teaching Wk2,4,6,8,10,12" })] }),
        "SC2002"
      )
    ).toEqual([])
  })

  it("skips online classes on day 0", () => {
    expect(
      clashesWith(
        [slot({ day: 0 })],
        { MH1810: "1" },
        season({ MH1810: [slot({ day: 0 })] }),
        "SC2002"
      )
    ).toEqual([])
  })

  it("skips the module itself", () => {
    expect(
      clashesWith(
        [slot()],
        { SC2002: "1" },
        season({ SC2002: [slot()] }),
        "SC2002"
      )
    ).toEqual([])
  })
})

describe("findClashes", () => {
  it("needs the same time and a shared teaching week", () => {
    const mine = [slot({ remarks: "Teaching Wk1-6" })]
    expect(
      findClashes(mine, {
        SAME: [slot({ remarks: "Teaching Wk6" })],
        OTHER_WEEKS: [slot({ remarks: "Teaching Wk7-13" })],
        OTHER_DAY: [slot({ day: 4 })]
      })
    ).toEqual(["SAME"])
  })
})
