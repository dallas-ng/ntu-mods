import { describe, expect, it } from "vitest"

import type { AllModule } from "@/types/mods"
import { SYNONYMS, searchModules } from "@/lib/module-search"

type Module = Pick<AllModule, "code" | "title" | "categories">

const mod = (
  code: string,
  title: string,
  categories: Module["categories"] = ["CORE"]
): Module => ({ code, title, categories })

const codes = (modules: Module[]) => modules.map((module) => module.code)

describe("searchModules", () => {
  it("returns nothing for an empty query", () => {
    expect(searchModules([mod("CZ2001", "Algorithms")], "  ")).toEqual({
      results: [],
      matchedBy: {}
    })
  })

  it("matches short queries on word starts, not substrings", () => {
    const modules = [
      mod("DP2001", "Painting with Oil & Acrylic"),
      mod("ES5006", "Sustainability"),
      mod("SC1315", "Artificial Intelligence"),
      mod("BC3409", "AI in Accounting & Finance")
    ]

    const { results, matchedBy } = searchModules(modules, "ai")

    expect(codes(results)).toEqual(["SC1315", "BC3409"])
    expect(matchedBy.SC1315).toBe("title")
    expect(matchedBy.BC3409).toBe("title")
    expect(matchedBy.DP2001).toBeUndefined()
  })

  it("matches an abbreviation as a whole word", () => {
    const modules = [
      mod("DR3002", "Computer Aided Design II"),
      mod("MA4872", "Aircraft Reliability & Maintainability"),
      mod("MA4891", "AI/ML to Engineering Applications")
    ]

    expect(codes(searchModules(modules, "ai").results)).toEqual(["MA4891"])
    expect(codes(searchModules(modules, "ml").results)).toEqual(["MA4891"])
  })

  it("does not search descriptions for short queries", () => {
    const modules = [mod("CZ1011", "Programming Fundamentals")]
    const descriptions: Record<string, [string, string]> = {
      CZ1011: ["Programming Fundamentals", "Uses AI tools for data analysis"]
    }

    expect(searchModules(modules, "ai", descriptions).results).toEqual([])
  })

  it("finds a module by description only when the search file is loaded", () => {
    const modules = [
      mod("CZ1011", "Programming Fundamentals"),
      mod("CZ2001", "Algorithms")
    ]
    const descriptions: Record<string, [string, string]> = {
      CZ1011: ["Programming Fundamentals", "Uses Python for data analysis"]
    }

    expect(searchModules(modules, "python").results).toEqual([])

    const { results, matchedBy } = searchModules(
      modules,
      "python",
      descriptions
    )
    expect(codes(results)).toEqual(["CZ1011"])
    expect(matchedBy.CZ1011).toBe("description")
  })

  it("keeps code-then-title ranking for code-shaped queries", () => {
    const modules = [
      mod("CZ2001", "Algorithms"),
      mod("CZ2001A", "Algorithms Project"),
      mod("XCZ2001", "Special Topics"),
      mod("AB1234", "CZ2001 in the title"),
      mod("ZZ9999", "Unrelated")
    ]

    expect(codes(searchModules(modules, "cz2001").results)).toEqual([
      "CZ2001",
      "CZ2001A",
      "XCZ2001",
      "AB1234"
    ])
  })

  it("lists a bare code prefix before title matches", () => {
    const modules = [
      mod("AB1000", "SC in the title"),
      mod("SC1003", "Introduction to Computational Thinking"),
      mod("SC2001", "Algorithm Design")
    ]
    const { results, matchedBy } = searchModules(modules, "sc")
    expect(codes(results)).toEqual(["SC1003", "SC2001", "AB1000"])
    expect(matchedBy).toEqual({
      SC1003: "code",
      SC2001: "code",
      AB1000: "title"
    })
  })

  it("reads one-letter and three-letter prefixes as codes", () => {
    const modules = [
      mod("E1102L", "Structural Lab"),
      mod("AAE18F", "Curriculum"),
      mod("SC1003", "Computing")
    ]
    expect(codes(searchModules(modules, "e1102").results)).toEqual(["E1102L"])
    expect(codes(searchModules(modules, "aae18").results)).toEqual(["AAE18F"])
  })

  it("requires every term of a longer query to match, in title or description", () => {
    const modules = [
      mod("CT3202", "Machine Learning Fundamentals"),
      mod("SC4000", "Deep Learning"),
      mod("AB1000", "Marketing")
    ]
    const descriptions: Record<string, [string, string]> = {
      CT3202: ["Machine Learning Fundamentals", "Uses Python and statistics"],
      SC4000: ["Deep Learning", "Covers machine learning methods"]
    }

    const { results, matchedBy } = searchModules(
      modules,
      "machine learning python",
      descriptions
    )

    expect(codes(results)).toEqual(["CT3202"])
    expect(matchedBy.CT3202).toBe("description")
    expect(matchedBy.SC4000).toBeUndefined()
    expect(matchedBy.AB1000).toBeUndefined()
  })

  it("ranks title matches before description matches", () => {
    const modules = [
      mod("CT3202", "Machine Learning Fundamentals"),
      mod("SC4000", "Deep Learning")
    ]
    const descriptions: Record<string, [string, string]> = {
      CT3202: ["Machine Learning Fundamentals", "Covers deep learning"],
      SC4000: ["Deep Learning", "Covers deep learning"]
    }

    const { results, matchedBy } = searchModules(
      modules,
      "deep learning",
      descriptions
    )

    expect(codes(results)).toEqual(["SC4000", "CT3202"])
    expect(matchedBy.SC4000).toBe("title")
    expect(matchedBy.CT3202).toBe("description")
  })

  it("matches a 2-4 letter word on code prefixes", () => {
    const modules = [
      mod("MH1801", "Calculus"),
      mod("MH2810", "Linear Algebra"),
      mod("CZ2001", "Algorithms")
    ]

    const { results, matchedBy } = searchModules(modules, "mh")

    expect(codes(results)).toEqual(["MH1801", "MH2810"])
    expect(matchedBy.MH1801).toBe("code")
  })

  it("ranks code matches before title matches for a short word", () => {
    const modules = [
      mod("DP2001", "Sculpture"),
      mod("SC1001", "Sculpture Studio"),
      mod("AB1000", "Scenic Design")
    ]

    const { results, matchedBy } = searchModules(modules, "sc")

    expect(codes(results)).toEqual(["SC1001", "DP2001", "AB1000"])
    expect(matchedBy.SC1001).toBe("code")
    expect(matchedBy.DP2001).toBe("title")
  })

  it("does not match a title substring for a short word", () => {
    const modules = [
      mod("AB1000", "Finance"),
      mod("CE2001", "Civil Engineering")
    ]

    const { results, matchedBy } = searchModules(modules, "ce")

    expect(codes(results)).toEqual(["CE2001"])
    expect(matchedBy.AB1000).toBeUndefined()
  })

  it("does not treat a five-letter word as a code", () => {
    const modules = [mod("ABCD2001", "Unrelated")]

    expect(codes(searchModules(modules, "abcd").results)).toEqual(["ABCD2001"])
    expect(searchModules(modules, "abcde").results).toEqual([])
  })

  it("expands synonyms for short and long queries", () => {
    const modules = [
      mod("CT3202", "Machine Learning Fundamentals"),
      mod("CS2060", "Communication in the Age of AI")
    ]

    expect(codes(searchModules(modules, "ml").results)).toEqual(["CT3202"])
    expect(codes(searchModules(modules, "comms").results)).toEqual(["CS2060"])
    expect(SYNONYMS.ml).toContain("machine learning")
  })
})
