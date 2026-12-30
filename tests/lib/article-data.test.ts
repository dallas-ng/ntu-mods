import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

import { articleSemester, fillArticle } from "@/lib/server/article-data"
import { parseSem } from "@/lib/semester-terms"
import { getAllModuleMetadata } from "@/lib/server/db/json-source"

const DIR = path.join(process.cwd(), "content/articles")

const fill = (body: string, semester = "2026_1") =>
  fillArticle(`---\nsemester: "${semester}"\n---\n${body}`).split("\n---\n")[1]

const modules = Object.values(getAllModuleMetadata("2026", "1"))

describe("fillArticle", () => {
  it("fills every article, for the current semester and for earlier ones without exams", () => {
    for (const file of readdirSync(DIR)) {
      if (!file.endsWith(".md") || file.startsWith("_")) continue
      const source = readFileSync(path.join(DIR, file), "utf8")
      for (const semester of ["current", "2026_1", "2025_2", "2025_1"])
        expect(
          fillArticle(
            source.replace('semester: "current"', `semester: "${semester}"`),
            file
          )
        ).not.toMatch(/undefined|NaN/)
    }
  })

  it("leaves no list or table empty, as other modules run in Semester 1", () => {
    const empty = readdirSync(DIR)
      .filter((file) => file.endsWith(".md") && !file.startsWith("_"))
      .flatMap((file) => {
        const source = readFileSync(path.join(DIR, file), "utf8")
        if (!source.includes('semester: "current"')) return []
        return ["2026_1", "2025_2"].flatMap((semester) =>
          [
            ...fillArticle(
              source.replace('semester: "current"', `semester: "${semester}"`),
              file
            ).matchAll(/.*:\n+(?=#|No modules in this group)/g)
          ].map(([line]) => `${file} in ${semester}: ${line.trim()}`)
        )
      })
    expect(empty).toEqual([])
  })

  it("shows every recommended module, whether or not it runs", () => {
    for (const file of readdirSync(DIR)) {
      const source = readFileSync(path.join(DIR, file), "utf8")
      const codes = [
        ...source.matchAll(/\{\{(?:pick|table\.picks) ([^}@]+)\}\}/g)
      ].flatMap(([, list]) => list.split(" "))
      if (!codes.length || file.startsWith("_")) continue
      for (const semester of ["2026_1", "2025_2"]) {
        const filled = fillArticle(
          source.replace('semester: "current"', `semester: "${semester}"`),
          file
        )
        for (const code of codes)
          expect(filled, file).toContain(`](/mods/${code})`)
      }
    }
  })

  it("says when a recommended module does not run or is not a BDE", () => {
    expect(fill("{{pick HP1000 HP2400}}")).toBe(
      "[HP1000 Introduction to Psychology](/mods/HP1000), [HP2400 Social Psychology](/mods/HP2400) (not offered in AY2026/27 Semester 1)"
    )
    expect(fill("{{table.picks HP2400}}")).toContain(
      "Social Psychology (not offered in AY2026/27 Semester 1) |"
    )
    expect(fill("{{pick MA0218}}")).toContain(
      "(not a BDE in AY2026/27 Semester 1)"
    )
  })

  it("moves the updated date of a list, but not of an article with picks", () => {
    const updated = (body: string) =>
      /^updated: "(.*)"$/m.exec(
        fillArticle(
          `---\nupdated: "2020-01-01"\nsemester: "2026_2"\n---\n${body}`
        )
      )?.[1]
    expect(updated("{{modules.count bde}}")).not.toBe("2020-01-01")
    expect(updated("{{modules.count bde}} {{pick HP1000}}")).toBe("2020-01-01")
  })

  it("keeps to the last regular semester during a special term", () => {
    const of = (sem: string) => articleSemester(parseSem(sem)).sem
    expect(of("2025_S")).toBe("2025_2")
    expect(of("2026_1")).toBe("2026_1")
  })

  it("counts the modules that pass every filter", () => {
    const count = modules.filter(
      (m) => m.code.startsWith("MA2") && m.au === 3
    ).length
    expect(count).toBeGreaterThan(0)
    expect(fill("{{modules.count prefix:MA level:2 au:3}}")).toBe(String(count))
  })

  it("counts the modules without a school as Others", () => {
    const count = modules.filter((m) => !m.faculty).length
    expect(count).toBeGreaterThan(0)
    expect(fill("{{modules.count school:OTHERS}}")).toBe(String(count))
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

  it.each([
    ["{{module.count}}", "no such placeholder"],
    ["{{table ZZ9999}}", "never been offered"],
    ["{{modules.count sch:EEE}}", "no filter"],
    ["{{modules.count prefix:EEEE}}", '"EEEE" in prefix:EEEE is unknown'],
    ["{{modules.count school:EE}}", '"EE" in school:EE is unknown'],
    ["{{modules.count level:three}}", "not a range"],
    ["{{modules.count @2031_1}}", "no semester"],
    ["{{modules.change}}", "takes a semester"],
    ["{{slots.count type:LECT}}", "no class filter"],
    ["{{semester 2026_1}}", "takes nothing"],
    ["{{schools.largest}}", "takes a number"],
    ["{{pick}}", "takes module codes"],
    ["{{pick prefix:HP}}", "never been offered"],
    ["{{schools.changed grrew previous 2}}", 'takes "grew" or "shrank"'],
    ["{{listed.count @previous}}", "takes no @semester"],
    ["See {{table bde}}", "line of its own"],
    ["| Module |\n| --- |\n{{table bde}}", "line of its own"],
    ["{{table bde}}\n---", "line of its own"],
    ["{{{semester}}}", "unfinished"],
    ["{{semester}", "unfinished"],
    ["{semester}}", "unfinished"]
  ])("fails on %s", (body, message) => {
    expect(() => fill(body)).toThrow(message)
  })

  it("fails on a missing tag, and on frontmatter with nothing to show", () => {
    expect(() => fillArticle("{{semester}}")).toThrow('add "semester"')
    expect(() =>
      fillArticle(
        '---\nsemester: "2020_1"\ndescription: "{{exams.period}}"\n---\n'
      )
    ).toThrow("frontmatter needs")
  })

  it("fails on a link in frontmatter, which shows it as text", () => {
    expect(() =>
      fillArticle('---\nsemester: "2026_1"\ntitle: "{{first bde}}"\n---\n')
    ).toThrow("is a link")
  })

  it("takes a course title with braces in it", () => {
    const [course] = modules
    const { title } = course
    course.title = "Prompts `{{name}}`"
    try {
      expect(fill(`{{table ${course.code}}}`)).toContain("`{{name}}`")
    } finally {
      course.title = title
    }
  })

  it("leaves out what has no change, and says when no module runs", () => {
    expect(fill("while {{schools.changed shrank 2026_1 2}} shrank")).toBe("")
    expect(fill("{{table.schools.changed grew 2026_1 2}}")).toBe("")
    expect(fill("{{table.with-school prefix:MA au:99}}")).toContain(
      "No modules in this group run"
    )
  })

  it("leaves an article without a semester alone", () => {
    expect(fillArticle("# Plain")).toBe("# Plain")
  })
})
