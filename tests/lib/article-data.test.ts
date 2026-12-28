import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

import { fillArticle } from "@/lib/server/article-data"
import { getAllModuleMetadata } from "@/lib/server/db/json-source"

const DIR = path.join(process.cwd(), "content/articles")

const fill = (body: string, semester = "2026_1") =>
  fillArticle(`---\nsemester: "${semester}"\n---\n${body}`).split("\n---\n")[1]

const modules = Object.values(getAllModuleMetadata("2026", "1"))

describe("fillArticle", () => {
  it("fills every article, for the current semester and for earlier ones", () => {
    for (const file of readdirSync(DIR)) {
      if (!file.endsWith(".md") || file.startsWith("_")) continue
      const source = readFileSync(path.join(DIR, file), "utf8")
      for (const semester of ["current", "2026_1", "2025_2"])
        expect(
          fillArticle(
            source.replace('semester: "current"', `semester: "${semester}"`),
            file
          )
        ).not.toMatch(/\{\{|undefined|NaN/)
    }
  })

  it("counts the modules that pass every filter", () => {
    const count = modules.filter(
      (m) => m.code.startsWith("MA2") && m.au === 3
    ).length
    expect(count).toBeGreaterThan(0)
    expect(fill("{{modules.count prefix:MA level:2 au:3}}")).toBe(String(count))
  })

  it("reads another semester when asked", () => {
    expect(fill("{{semester @previous}}", "2026_2")).toBe(
      fill("{{semester}}", "2026_1")
    )
    expect(fill("{{semester @last-year}}", "2026_2")).toBe(
      fill("{{semester}}", "2025_2")
    )
  })

  it("lists modules in a table, and the rest under their own heading", () => {
    const [first, ...others] = modules
      .map(({ code }) => code)
      .filter((code) => /^MA\d/.test(code))
      .sort()
    const [top, rest] = fill(
      `{{table ${first}}}\n\n{{table.rest prefix:MA}}`
    ).split("## Other modules")
    expect(top).toContain(`[${first}](/mods/${first})`)
    expect(rest).not.toContain(`[${first}]`)
    for (const code of others) expect(rest).toContain(`[${code}]`)
  })

  it("leaves out a line with nothing to show", () => {
    expect(fill("a\nExams: {{exams.period}}\nb", "2020_1")).toBe("a\nb")
  })

  it("fails on mistakes", () => {
    expect(() => fill("{{module.count}}")).toThrow("no such placeholder")
    expect(() => fill("{{table ZZ9999}}")).toThrow("never been offered")
    expect(() => fill("{{modules.count sch:EEE}}")).toThrow("no filter")
    expect(() => fillArticle("{{semester}}")).toThrow('add "semester"')
  })

  it("leaves an article without a semester alone", () => {
    expect(fillArticle("# Plain")).toBe("# Plain")
  })
})
