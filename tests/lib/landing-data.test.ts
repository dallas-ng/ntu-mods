import { describe, expect, it } from "vitest"

import type { SearchDescriptions } from "@/types/data"
import type { AllModule } from "@/types/mods"
import { LANDING_PAGES, getChildPages } from "@/config/landing-pages"
import { CURRENT_SEMESTER } from "@/lib/semester-terms"
import { selectLandingModules } from "@/lib/server/landing-data"
import * as json from "@/lib/server/db/json-source"

import { testModule } from "../fixtures/module"

const modules = [
  testModule({
    code: "AI1001",
    title: "AI Basics",
    au: "3.0",
    categories: ["GLOAD"]
  }),
  testModule({
    code: "LK5001",
    title: "Korean Language Level 1",
    au: "3.0",
    categories: ["GLOAD"],
    noExam: true
  }),
  testModule({
    code: "NOBDE1",
    title: "Not a BDE",
    au: "3.0",
    categories: ["GLOAD"],
    notOfferedAsBde: true
  }),
  testModule({
    code: "OLD5001",
    title: "Old AI Module",
    au: "3.0",
    categories: ["GLOAD"],
    isCurrentSemester: false
  }),
  testModule({
    code: "PF5001",
    title: "Pass or Fail Module",
    au: "4.0",
    categories: ["GLOAD"],
    gradeType: "Pass/Fail"
  }),
  testModule({
    code: "SC1005",
    title: "Digital Logic",
    au: "3.0",
    categories: ["CORE"]
  }),
  testModule({
    code: "SS5101",
    title: "Badminton",
    au: "3.0",
    categories: ["GLOAD"],
    noExam: true,
    noPrerequisites: true
  })
]

const search: SearchDescriptions = {
  AI1001: ["AI Basics", "An introduction to artificial intelligence"],
  LK5001: ["Korean Language Level 1", ""],
  SC1005: [
    "Digital Logic",
    "Covers machine learning, deep learning and neural networks"
  ],
  SS5101: ["Badminton", "Practical court sessions"]
}

const codes = (selected: AllModule[]) => selected.map((module) => module.code)

describe("selectLandingModules", () => {
  it("lists current BDEs by code, honouring the BDE definition", () => {
    const selected = selectLandingModules({ kind: "bde" }, modules, search)
    expect(codes(selected)).toEqual(["AI1001", "LK5001", "PF5001", "SS5101"])
  })

  it("adds a label to the BDE filter", () => {
    const selected = selectLandingModules(
      { kind: "bde-label", label: "noExam" },
      modules,
      search
    )
    expect(codes(selected)).toEqual(["LK5001", "SS5101"])
  })

  it("adds a topic to the BDE filter", () => {
    const selected = selectLandingModules(
      { kind: "bde-topic", topic: "languages" },
      modules,
      search
    )
    expect(codes(selected)).toEqual(["LK5001"])
  })

  it("reads titles and descriptions for a topic and keeps every category", () => {
    const selected = selectLandingModules(
      { kind: "topic", topic: "ai" },
      modules,
      search
    )
    expect(codes(selected)).toEqual(["AI1001", "SC1005"])
  })

  it("returns nothing for an unknown topic", () => {
    expect(
      selectLandingModules({ kind: "topic", topic: "missing" }, modules, search)
    ).toEqual([])
  })
})

describe("current data", () => {
  it("gives every module page and every hub at least three entries", () => {
    const { year, semester, sem } = CURRENT_SEMESTER
    const metadata = json.getAllModuleMetadata(year, semester)
    const exams = json.readExams(sem)
    const current = Object.values(metadata)

    const currentModules: AllModule[] = current.map((module) => ({
      code: module.code,
      title: module.title,
      au: module.au,
      faculty: module.faculty ?? "",
      categories: module.categories ?? [],
      latestYear: year,
      latestSemester: semester,
      isCurrentSemester: true,
      ...(module.notOfferedAsBde === "true" && {
        notOfferedAsBde: true as const
      }),
      ...(Object.keys(exams).length > 0 &&
        exams[module.code] === undefined && { noExam: true as const }),
      ...(module.prerequisite === undefined && {
        noPrerequisites: true as const
      }),
      ...(module.gradeType !== undefined && {
        gradeType: module.gradeType
      })
    }))

    const entries = Object.fromEntries(
      current.map((module) => [
        module.code,
        [module.title, module.description ?? ""]
      ])
    ) as SearchDescriptions

    // Low on purpose: topics shrink in some semesters (robotics had 5 modules in
    // 2025 Semester 1), and that must not block a new semester's data.
    const MIN_ENTRIES = 3

    for (const page of LANDING_PAGES) {
      if (page.hub) {
        expect(
          getChildPages(page.path).length,
          `${page.path} children`
        ).toBeGreaterThanOrEqual(MIN_ENTRIES)
        continue
      }
      // A new semester has no exam timetable for its first weeks.
      if (
        page.selector.kind === "bde-label" &&
        page.selector.label === "noExam" &&
        Object.keys(exams).length === 0
      )
        continue
      expect(
        selectLandingModules(page.selector, currentModules, entries).length,
        page.path
      ).toBeGreaterThanOrEqual(MIN_ENTRIES)
    }
  })
})
