import { describe, expect, it } from "vitest"

import { packModules, unpackModules } from "@/lib/packed-modules"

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
