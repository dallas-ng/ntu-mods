import { readdirSync, readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

import {
  moduleCardData,
  moduleImageUrl,
  offeringCardData,
  offeringImageUrl,
  pageCardName,
  pageImageUrl
} from "@/lib/og/image-url"
import { currentSemester, currentYear } from "@/lib/semesters"
import { TOOL_CARDS } from "../../scripts/og/tool-cards"
import { PAST, UPCOMING } from "../fixtures/module"

const offering = {
  moduleData: {
    code: "SC1005",
    title: "Digital Logic",
    au: "3.0",
    faculty: "CSC" as const,
    categories: [],
    searchKeys: []
  },
  year: currentYear,
  semester: currentSemester,
  exam: null,
  indexes: {}
}

describe("social card URLs", () => {
  it("gives a module a new URL only when its card changes", () => {
    const url = moduleImageUrl(moduleCardData(offering))
    expect(url).toMatch(
      /^https:\/\/ntumods\.com\/og\/mods\/SC1005\.png\?v=[a-z0-9]{1,7}$/
    )
    expect(moduleImageUrl(moduleCardData({ ...offering }))).toBe(url)
    expect(
      moduleImageUrl(
        moduleCardData({
          ...offering,
          moduleData: { ...offering.moduleData, au: "4.0" }
        })
      )
    ).not.toBe(url)
  })

  it("names the last semester of a module that is not running", () => {
    expect(moduleCardData(offering).lastOffered).toBeNull()
    expect(moduleCardData({ ...offering, ...PAST })).toMatchObject({
      lastOffered: "AY2019/20 Semester 2"
    })
  })

  it("names the next semester of a module that has not started", () => {
    // Left out of the other cards, whose image URL is a hash of these fields.
    expect(moduleCardData(offering)).not.toHaveProperty("nextOffered")
    expect(moduleCardData({ ...offering, ...UPCOMING })).toMatchObject({
      lastOffered: null,
      nextOffered: "AY2099/00 Special Term"
    })
  })

  it("gives a single semester its own image, named by that semester", () => {
    const old = { ...offering, ...PAST }
    expect(offeringImageUrl(old)).toMatch(
      /^https:\/\/ntumods\.com\/og\/mods\/SC1005\/2019\/2\.png\?v=[a-z0-9]{1,7}$/
    )
    expect(offeringCardData(old)).toMatchObject({
      semester: "AY2019/20 Semester 2",
      lastOffered: null
    })
  })

  it("points a landing page at the file the build writes", () => {
    expect(pageCardName("/topics/film")).toBe("topics-film")
    expect(pageImageUrl("/bde")).toMatch(
      /\/og\/bde\.png\?v=\d{4}-[12ST](-\d{4}-\d\d-\d\d){2}-\d+$/
    )
  })

  it("draws a card for every tool page", () => {
    const paths = readdirSync("src/astro/pages/tools").map((file) =>
      file === "index.astro" ? "/tools" : `/tools/${file.replace(".astro", "")}`
    )
    expect(Object.keys(TOOL_CARDS).sort()).toEqual(paths.sort())
    for (const path of paths) {
      const file = path === "/tools" ? "/tools/index" : path
      expect(readFileSync(`src/astro/pages${file}.astro`, "utf8")).toContain(
        `pageImageUrl("${path}")`
      )
    }
  })
})
