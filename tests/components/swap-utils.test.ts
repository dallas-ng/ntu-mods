import { describe, expect, it } from "vitest"

import {
  agoLabel,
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
    expect(path).toBe("/index-swap")
    expect(parse(query)).toEqual({ have: null, wants: [want] })
  })
})

describe("labels", () => {
  it("states the matching period in Singapore time", () => {
    // AY2026 S2 teaching week 1 starts on 11 Jan 2027, and closesAt is
    // midnight after the last day.
    expect(phaseText({ phase: "posting", ...swapWindow("2026_2")! })).toEqual({
      title: "Open from 4 Jan to 24 Jan",
      detail: "Post your request now. We start matching students on 11 Jan."
    })
    expect(
      phaseText({
        phase: "closed",
        postingOpensAt: null,
        matchingOpensAt: null,
        closesAt: null
      }).title
    ).toBe("Not open yet")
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

  it("labels how long ago a swap was taken", () => {
    expect(agoLabel("Taken", 0, 5 * 60_000)).toBe("Taken 5 min ago")
  })
})
