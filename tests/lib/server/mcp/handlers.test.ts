import { describe, expect, it, vi } from "vitest"

import { slimCourse } from "@/lib/course-file"
import { MCP_BATCH_MAX_BYTES, MCP_BATCH_MAX_CODES } from "@/lib/mcp/limits"
import { currentSemester, currentYear } from "@/lib/semesters"
import { ToolError } from "@/lib/webmcp/core"

import {
  course,
  exam,
  LATEST,
  modules,
  setup,
  slot,
  vacancyFeed
} from "./fixtures"

describe("list_semesters", () => {
  it("lists the current semester first", () => {
    const { handlers } = setup()
    const result = handlers.list_semesters()
    expect(result.current).toBe(`${currentYear};${currentSemester}`)
    expect(result.semesters[0].code).toBe(result.current)
  })
})

describe("search_modules", () => {
  it("never returns more than 100 rows but counts every match", async () => {
    const { handlers } = setup()
    const result = await handlers.search_modules({
      query: "algebra",
      limit: 5000
    })
    expect(result.total).toBe(150)
    expect(result.shown).toBe(100)
    expect(result.modules).toHaveLength(100)
  })

  it("filters by AU and links to the site", async () => {
    const { handlers } = setup()
    const result = await handlers.search_modules({ au: 4 })
    expect(result.modules.map((m) => m.code)).toEqual(["AB1000"])
    expect(result.modules[0].url).toBe("https://ntumods.com/mods/AB1000")
  })

  it("rejects a long query", async () => {
    const { handlers } = setup()
    await expect(
      handlers.search_modules({ query: "x".repeat(101) })
    ).rejects.toThrow(ToolError)
  })

  it("answers intent questions with labels, topics and the BDE flag", async () => {
    const intentModules = [
      {
        code: "DP2001",
        title: "Digital Photography",
        au: 3,
        faculty: "ADM",
        categories: ["GLOAD"],
        noExam: true,
        noPrerequisites: true,
        isCurrentSemester: true
      },
      {
        code: "DP2002",
        title: "Film Production",
        au: 3,
        faculty: "ADM",
        categories: ["GLOAD"],
        noExam: true,
        notOfferedAsBde: true,
        isCurrentSemester: true
      },
      {
        code: "AB1000",
        title: "Algebra",
        au: 3,
        faculty: "CSC",
        categories: ["CORE"],
        noExam: true,
        isCurrentSemester: true
      }
    ]
    const intentSearch = {
      semester: LATEST,
      modules: {
        DP2001: ["Digital Photography", "A study of film and cinema."],
        DP2002: ["Film Production", "Film making in practice."],
        AB1000: ["Algebra", "Linear algebra."]
      }
    }
    const loadAsset = vi.fn(async (path: string): Promise<unknown> => {
      if (path.endsWith("/modules.json")) return { modules: intentModules }
      if (path.includes("/search/")) return intentSearch
      return null
    })
    const { handlers } = setup({ loadAsset })
    const result = await handlers.search_modules({
      category: "GLOAD",
      noExam: true,
      query: "film"
    })
    expect(result.modules.map((m) => m.code)).toEqual(["DP2001"])
    expect(result.modules[0]).toMatchObject({
      labels: ["noExam", "noPrerequisites"],
      isBde: true
    })
  })

  it("loads the search file only when the query is not code-shaped", async () => {
    const searchPaths: string[] = []
    const loadAsset = vi.fn(async (path: string): Promise<unknown> => {
      if (path.includes("/search/")) {
        searchPaths.push(path)
        return {
          semester: LATEST,
          modules: { AB1000: ["Algebra 0", "Algebra and matrices."] }
        }
      }
      return { modules }
    })
    const { handlers } = setup({ loadAsset })
    await handlers.search_modules({ query: "AB1000" })
    await handlers.search_modules({ query: "cz20" })
    expect(searchPaths).toHaveLength(0)

    const byDescription = await handlers.search_modules({ query: "matrices" })
    expect(byDescription.modules.map((m) => m.code)).toEqual(["AB1000"])
    expect(searchPaths).toHaveLength(1)

    await handlers.search_modules({ query: "film" })
    expect(searchPaths).toHaveLength(1)
  })

  it("loads the search file for a topic even with no query", async () => {
    let searchPaths = 0
    const loadAsset = vi.fn(async (path: string): Promise<unknown> => {
      if (path.includes("/search/")) {
        searchPaths++
        return { semester: LATEST, modules: {} }
      }
      return { modules }
    })
    const { handlers } = setup({ loadAsset })
    await handlers.search_modules({ topic: "film" })
    expect(searchPaths).toBe(1)
  })

  it("degrades to code and title search when descriptions fail to load", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    const loadAsset = vi.fn(async (path: string): Promise<unknown> => {
      if (path.includes("/search/")) throw new Error("search asset down")
      return { modules }
    })
    const { handlers } = setup({ loadAsset })
    const result = await handlers.search_modules({ query: "Algebra 0" })
    expect(result.modules.map((m) => m.code)).toContain("AB1000")
    expect(spy).toHaveBeenCalledWith(
      "[mcp] search descriptions unavailable",
      expect.any(Error)
    )
  })

  it("does not load the current index file without a day or time filter", async () => {
    const indexPaths: string[] = []
    const loadAsset = vi.fn(async (path: string): Promise<unknown> => {
      if (path.includes("/indexes/")) {
        indexPaths.push(path)
        return {}
      }
      return { modules }
    })
    const { handlers } = setup({ loadAsset })
    await handlers.search_modules({})
    expect(indexPaths).toHaveLength(0)
  })

  it.each([
    ["allowedDays", { allowedDays: [1] }],
    ["timeStart", { timeStart: "0900" }],
    ["timeEnd", { timeEnd: "1700" }]
  ])("loads the current index file for %s", async (_, filter) => {
    const indexPaths: string[] = []
    const loadAsset = vi.fn(async (path: string): Promise<unknown> => {
      if (path.includes("/indexes/")) {
        indexPaths.push(path)
        return {}
      }
      return { modules }
    })
    const { handlers } = setup({ loadAsset })
    await handlers.search_modules(filter)
    expect(indexPaths).toEqual([`/data/api/indexes/${LATEST}.json`])
  })

  it("fails when a schedule filter needs an unavailable index file", async () => {
    const loadAsset = vi.fn(async (path: string): Promise<unknown> => {
      if (path.endsWith("/modules.json")) return { modules }
      return null
    })
    const { handlers } = setup({ loadAsset })
    await expect(handlers.search_modules({ allowedDays: [1] })).rejects.toThrow(
      "The class index list is unavailable."
    )
  })

  it("combines day and time filters on one index, keeps TBA slots and excludes modules without indexes", async () => {
    const scheduleModules = [
      {
        code: "S1001",
        title: "Mon morning",
        au: 3,
        faculty: "CSC",
        categories: ["CORE"],
        isCurrentSemester: true
      },
      {
        code: "S1002",
        title: "Mon afternoon",
        au: 3,
        faculty: "CSC",
        categories: ["CORE"],
        isCurrentSemester: true
      },
      {
        code: "S1003",
        title: "Split days",
        au: 3,
        faculty: "CSC",
        categories: ["CORE"],
        isCurrentSemester: true
      },
      {
        code: "S1004",
        title: "Online TBA",
        au: 3,
        faculty: "CSC",
        categories: ["CORE"],
        isCurrentSemester: true
      },
      {
        code: "S1005",
        title: "No indexes",
        au: 3,
        faculty: "CSC",
        categories: ["CORE"],
        isCurrentSemester: true
      },
      {
        code: "S1006",
        title: "Past semester",
        au: 3,
        faculty: "CSC",
        categories: ["CORE"],
        isCurrentSemester: false
      }
    ]
    const scheduleIndexes = {
      S1001: { "1": [slot({ day: 1, time: "0900-1000" })] },
      S1002: { "1": [slot({ day: 1, time: "1400-1500" })] },
      S1003: {
        "1": [slot({ day: 1, time: "1400-1500" })],
        "2": [slot({ day: 2, time: "0900-1000" })]
      },
      S1004: { "1": [slot({ day: 0, time: "" })] },
      S1006: { "1": [slot({ day: 1, time: "0900-1000" })] }
    }
    const loadAsset = vi.fn(async (path: string): Promise<unknown> => {
      if (path.includes("/indexes/")) return scheduleIndexes
      if (path.endsWith("/modules.json")) return { modules: scheduleModules }
      return null
    })
    const { handlers } = setup({ loadAsset })
    const result = await handlers.search_modules({
      allowedDays: [1],
      timeStart: "0900",
      timeEnd: "1000",
      currentSemesterOnly: false
    })
    expect(result.modules.map((m) => m.code)).toEqual(["S1001", "S1004"])
  })
})

describe("get_module", () => {
  it("returns the REST record shape", async () => {
    const { handlers } = setup()
    expect(await handlers.get_module({ code: "ab1000" })).toMatchObject({
      code: "AB1000",
      title: "Algebra AB1000",
      au: 3,
      latestOffering: { indexCount: 2 },
      url: "https://ntumods.com/mods/AB1000"
    })
  })

  it("returns a structured not-found result for an unknown module code", async () => {
    const { handlers } = setup()
    expect(await handlers.get_module({ code: "ZZ9999" })).toEqual({
      code: "ZZ9999",
      found: false,
      note: "No module ZZ9999 exists in the NTU data. Use search_modules to find related codes."
    })
  })

  it("reads the slim latest file when available without the full course file", async () => {
    const readLatestCourse = vi.fn(async (code: string) =>
      code === "AB1000"
        ? slimCourse(
            course(code, {
              "10001": [slot()],
              "10002": [slot({ day: 3 })]
            })
          )
        : null
    )
    const readCourse = vi.fn(async () => null)
    const { handlers } = setup({ readLatestCourse, readCourse })
    expect(await handlers.get_module({ code: "AB1000" })).toMatchObject({
      code: "AB1000",
      latestOffering: { indexCount: 2 }
    })
    expect(readLatestCourse).toHaveBeenCalledWith("AB1000")
    expect(readCourse).not.toHaveBeenCalled()
    expect(await handlers.get_module({ code: "ZZ9999" })).toMatchObject({
      code: "ZZ9999",
      found: false
    })
  })

  it("retries a failed slim read once", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    let calls = 0
    const readLatestCourse = vi.fn(async (code: string) => {
      if (++calls === 1) throw new Error("transient")
      return slimCourse(course(code))
    })
    const { handlers } = setup({ readLatestCourse })
    expect(await handlers.get_module({ code: "AB1000" })).toMatchObject({
      code: "AB1000"
    })
    expect(readLatestCourse).toHaveBeenCalledTimes(2)
    error.mockRestore()
  })

  it("retries a failed read once and turns persistent failures into ToolError", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    let calls = 0
    const flaky = vi.fn(async (code: string) => {
      if (++calls === 1) throw new Error("transient")
      return course(code)
    })
    const { handlers: ok } = setup({ readCourse: flaky })
    expect(await ok.get_module({ code: "AB1000" })).toMatchObject({
      code: "AB1000"
    })
    expect(flaky).toHaveBeenCalledTimes(2)

    const down = vi.fn(async () => {
      throw new Error("down")
    })
    const { handlers: fail } = setup({ readCourse: down })
    await expect(fail.get_module({ code: "AB1000" })).rejects.toThrow(
      /unavailable/
    )
    expect(down).toHaveBeenCalledTimes(2)
  })
})

describe("get_module_indexes", () => {
  it("returns the current semester from the course's own file and nothing else", async () => {
    const { deps, handlers } = setup()
    const first = (await handlers.get_module_indexes({ code: "AB1000" })) as {
      indexCount: number
      indexes: { slots: { day?: string; venue?: string }[] }[]
    }
    expect(first.indexCount).toBe(2)
    expect(first.indexes[0].slots[0]).toMatchObject({
      day: "Tue",
      venue: "LT1"
    })
    expect(deps.readCourse).toHaveBeenCalledTimes(1)
    expect(deps.loadAsset).not.toHaveBeenCalled()
  })

  it("reads current-semester indexes from the slim file when available", async () => {
    const readLatestCourse = vi.fn(async (code: string) =>
      code === "AB1000"
        ? slimCourse(
            course(code, {
              "10001": [slot()],
              "10002": [slot({ day: 3 })]
            })
          )
        : null
    )
    const readCourse = vi.fn(async () => null)
    const { handlers } = setup({ readLatestCourse, readCourse })
    const result = (await handlers.get_module_indexes({
      code: "AB1000"
    })) as { indexCount: number }
    expect(result.indexCount).toBe(2)
    expect(readLatestCourse).toHaveBeenCalledWith("AB1000")
    expect(readCourse).not.toHaveBeenCalled()
  })

  it("reads a historical offering from the full course file", async () => {
    const readLatestCourse = vi.fn(async (code: string) =>
      slimCourse(course(code))
    )
    const { deps, handlers } = setup({ readLatestCourse })
    const result = (await handlers.get_module_indexes({
      code: "AB1000",
      year: "2025",
      semester: "1"
    })) as { indexes: { index: string }[] }
    expect(result.indexes[0].index).toBe("20001")
    expect(deps.readCourse).toHaveBeenCalledWith("AB1000")
    expect(readLatestCourse).not.toHaveBeenCalled()
  })

  it("returns indexes for the requested historical offering", async () => {
    const { handlers } = setup()
    const result = (await handlers.get_module_indexes({
      code: "AB1000",
      year: "2025",
      semester: "1"
    })) as { indexes: { index: string }[] }
    expect(result.indexes[0].index).toBe("20001")
  })

  it("rejects an unknown semester", async () => {
    const { handlers } = setup()
    await expect(
      handlers.get_module_indexes({
        code: "AB1000",
        year: "2026",
        semester: "9"
      })
    ).rejects.toThrow(ToolError)
  })

  it("returns a structured not-offered result for an unknown module code", async () => {
    const { handlers } = setup()
    expect(await handlers.get_module_indexes({ code: "ZZ9999" })).toEqual({
      code: "ZZ9999",
      semester: LATEST.replace("_", ";"),
      offered: false,
      indexCount: 0,
      indexes: [],
      note: "No module ZZ9999 exists in the NTU data. Use search_modules to find related codes."
    })
  })

  it("says a module with no indexes is offered, and where to look", async () => {
    const { handlers } = setup()
    expect(await handlers.get_module_indexes({ code: "AB1001" })).toEqual({
      code: "AB1001",
      semester: LATEST.replace("_", ";"),
      offered: true,
      indexCount: 0,
      indexes: [],
      note: `AB1001 is offered in ${LATEST.replace("_", ";")}, but no class times are listed. get_vacancies shows any index NTU has open now.`
    })
  })

  it("returns a structured not-offered result for another semester", async () => {
    const { handlers } = setup()
    expect(
      await handlers.get_module_indexes({
        code: "AB1001",
        year: "2021",
        semester: "1"
      })
    ).toMatchObject({
      offered: false,
      indexes: [],
      note: "AB1001 has no indexes in 2021;1."
    })
  })

  it("omits the get_vacancies hint for a past semester with no class times", async () => {
    const { handlers } = setup()
    expect(
      await handlers.get_module_indexes({
        code: "AB1001",
        year: "2025",
        semester: "1"
      })
    ).toEqual({
      code: "AB1001",
      semester: "2025;1",
      offered: true,
      indexCount: 0,
      indexes: [],
      note: "AB1001 is offered in 2025;1, but no class times are listed."
    })
  })

  it("accepts batch codes, dedupes them, and reports bad entries without failing the rest", async () => {
    const { handlers } = setup()
    const result = await handlers.get_module_indexes({
      codes: ["ab1000", "AB1000", "AB1001", "!!", "ZZ9999"]
    })
    if (!("results" in result)) throw new Error("expected batch results")
    expect(result.results.map((r) => r.code)).toEqual([
      "AB1000",
      "AB1001",
      "!!",
      "ZZ9999"
    ])
    expect(result.results[0]).toMatchObject({
      code: "AB1000",
      offered: true,
      indexCount: 2
    })
    expect(result.results[1]).toMatchObject({
      code: "AB1001",
      offered: true,
      indexCount: 0
    })
    expect(result.results[2]).toEqual({
      code: "!!",
      error: '"!!" is not a valid module code.',
      errorCode: "invalid_code"
    })
    expect(result.omitted).toBeUndefined()
  })

  it("rejects both code and codes, neither, or an oversized batch", async () => {
    const { handlers } = setup()
    await expect(
      handlers.get_module_indexes({ code: "AB1000", codes: ["AB1000"] })
    ).rejects.toThrow("Pass either code or codes, not both.")
    await expect(handlers.get_module_indexes({})).rejects.toThrow(
      "Pass code (one module) or codes (a list)."
    )
    await expect(
      handlers.get_module_indexes({
        codes: Array(MCP_BATCH_MAX_CODES + 1).fill("AB1000")
      })
    ).rejects.toThrow(/1 to 20/)
  })
})

describe("get_module_indexes includeVacancies", () => {
  it("does not read vacancies unless includeVacancies is true", async () => {
    const readVacancies = vi.fn(async () => vacancyFeed)
    const readVacanciesBatch = vi.fn(async () => vacancyFeed)
    const { handlers } = setup({ readVacancies, readVacanciesBatch })
    const single = await handlers.get_module_indexes({ code: "AB1000" })
    expect(single).not.toHaveProperty("vacancies")
    await handlers.get_module_indexes({ codes: ["AB1000", "AB1001"] })
    expect(readVacancies).not.toHaveBeenCalled()
    expect(readVacanciesBatch).not.toHaveBeenCalled()
  })

  it("attaches per-index vacancy counts when the semester matches, for single and batch", async () => {
    const readVacanciesBatch = vi.fn(async () => vacancyFeed)
    const { handlers } = setup({ readVacanciesBatch })
    const single = (await handlers.get_module_indexes({
      code: "AB1000",
      includeVacancies: true
    })) as {
      vacancies?: {
        available: boolean
        updatedAt: string | null
        refresh: string
        indexes: { index: string; vacancies: number; waitlist: number }[]
      }
    }
    expect(single.vacancies).toEqual({
      available: true,
      updatedAt: new Date(1_790_000_000_000).toISOString(),
      refresh: expect.stringContaining("STARS has the final say"),
      indexes: [{ index: "10001", vacancies: 22, waitlist: 0 }]
    })
    expect(readVacanciesBatch).toHaveBeenCalledWith(["AB1000"])

    readVacanciesBatch.mockClear()
    const batch = await handlers.get_module_indexes({
      codes: ["AB1000", "AB1001", "!!"],
      includeVacancies: true
    })
    if (!("results" in batch)) throw new Error("expected batch results")
    expect(readVacanciesBatch).toHaveBeenCalledTimes(1)
    expect(readVacanciesBatch).toHaveBeenCalledWith(["AB1000", "AB1001"])
    expect(batch.results[0]).toMatchObject({
      code: "AB1000",
      vacancies: {
        available: true,
        refresh: expect.stringContaining("STARS has the final say"),
        indexes: [{ index: "10001", vacancies: 22, waitlist: 0 }]
      }
    })
    expect(batch.results[1]).toMatchObject({
      code: "AB1001",
      vacancies: {
        available: false,
        updatedAt: null,
        indexes: []
      }
    })
    expect(batch.results[2]).toEqual({
      code: "!!",
      error: '"!!" is not a valid module code.',
      errorCode: "invalid_code"
    })
  })

  it("refuses to attach vacancy numbers for a different semester", async () => {
    const { handlers } = setup()
    const result = (await handlers.get_module_indexes({
      code: "AB1000",
      year: "2025",
      semester: "1",
      includeVacancies: true
    })) as { vacancies?: unknown; vacanciesNote?: string; indexes: unknown[] }
    expect(result.vacancies).toBeNull()
    expect(result.vacanciesNote).toMatch(/last-swept semester/)
    expect(result.vacanciesNote).toContain("2025;1")
    expect(result.indexes).toHaveLength(1)
  })

  it("explains when no vacancy sweep has run yet", async () => {
    const { handlers } = setup({
      readVacancies: vi.fn(async () => ({
        ...vacancyFeed,
        semester: null,
        courses: {}
      }))
    })
    const result = (await handlers.get_module_indexes({
      code: "AB1000",
      includeVacancies: true
    })) as { vacancies?: unknown; vacanciesNote?: string }
    expect(result.vacancies).toBeNull()
    expect(result.vacanciesNote).toMatch(/no sweep has run yet/)
  })

  it("keeps class times with a note when vacancy reading fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const readVacanciesBatch = vi.fn(async () => {
      throw new Error("D1 down")
    })
    const { handlers } = setup({ readVacanciesBatch })
    const single = (await handlers.get_module_indexes({
      code: "AB1000",
      includeVacancies: true
    })) as {
      offered: boolean
      indexCount: number
      vacancies?: unknown
      vacanciesNote?: string
    }
    expect(single).toMatchObject({
      code: "AB1000",
      offered: true,
      indexCount: 2,
      vacancies: null,
      vacanciesNote:
        "Vacancy data is temporarily unavailable; class times are still shown."
    })

    const batch = await handlers.get_module_indexes({
      codes: ["AB1000", "!!"],
      includeVacancies: true
    })
    if (!("results" in batch)) throw new Error("expected batch results")
    expect(batch.results[0]).toMatchObject({
      code: "AB1000",
      offered: true,
      vacancies: null,
      vacanciesNote:
        "Vacancy data is temporarily unavailable; class times are still shown."
    })
    expect(batch.results[1]).toMatchObject({
      code: "!!",
      errorCode: "invalid_code"
    })
    error.mockRestore()
  })
})

describe("plan_timetable", () => {
  it("plans the current semester from the slim file", async () => {
    const readLatestCourse = vi.fn(async (code: string) =>
      code === "AB1000" ? slimCourse(course(code, { "10001": [slot()] })) : null
    )
    const { deps, handlers } = setup({ readLatestCourse })
    const result = await handlers.plan_timetable({
      modules: [{ code: "AB1000" }]
    })
    expect(result).toMatchObject({
      semester: LATEST.replace("_", ";"),
      found: 1
    })
    expect(readLatestCourse).toHaveBeenCalledWith("AB1000")
    expect(deps.readCourse).not.toHaveBeenCalled()
  })
})

describe("get_vacancies", () => {
  it("returns one module's index vacancies with the refresh note", async () => {
    const { handlers } = setup()
    expect(await handlers.get_vacancies({ code: "ab1000" })).toEqual({
      code: "AB1000",
      semester: LATEST.replace("_", ";"),
      available: true,
      updatedAt: new Date(1_790_000_000_000).toISOString(),
      refresh: expect.stringContaining("STARS has the final say"),
      indexes: [{ index: "10001", vacancies: 22, waitlist: 0 }]
    })
  })

  it("returns a structured unavailable result when the feed has no data for the code", async () => {
    const { handlers } = setup()
    expect(await handlers.get_vacancies({ code: "AB1001" })).toEqual({
      code: "AB1001",
      semester: LATEST.replace("_", ";"),
      available: false,
      updatedAt: null,
      refresh: expect.stringContaining("STARS has the final say"),
      indexes: [],
      note: `AB1001 has no vacancy data for ${LATEST.replace("_", ";")}.`
    })
  })

  it("returns a structured unavailable result before the first sweep", async () => {
    const { handlers } = setup({
      readVacancies: vi.fn(async () => ({
        ...vacancyFeed,
        semester: null,
        courses: {}
      }))
    })
    expect(await handlers.get_vacancies({ code: "AB1000" })).toEqual({
      code: "AB1000",
      semester: null,
      available: false,
      updatedAt: null,
      refresh: expect.stringContaining("STARS has the final say"),
      indexes: [],
      note: "No vacancy data is currently available."
    })
  })

  it("turns a persistent vacancy read failure into a tool error after one retry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const read = vi.fn(async (): Promise<typeof vacancyFeed> => {
      throw new Error("D1 down")
    })
    const { handlers } = setup({ readVacancies: read })
    await expect(handlers.get_vacancies({ code: "AB1000" })).rejects.toThrow(
      /unavailable/
    )
    expect(read).toHaveBeenCalledTimes(2)
  })

  it("returns batch results with per-code errors in one call", async () => {
    const readVacanciesBatch = vi.fn(async () => vacancyFeed)
    const { handlers } = setup({ readVacanciesBatch })
    const result = await handlers.get_vacancies({
      codes: ["ab1000", "AB1001", "!!"]
    })
    if (!("results" in result)) throw new Error("expected batch results")
    expect(readVacanciesBatch).toHaveBeenCalledWith(["AB1000", "AB1001"])
    expect(result.results[0]).toMatchObject({
      code: "AB1000",
      semester: LATEST.replace("_", ";"),
      available: true,
      indexes: [{ index: "10001", vacancies: 22, waitlist: 0 }]
    })
    expect(result.results[1]).toMatchObject({
      code: "AB1001",
      available: false,
      updatedAt: null
    })
    expect(result.results[2]).toEqual({
      code: "!!",
      error: '"!!" is not a valid module code.',
      errorCode: "invalid_code"
    })
  })

  it("falls back to per-code reads when no batch reader is provided", async () => {
    const { deps, handlers } = setup()
    const result = await handlers.get_vacancies({
      codes: ["AB1000", "AB1001"]
    })
    if (!("results" in result)) throw new Error("expected batch results")
    expect(deps.readVacancies).toHaveBeenCalledTimes(2)
    expect(
      result.results.map((r) => ("available" in r ? r.available : null))
    ).toEqual([true, false])
  })
})

describe("get_exam and list_exams", () => {
  it("returns an exam with a note that venues are not published", async () => {
    const { handlers } = setup()
    expect(await handlers.get_exam({ code: "ab1000" })).toMatchObject({
      code: "AB1000",
      semester: LATEST.replace("_", ";"),
      hasExam: true,
      date: "23 November 2026",
      venue: "not published in this data"
    })
  })

  it("returns a structured no-exam result when a module has no exam", async () => {
    const { handlers } = setup()
    expect(await handlers.get_exam({ code: "AB1002" })).toEqual({
      code: "AB1002",
      semester: LATEST.replace("_", ";"),
      hasExam: false,
      venue: "not published in this data",
      note: `AB1002 has no exam listed for ${LATEST.replace("_", ";")}.`
    })
  })

  it("matches an ISO date against the written exam date", async () => {
    const { handlers } = setup()
    const result = await handlers.list_exams({ date: "2026-11-24" })
    expect(result.exams.map((e) => e.key)).toEqual(["AB1001"])
  })

  it("filters by text and caps the limit at 200", async () => {
    const big = Object.fromEntries(
      Array.from({ length: 300 }, (_, i) => [
        `E${i}`,
        exam(`E${i}`, "1 May 2026")
      ])
    )
    const { handlers } = setup({
      loadAsset: vi.fn(async () => big)
    })
    const result = await handlers.list_exams({ limit: 9999 })
    expect(result).toMatchObject({ total: 300, shown: 200 })
    expect(result.exams).toHaveLength(200)
  })

  it("treats a semester with no exam file as empty", async () => {
    const { handlers } = setup()
    const result = await handlers.list_exams({ year: "2025", semester: "1" })
    expect(result).toMatchObject({ total: 0, exams: [] })
  })

  it("returns exam batch results with per-code errors", async () => {
    const { handlers } = setup()
    const result = await handlers.get_exam({
      codes: ["ab1000", "AB1002", "!!"]
    })
    if (!("results" in result)) throw new Error("expected batch results")
    expect(result.results[0]).toMatchObject({
      code: "AB1000",
      hasExam: true,
      date: "23 November 2026"
    })
    expect(result.results[1]).toEqual({
      code: "AB1002",
      semester: LATEST.replace("_", ";"),
      hasExam: false,
      venue: "not published in this data",
      note: `AB1002 has no exam listed for ${LATEST.replace("_", ";")}.`
    })
    expect(result.results[2]).toEqual({
      code: "!!",
      error: '"!!" is not a valid module code.',
      errorCode: "invalid_code"
    })
  })

  it("caps batch results to the byte budget and lists omitted codes", async () => {
    const codes = Array.from(
      { length: MCP_BATCH_MAX_CODES },
      (_, i) => `AB${1000 + i}`
    )
    const big = Object.fromEntries(
      codes.map((code) => [
        code,
        { ...exam(code, "23 November 2026"), name: "X".repeat(12_000) }
      ])
    )
    const { handlers } = setup({ loadAsset: vi.fn(async () => big) })
    const result = await handlers.get_exam({ codes })
    if (!("results" in result)) throw new Error("expected batch results")
    expect(result.results.length).toBeGreaterThan(0)
    expect(result.results.length).toBeLessThan(codes.length)
    expect(result.results[0].code).toBe("AB1000")
    expect(result.omitted).toEqual(codes.slice(result.results.length))
    expect(result.note).toMatch(/128 KB/)
    expect(
      new TextEncoder().encode(JSON.stringify(result)).length
    ).toBeLessThanOrEqual(MCP_BATCH_MAX_BYTES)
  })

  it("always keeps the first batch item even when it alone exceeds the budget", async () => {
    const big = {
      AB1000: {
        ...exam("AB1000", "23 November 2026"),
        name: "X".repeat(MCP_BATCH_MAX_BYTES + 1000)
      },
      AB1001: exam("AB1001", "24 November 2026")
    }
    const { handlers } = setup({ loadAsset: vi.fn(async () => big) })
    const result = await handlers.get_exam({ codes: ["AB1000", "AB1001"] })
    if (!("results" in result)) throw new Error("expected batch results")
    expect(result.results.map((r) => r.code)).toEqual(["AB1000"])
    expect(result.omitted).toEqual(["AB1001"])
    expect(result.note).toBeTruthy()
  })
})

describe("file memoisation", () => {
  it("retries after a failed load instead of remembering the failure", async () => {
    let calls = 0
    const { handlers } = setup({
      loadAsset: vi.fn(async () => {
        if (++calls === 1) throw new Error("network")
        return { modules }
      })
    })
    await expect(handlers.search_modules({})).rejects.toThrow("network")
    expect((await handlers.search_modules({})).total).toBe(150)
  })

  it("does not permanently memoise null for required assets", async () => {
    let calls = 0
    const { handlers } = setup({
      loadAsset: vi.fn(async (path: string): Promise<unknown> => {
        if (path === "/data/api/modules.json") {
          if (++calls === 1) return null
          return { modules }
        }
        return null
      })
    })
    await expect(handlers.search_modules({})).rejects.toThrow(ToolError)
    expect((await handlers.search_modules({})).total).toBe(150)
    expect(calls).toBe(2)
  })
})
