import { describe, expect, it } from "vitest"

import {
  agoLabel,
  parsePrefill,
  phaseCopy,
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

describe("phaseCopy", () => {
  // AY2026 S2 teaching week 1 starts on 11 Jan 2027.
  const window = swapWindow("2026_2")!
  const dates = {
    matchingOpensAt: window.matchingOpensAt,
    closesAt: window.closesAt
  }

  it("states the dates in Singapore time", () => {
    expect(phaseCopy("closed", dates)).toBe(
      "Opens when registration does. You can browse."
    )
    expect(phaseCopy("posting", dates)).toBe(
      "Post now. Matching starts on 11 Jan."
    )
    // closesAt is midnight after the last day.
    expect(phaseCopy("matching", dates)).toBe("Matching now, until 24 Jan")
    expect(phaseCopy("ended", dates)).toBe("Add/drop has ended. Browse only.")
  })

  it("labels how long ago a swap was taken", () => {
    expect(agoLabel("Taken", 0, 5 * 60_000)).toBe("Taken 5 min ago")
  })
})
