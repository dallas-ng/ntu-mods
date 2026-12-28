import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

import { SHORT_MONTHS } from "@/lib/format"
import { MODULE_CODE_PATTERN } from "@/lib/module-code"
import { fillArticle } from "@/lib/server/article-data"
import { getModuleSemesters } from "@/lib/server/db/json-source"

/**
 * Articles take course data from `{{ }}` placeholders, so a data update cannot
 * leave an old figure behind. `fillArticle` fails the build on a wrong
 * placeholder. This fails on data typed by hand and on frontmatter limits.
 */

const DIR = path.join(process.cwd(), "content/articles")
const ARTICLES = readdirSync(DIR)
  .filter((file) => file.endsWith(".md") && !file.startsWith("_"))
  .map((file) => {
    const source = readFileSync(path.join(DIR, file), "utf8")
    return { file, source, filled: fillArticle(source, file) }
  })

interface Rule {
  name: string
  pattern: RegExp
  use: string
  /** Articles that may, with why. */
  allow?: Record<string, string>
  catches: string[]
  ignores?: string[]
}

const MONTH = `(?:${SHORT_MONTHS.join("|")})[a-z]*`
const DATED_EXAMPLE = {
  "ntu-chatgpt-claude-module-planning.md":
    "shows one answer an assistant gave on a stated date"
}

const RULES: Rule[] = [
  {
    name: "module tables",
    pattern: new RegExp(`^\\| *\\[?${MODULE_CODE_PATTERN}\\b`),
    use: "{{table CODES}} or {{table prefix:MA level:2}}",
    allow: DATED_EXAMPLE,
    catches: ["| [MA2001](/mods/MA2001) | Mechanics | 3 |", "| AAM18G | x |"]
  },
  {
    name: "counts",
    pattern:
      /(?<![\w/])(?!20\d\d )(?:\d{3,}|\d+,\d{3}) (?:[a-z]+ ){0,2}(?:modules|courses|BDEs?|(?:class )?indexes|class slots|papers|exams|venues)\b/i,
    use: "{{modules.count}}, {{indexes.count}}, {{exams.count}} and so on",
    allow: DATED_EXAMPLE,
    catches: ["403 modules", "all 1,152 NTU modules", "840 BDEs", "625 venues"],
    ignores: ["5 modules", "the 3000-level modules", "2027 for exams"]
  },
  {
    name: "the exam period",
    pattern: new RegExp(
      `(?<!revision and )\\bexams\\b[^.]*\\b\\d{1,2} ${MONTH}(?: \\d{4})? to \\d{1,2} ${MONTH}`,
      "i"
    ),
    use: "{{exams.period}}",
    catches: [
      "exams run **26 April to 6 May 2027**",
      "| Scheduled exams | 23 Nov to 3 Dec 2026 |"
    ],
    ignores: ["| Revision and exams | 19 Apr to 7 May 2027 |"]
  }
]

describe("articles", () => {
  for (const { name, pattern, use, allow = {}, catches, ignores } of RULES)
    it(`take ${name} from the data`, () => {
      for (const text of catches) expect(text).toMatch(pattern)
      for (const text of ignores ?? []) expect(text).not.toMatch(pattern)
      const typed = ARTICLES.flatMap(({ file, source }) =>
        source
          .split("\n")
          .map((line, i) => ({ line, at: `${file}:${i + 1}` }))
          // A screenshot's description says what the screenshot shows.
          .filter(({ line }) => !line.startsWith("!["))
          .filter(({ line }) => !(file in allow) && pattern.test(line))
          .map(({ line, at }) => `${at}: ${line.slice(0, 120)}`)
      )
      expect(typed, `Use ${use}`).toEqual([])
      for (const file of Object.keys(allow))
        expect(
          ARTICLES.find((a) => a.file === file)?.source.split("\n"),
          `${file} no longer needs its exception`
        ).toSatisfy((lines: string[]) => lines.some((l) => pattern.test(l)))
    })

  it("have a semester only when they use it", () => {
    const unused = ARTICLES.filter(
      ({ source }) => /^semester:/m.test(source) && !source.includes("{{")
    )
    expect(unused.map(({ file }) => file)).toEqual([])
  })

  it("link only to modules that have been offered", () => {
    const missing = ARTICLES.flatMap(({ file, filled }) =>
      [...filled.matchAll(/\]\(\/mods\/([^)?#/ ]+)/g)]
        .filter(([, code]) => !getModuleSemesters(code).length)
        .map(([, code]) => `${file}: ${code}`)
    )
    expect(missing).toEqual([])
  })

  it("fit their card and share image once filled", () => {
    const long = ARTICLES.flatMap(({ file, filled }) =>
      Object.entries({ summary: 90, shortTitle: 26 }).flatMap(([key, max]) => {
        const value = new RegExp(`^${key}: *"(.*)"`, "m").exec(filled)?.[1]
        return value && value.length > max ? [`${file}: ${key} > ${max}`] : []
      })
    )
    expect(long).toEqual([])
  })
})
