import { describe, expect, it } from "vitest"

import { toModuleJson } from "@/lib/module-json"
import { buildOpenApi } from "@/lib/openapi"
import { currentSemester, currentYear } from "@/lib/semesters"
import type { ModuleFullSnapshot } from "@/lib/server/edge/get-module-snapshot"

import { PAST, UPCOMING } from "../fixtures/module"

const CURRENT = { year: currentYear, semester: currentSemester }

const snapshot = (over: Partial<ModuleFullSnapshot> = {}) =>
  ({
    moduleData: { code: "SC1003", title: "Intro to CS", au: "3.0" },
    indexes: { "10001": [], "10002": [] },
    exam: null,
    ...CURRENT,
    latest: CURRENT,
    otherSemesters: [{ year: "2025", semester: "1" }],
    prereqNode: null,
    prereqGraph: {},
    related: [],
    knownCodes: [],
    ...over
  }) as unknown as ModuleFullSnapshot

describe("toModuleJson", () => {
  it("returns the public record shape", () => {
    expect(toModuleJson(snapshot())).toEqual({
      code: "SC1003",
      title: "Intro to CS",
      au: 3,
      description: null,
      gradeType: null,
      school: null,
      categories: [],
      isBde: false,
      prerequisites: [],
      requires: [],
      requiredBy: [],
      mutuallyExclusiveWith: [],
      restrictions: {
        notAvailableToProgramme: null,
        notAvailableToAllProgrammeWith: null,
        notAvailableAsCore: null,
        notAvailableAsPe: null,
        notAvailableAsBdeUe: null
      },
      latestOffering: {
        ...CURRENT,
        isCurrentSemester: true,
        indexCount: 2
      },
      otherSemesters: [{ year: "2025", semester: "1" }],
      exam: null,
      url: "https://ntumods.com/mods/SC1003"
    })
  })

  it("has the fields the public API document lists", () => {
    const { Module } = buildOpenApi({
      indexSemester: "2026_2",
      examSemester: "2026_2"
    }).components.schemas
    const names = (value: object) => Object.keys(value).sort()
    const module = toModuleJson(snapshot())
    expect(names(module)).toEqual(names(Module.properties))
    for (const part of ["restrictions", "latestOffering"] as const) {
      expect(names(module[part])).toEqual(
        names(Module.properties[part].properties)
      )
    }
  })

  it.each([PAST, UPCOMING])(
    "says a module last or next offered in %j does not run now",
    (offering) => {
      expect(toModuleJson(snapshot(offering)).latestOffering).toMatchObject({
        ...offering,
        isCurrentSemester: false
      })
    }
  )

  it("keeps NTU's GLOAD tag and says separately whether it is a BDE", () => {
    const bde = (notOfferedAsBde?: string) =>
      toModuleJson(
        snapshot({
          moduleData: {
            code: "AB5601",
            title: "Leading Team Performance",
            au: "3.0",
            categories: ["CORE", "GLOAD"],
            ...(notOfferedAsBde && { notOfferedAsBde })
          } as ModuleFullSnapshot["moduleData"]
        })
      )
    expect(bde()).toMatchObject({ isBde: true })
    expect(bde("true")).toMatchObject({
      categories: ["CORE", "GLOAD"],
      isBde: false
    })
  })

  it("passes prerequisite graph edges, school and restrictions through", () => {
    const json = toModuleJson(
      snapshot({
        moduleData: {
          code: "SC2001",
          title: "Algorithms",
          au: "4.0",
          searchKeys: [],
          faculty: "CSC",
          categories: ["CORE"],
          prerequisite: [["SC1003", "SC1004"]],
          notAvailableAsPeToProgramme: "CS"
        } as ModuleFullSnapshot["moduleData"],
        prereqNode: {
          title: "Algorithms",
          requires: ["SC1003"],
          requiredBy: []
        }
      })
    )
    expect(json).toMatchObject({
      au: 4,
      school: "CSC",
      categories: ["CORE"],
      prerequisites: [["SC1003", "SC1004"]],
      requires: ["SC1003"],
      restrictions: { notAvailableAsPe: "CS" }
    })
  })
})
