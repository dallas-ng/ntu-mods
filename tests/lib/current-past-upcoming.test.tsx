import { createElement } from "react"
import { renderToString } from "react-dom/server"
import { describe, expect, it } from "vitest"

import { renderModuleMarkdown } from "@/lib/markdown/module"
import { renderOfferingBodyHtml } from "@/lib/render-offering-html"
import { currentSemester, currentYear } from "@/lib/semesters"
import type { DbModule } from "@/lib/server/db/types"
import { ModuleCardDetail } from "@/components/module-card"
import ModsEmptyCard from "@/components/mods/mods-empty-card"
import ModsHeader from "@/components/mods/mods-header"

import { PAST, testModule, UPCOMING } from "../fixtures/module"

/**
 * What each page says about a current, past and upcoming semester:
 * docs/semesters.md.
 */

const CURRENT = { year: currentYear, semester: currentSemester }
const OLDER = { year: "2018", semester: "1" }

const moduleData: DbModule = {
  code: "SC1005",
  title: "Digital Logic",
  au: "3.0",
  faculty: "CSC",
  categories: [],
  searchKeys: []
}

type Offering = typeof CURRENT
const offering = (shown: Offering, latest: Offering) => ({
  code: moduleData.code,
  ...shown,
  latest,
  moduleData,
  indexes: {},
  exam: null,
  canonicalToLatest: false
})

describe("/mods/CODE/YEAR/SEMESTER", () => {
  const page = (shown: Offering, latest: Offering) =>
    renderOfferingBodyHtml(offering(shown, latest))

  it("has no note in the current semester", () => {
    const html = page(CURRENT, CURRENT)
    expect(html).not.toContain('role="note"')
  })

  it("links a past semester to the module's current one", () => {
    const html = page(PAST, CURRENT)
    expect(html).toContain("You are viewing an old semester")
    expect(html).toContain("View current offering")
    expect(html).toContain("See the current timings")
    expect(html).not.toContain("not offered in the current semester")
  })

  it("does not promise current timings for a module that does not run now", () => {
    for (const shown of [PAST, OLDER]) {
      const html = page(shown, PAST)
      expect(html).toContain("You are viewing an old semester")
      expect(html).toContain("not offered in the current semester")
      expect(html).toContain("View module page")
      expect(html).not.toContain("current offering")
      expect(html).not.toContain("current timings")
    }
  })

  it("does not call an upcoming special term old", () => {
    const html = page(UPCOMING, CURRENT)
    expect(html).toContain("You are viewing a later semester")
    expect(html).toContain("may still change")
    expect(html).not.toContain("old semester")
  })
})

describe("module Markdown", () => {
  const markdown = (shown: Offering, latest: Offering) =>
    renderModuleMarkdown({
      ...offering(shown, latest),
      origin: "https://ntumods.com"
    })

  it("has no note in the current semester", () => {
    expect(markdown(CURRENT, CURRENT)).not.toMatch(
      /Historical|Upcoming|Not offered/
    )
  })

  it("says when the module last ran, without linking to itself", () => {
    const text = markdown(PAST, PAST)
    expect(text).toContain(
      "Not offered in the current semester. Last offered: AY2019 Semester 2."
    )
    expect(text).not.toContain("module page")
  })

  it("points an older or later semester at the module page", () => {
    const link =
      "offering. See the [module page](https://ntumods.com/mods/SC1005)"
    expect(markdown(PAST, CURRENT)).toContain(`Historical ${link}`)
    expect(markdown(UPCOMING, CURRENT)).toContain(`Upcoming ${link}`)
  })

  it("says when a new module first runs", () => {
    expect(markdown(UPCOMING, UPCOMING)).toContain(
      "Not offered in the current semester. Next offered: AY2099 Special Term."
    )
  })
})

describe("module header", () => {
  it.each([
    [CURRENT, "Current offering"],
    [PAST, "Last offered"],
    [UPCOMING, "Next offered"]
  ])("labels %j", (shown, label) => {
    expect(
      renderToString(
        createElement(ModsHeader, { module: moduleData, ...shown })
      )
    ).toContain(`${label}: `)
  })
})

describe("module list", () => {
  const row = ({ year, semester }: Offering) =>
    testModule({
      latestYear: year,
      latestSemester: semester,
      isCurrentSemester: false
    })
  const card = (moduleData: ReturnType<typeof testModule>) =>
    renderToString(
      createElement(ModuleCardDetail, { code: moduleData.code, moduleData })
    )

  it("links a module that runs now to its own page, with no label", () => {
    const html = card(testModule())
    expect(html).toContain('href="/mods/CZ2001"')
    expect(html).not.toMatch(/Last offered|Next offered/)
  })

  it("names and links the semester of one that does not", () => {
    const past = card(row(PAST))
    expect(past).toContain('href="/mods/CZ2001/2019/2"')
    expect(past).toContain("Last offered AY19/20")
    const upcoming = card(row(UPCOMING))
    expect(upcoming).toContain('href="/mods/CZ2001/2099/S"')
    expect(upcoming).toContain("Next offered AY99/00")
  })

  it("explains an empty search with when the module runs", () => {
    const text = (offered: Offering) =>
      renderToString(
        createElement(ModsEmptyCard, {
          notRunning: row(offered),
          currentSemesterLabel: "AY2026 Semester 2",
          onReset: () => {}
        })
      ).replaceAll("<!-- -->", "")
    expect(text(PAST)).toContain("was last offered in AY2019/20 Semester 2")
    expect(text(UPCOMING)).toContain("is next offered in AY2099/00")
  })
})
