import { describe, expect, it } from "vitest"

import { packModules, unpackModules } from "@/lib/packed-modules"
import type { AllModule } from "@/types/mods"

import { testModule } from "../fixtures/module"

describe("packModules", () => {
  it("round-trips every field a landing page list reads", () => {
    const modules = [
      testModule({
        code: "LJ9001",
        title: "Japanese Language Level 1",
        faculty: "SOH",
        categories: ["GLOAD", "CORE"],
        noExam: true,
        noPrerequisites: true,
        gradeType: "Pass/Fail"
      }),
      testModule({
        code: "SC1001",
        title: "Data Structures & Algorithms",
        faculty: "",
        categories: [],
        hasExam: true,
        notOfferedAsBde: true
      })
    ]

    expect(unpackModules(packModules(modules))).toEqual(modules)
  })

  // A new field on AllModule fails to compile here until it is added, and then
  // fails the test until it is packed or listed as left out.
  it("leaves out only what no list row reads", () => {
    const everything: Required<AllModule> = {
      ...testModule(),
      faculty: "CSC",
      categories: ["CORE"],
      notAvailableToProgramme: "ACBS",
      notOfferedAsBde: true,
      noExam: true,
      hasExam: true,
      noPrerequisites: true,
      gradeType: "Pass/Fail",
      oneIndex: true
    }
    const [unpacked] = unpackModules(packModules([everything]))
    const leftOut = Object.keys(everything).filter(
      (field) => !(field in unpacked)
    )
    expect(leftOut).toEqual(["notAvailableToProgramme", "oneIndex"])
    const { notAvailableToProgramme: _, oneIndex: __, ...packed } = everything
    expect(unpacked).toEqual(packed)
  })

  it("keeps a title with a separator in it on one row", () => {
    const [module] = unpackModules(
      packModules([testModule({ code: "XX1000", title: "A | B\nC" })])
    )
    expect(module.code).toBe("XX1000")
    expect(module.title).toBe("A / B C")
  })

  it("unpacks an empty list", () => {
    expect(unpackModules(packModules([]))).toEqual([])
  })
})
