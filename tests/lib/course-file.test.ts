import { describe, expect, it } from "vitest"

import {
  latestOffering,
  latestOfferingFromSlim,
  moduleOffering,
  offeringFromLatest,
  slimCourse
} from "@/lib/course-file"
import { getCourse, latestOfferings } from "@/lib/server/db/json-source"

import { testCourse, testOffering } from "../fixtures/course-file"

const now = testOffering({
  year: "2025",
  semester: "1",
  course: { title: "Computing & Design" }
})
const past = (title: string) =>
  testOffering({ year: "2024", semester: "1", course: { title } })

describe("moduleOffering", () => {
  it("canonicalises a past offering only when it reads the same as the latest", () => {
    const at = (title: string) =>
      moduleOffering(testCourse([now, past(title)]), "2024", "1")
    expect(at("Old title")?.canonicalToLatest).toBe(false)
    expect(at("Computing & DESIGN!")).toMatchObject({
      canonicalToLatest: true,
      latest: { year: "2025", semester: "1" }
    })
  })

  it("is null for a semester the course was not offered in", () => {
    expect(moduleOffering(testCourse([now]), "2023", "1")).toBeNull()
  })
})

describe("latestOffering", () => {
  it("has the first offering, and what else the module page shows", () => {
    const file = testCourse(
      [{ ...now, faculty: "CSC", indexes: { "10001": [] } }, past("Old")],
      {
        requires: ["SC1002"],
        requiredBy: ["SC2101"],
        titles: { SC2101: "Dependent module" },
        related: [{ code: "SC2101", title: "Dependent module" }]
      }
    )
    expect(latestOffering(file)).toMatchObject({
      moduleData: { title: "Computing & Design", faculty: "CSC" },
      year: "2025",
      semester: "1",
      canonicalToLatest: true,
      indexes: { "10001": [] },
      exam: null,
      otherSemesters: [{ year: "2024", semester: "1" }],
      requires: ["SC1002"],
      requiredBy: ["SC2101"],
      titles: { SC2101: "Dependent module" },
      related: [{ code: "SC2101", title: "Dependent module" }]
    })
  })
})

describe("the slim latest-only course file", () => {
  const file = testCourse(
    [{ ...now, faculty: "CSC", indexes: { "10001": [] } }, past("Old")],
    {
      requires: ["SC1002"],
      requiredBy: ["SC2101"],
      titles: { SC2101: "Dependent module" },
      related: [{ code: "SC2101", title: "Dependent module" }]
    }
  )
  const slim = slimCourse(file)

  it("drops the older offerings and keeps what /mods/CODE shows", () => {
    expect(slim).toEqual({
      latest: file.offerings[0],
      otherSemesters: [{ year: "2024", semester: "1" }],
      requires: file.requires,
      requiredBy: file.requiredBy,
      titles: file.titles,
      related: file.related
    })
    expect(latestOfferingFromSlim(slim)).toEqual(latestOffering(file))
  })

  it("finds only the latest offering's own semester", () => {
    expect(offeringFromLatest(slim, "2025", "1")).toBe(slim.latest)
    expect(offeringFromLatest(slim, "2024", "1")).toBeUndefined()
  })
})

describe("the course files", () => {
  it("open on the offering every other list calls the latest", () => {
    const other = latestOfferings().filter(({ code, year, semester }) => {
      const latest = getCourse(code)?.offerings[0]
      return latest?.year !== year || latest.semester !== semester
    })
    expect(other).toEqual([])
  })
})
