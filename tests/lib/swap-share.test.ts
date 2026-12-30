import { describe, expect, it } from "vitest"

import { swapCard } from "@/lib/og/cards"
import { isDynamicAstroPath } from "@/lib/server/edge/worker-not-found"
import {
  parseShared,
  parseSharePath,
  sharedHref,
  shareImage,
  sharePath
} from "@/lib/swap/share"

const shared = {
  have: { code: "SC2002", index: "10234" },
  wants: [
    { any: false, indexes: ["10235"] },
    { any: true, indexes: ["10236", "10238"] }
  ]
}

describe("a shared swap", () => {
  it("survives its link and the way back to the marketplace", () => {
    const [code, have, wants] = sharePath(shared).split("/").slice(2)
    expect(parseSharePath({ code, have, wants })).toEqual(shared)
    const { searchParams } = new URL(sharedHref(shared), "https://ntumods.com")
    expect(parseShared(searchParams)).toEqual(shared)
  })

  it("refuses what is not a swap", () => {
    const parse = (have: string, wants: string) =>
      parseSharePath({ code: "SC2002", have, wants })
    expect(parse("10234", "10234")).toBeNull()
    expect(parse("free money", "10235")).toBeNull()
    expect(parse("10234", "1-2-3-4-5-6")).toBeNull()
  })

  it("reaches Astro in production, picture included", () => {
    expect(isDynamicAstroPath(sharePath(shared))).toBe(true)
    expect(isDynamicAstroPath(shareImage(shared))).toBe(true)
  })

  it("draws both sides with their class times", () => {
    const lab = (day: number, time: string) =>
      [{ type: "LAB", day, time, group: "", venue: "", remarks: "" }] as Index[]
    const text = JSON.stringify(
      swapCard({
        code: "SC2002",
        title: "Object Oriented Design",
        semester: "Semester 2",
        have: "10234",
        wants: shared.wants,
        indexes: {
          10234: lab(1, "0830-1020"),
          10235: lab(2, "1230-1420"),
          10236: lab(3, "1430-1620"),
          10237: lab(4, "1030-1220")
        },
        logo: ""
      })
    )
    const order = ["I have", "10234", "0830-1020", "I want", "10235", "10236"]
    const at = order.map((word) => text.indexOf(`"${word}"`))
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(at).not.toContain(-1)
    expect(text).not.toContain("10237")
  })
})
