import { one } from "@/lib/swap/choices"
import { describe, expect, it } from "vitest"

import { sgtDayTime } from "@/lib/singapore-time"
import type { MyMatch, MyRequest } from "@/lib/swap/types"
import {
  betterChoices,
  parsePrefill,
  phaseText,
  timeLeft,
  swapHref
} from "@/components/swap/utils"
import { swapWindow } from "@/lib/swap/phase"

const parse = (query: string) => parsePrefill(new URLSearchParams(query))

describe("parsePrefill", () => {
  it("reads the held and wanted indexes", () => {
    expect(parse("have=SC2002:10234&want=SC2002:10235")).toEqual({
      have: { code: "SC2002", index: "10234" },
      wants: [{ code: "SC2002", index: "10235" }]
    })
  })

  it("keeps a swap within one module", () => {
    expect(
      parse("have=SC2002:10234&want=SC2005:10301&want=SC2002:10235").wants
    ).toEqual([{ code: "SC2002", index: "10235" }])
    expect(parse("want=SC2005:10301&want=SC2002:10235").wants).toEqual([
      { code: "SC2005", index: "10301" }
    ])
  })

  it("takes repeated wants once each and drops malformed ones", () => {
    const { have, wants } = parse(
      "have=nope&want=sc2002:10235&want=SC2002:10235&want=a:b:c&want=<x>:1"
    )
    expect(have).toBeNull()
    expect(wants).toEqual([{ code: "SC2002", index: "10235" }])
  })

  it("round trips through swapHref", () => {
    const want = { code: "SC2005", index: "10301" }
    const [path, query] = swapHref({ want }).split("?")
    expect(path).toBe("/index-marketplace")
    expect(parse(query)).toEqual({ have: null, wants: [want] })
  })
})

describe("betterChoices", () => {
  const code = "SC2005"
  const swap = {
    requestId: "r1",
    status: "completed",
    assumed: false,
    closedAt: 100,
    get: { code, index: "3" }
  } as MyMatch
  const request = (patch: object = {}) =>
    ({
      id: "r1",
      have: { code, index: "9" },
      wants: ["1", "2", "3", "4"].map((index) => ({ code, index })),
      status: "done",
      createdAt: 0,
      ...patch
    }) as MyRequest

  it("offers only what was ranked above the index they got", () => {
    expect(betterChoices(swap, [request()])).toEqual([one("1"), one("2")])
    const first = { ...swap, get: { code, index: "1" } }
    expect(betterChoices(first, [request()])).toEqual([])
  })

  it("offers nothing for an assumed swap, or once they have moved on", () => {
    expect(betterChoices({ ...swap, assumed: true }, [request()])).toEqual([])
    for (const patch of [
      { id: "r2", status: "open" },
      { id: "r2", status: "cancelled", createdAt: 200 }
    ])
      expect(betterChoices(swap, [request(), request(patch)])).toEqual([])
    const earlier = request({ id: "r0", status: "cancelled", createdAt: 50 })
    expect(betterChoices(swap, [request(), earlier])).toEqual([
      one("1"),
      one("2")
    ])
  })
})

describe("labels", () => {
  it("states the dates in Singapore time", () => {
    // AY2026 S2 teaching week 1 starts on 11 Jan 2027, and closesAt is
    // midnight after the last day.
    expect(phaseText({ phase: "early", ...swapWindow("2026_2")! })).toEqual({
      title: "Open now until 24 Jan",
      detail:
        "Agree a swap now, then swap when the add/drop period starts on 11 Jan."
    })
    expect(
      phaseText({
        phase: "closed",
        opensAt: null,
        addDropAt: null,
        closesAt: null
      }).title
    ).toBe("Not open yet")
  })

  it("writes a day and time the same in every browser", () => {
    expect(sgtDayTime(Date.parse("2027-01-13T23:59:00+08:00"))).toBe(
      "13 Jan, 11:59 pm"
    )
  })

  it("counts down in days, hours, then minutes", () => {
    const hours = (n: number) => timeLeft(n * 3_600_000, 0)
    expect([hours(50), hours(47.9), hours(1), hours(0.5), hours(0)]).toEqual([
      "2 days left",
      "47 hr left",
      "1 hr left",
      "30 min left",
      "Time is up"
    ])
  })
})
