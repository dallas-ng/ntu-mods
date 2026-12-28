import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { satteri } from "@astrojs/markdown-satteri"
// @ts-expect-error jsdom ships no types. Its vitest environment breaks Shiki.
import { JSDOM } from "jsdom"
import { describe, expect, it } from "vitest"

import { SHORT_MONTHS } from "@/lib/format"
import { markdownTable } from "@/lib/markdown/format"
import { MODULE_CODE_PATTERN } from "@/lib/module-code"
import { fillArticle } from "@/lib/server/article-data"
import { getModuleSemesters } from "@/lib/server/db/json-source"

/**
 * Articles take course data from `{{ }}` placeholders, so a data update cannot
 * leave an old figure behind. `fillArticle` fails the build on a wrong
 * placeholder. The schema in content.config.ts checks the frontmatter. This
 * fails on data typed by hand and on Markdown that would show up broken.
 */

const renderer = satteri().createRenderer({})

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

const TABLE = "| A | B |\n| --- | --- |"

/** Markdown left in the text, because something in it was not closed. */
const LEFTOVER =
  /\*\*|__|`|\]\s?[[(]|(?<![\w*])\*\w|(?<!\w)_\w|^\s*\||\| ?-{3}/m

/** The Markdown outside code blocks, and whether the last block is closed. */
function splitCode(body: string) {
  let fence = ""
  const text = body.split("\n").filter((line) => {
    const [, mark = "", rest = ""] =
      /^(?:\s*>)*\s*(`{3,}(?!.*`)|~{3,})(.*)$/.exec(line) ?? []
    if (!fence) {
      fence = mark
      return !mark
    }
    if (mark.startsWith(fence) && !rest.trim()) fence = ""
    return false
  })
  return { text, closed: !fence }
}

/** Rendered as the site renders it, what a reader would see broken. */
async function markdownProblems(filled: string): Promise<string[]> {
  const body = filled.replace(/^---\n[\s\S]*?\n---\n/, "")
  const problems: string[] = []

  // An escaped character is meant to show, as in a course title. In code, a
  // backslash is only a backslash.
  const shown = body.replace(/(`+)[^`]+\1|\\[^a-z\d\s|]/gi, (match) =>
    match.startsWith("`") ? match : ""
  )
  const { code } = await (await renderer).render(shown)
  const page: DocumentFragment = JSDOM.fragment(code)

  const headings = new Set([...page.querySelectorAll("[id]")].map((e) => e.id))
  for (const link of page.querySelectorAll("a")) {
    const href = link.getAttribute("href")
    if (!href) problems.push(`empty link: ${link.textContent}`)
    else if (href.startsWith("#") && !headings.has(href.slice(1)))
      problems.push(`no heading for ${href}`)
  }
  for (const image of page.querySelectorAll("img")) {
    const src = image.getAttribute("src") ?? ""
    if (!image.getAttribute("alt")) problems.push(`no description: ${src}`)
    if (src.startsWith("/") && !existsSync(path.join("public", src)))
      problems.push(`no such image: ${src}`)
  }

  for (const block of page.querySelectorAll("pre, code")) block.remove()
  for (const block of page.querySelectorAll(
    "p, li, td, th, h1, h2, h3, h4, h5, h6"
  )) {
    const text = block.textContent ?? ""
    if (LEFTOVER.test(text)) problems.push(`not closed: ${text.slice(0, 80)}`)
  }

  // An unclosed block or a wrong row still renders, with the text lost.
  const { text, closed } = splitCode(body)
  if (!closed) problems.push("a code block is not closed")
  let columns = 0
  for (const line of text) {
    const prose = line.replace(/(`+).*?\1/g, "")
    if (/<(!--|\/?[a-z](?!ttps?:))/i.test(prose))
      problems.push(`HTML: ${line.slice(0, 80)}`)
    if (/^#{1,6}[^#\s]/.test(line))
      problems.push(`a heading needs a space: ${line.slice(0, 80)}`)
    const row = /^\|(.*)\|\s*$/.exec(line)?.[1]
    if (row === undefined && /(?<!\\)\|/.test(prose))
      problems.push(`a row needs a | at each end: ${line.slice(0, 80)}`)
    const cells = row?.split(/(?<!\\)\|/).length ?? 0
    if (cells && columns && cells !== columns)
      problems.push(`${cells} cells, not ${columns}: ${line.slice(0, 80)}`)
    columns = cells && (columns || cells)
  }
  return problems
}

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

  it("have an updated date for data updates to move", () => {
    const undated = ARTICLES.filter(
      ({ source }) => /^semester:/m.test(source) && !/^updated:/m.test(source)
    )
    expect(undated.map(({ file }) => file)).toEqual([])
  })

  it("link only to modules that have been offered", () => {
    const missing = ARTICLES.flatMap(({ file, filled }) =>
      [...filled.matchAll(/\]\(\/mods\/([^)?#/ ]+)/g)]
        .filter(([, code]) => !getModuleSemesters(code).length)
        .map(([, code]) => `${file}: ${code}`)
    )
    expect(missing).toEqual([])
  })

  it("are well-formed Markdown", async () => {
    const problems = await Promise.all(
      ARTICLES.map(async ({ file, filled }) =>
        (await markdownProblems(filled)).map((p) => `${file}: ${p}`)
      )
    )
    expect(problems.flat()).toEqual([])
  })

  it.each([
    ["an unclosed code block", "```\ncode", "code block"],
    ["an unclosed ~~~ block", "~~~\ncode\n\n## Lost", "code block"],
    ["unclosed bold", "**bold", "**bold"],
    ["unclosed italics", "an *italic word", "*italic"],
    ["unclosed inline code", "run `pnpm dev", "`pnpm"],
    ["a link to a missing reference", "[guide][nowhere]", "[guide][nowhere]"],
    ["raw HTML", "Hi\n\n<div>text", "HTML"],
    ["a script", "<script>alert(1)</script>", "HTML"],
    ["a table row without its last |", `${TABLE}\n| 1 | 2 | 3`, "each end"],
    ["an unclosed link", "[link](/mods", "[link](/mods"],
    ["a link with a space in it", "[link] (/mods)", "[link] (/mods)"],
    ["a heading without its space", "##Heading", "##Heading"],
    ["a table without its line", "| A | B |\n| 1 | 2 |", "| A | B |"],
    ["a table row with too many cells", `${TABLE}\n| 1 | 2 | 3 |`, "3 cells"],
    ["a table row with too few cells", `${TABLE}\n| 1 |`, "1 cells"],
    ["a missing image", "![Map](/articles/nope.webp)", "/articles/nope.webp"],
    ["an image without a description", "![](/logo.png)", "no description"],
    ["a link to a missing heading", "## One\n\n[x](#two)", "#two"],
    ["an empty link", "[x]()", "empty link"]
  ])("cannot have %s", async (_, body, problem) => {
    expect((await markdownProblems(body)).join()).toContain(problem)
  })

  it("may show Markdown and braces as code", async () => {
    expect(
      await markdownProblems(
        `${TABLE}\n| \`**a**\` | b \\| c |\n\n5 * 3 < 20 <- an A* at <https://ntu.edu.sg>\n\n\`C:\\\\Users\\\\\` path`
      )
    ).toEqual([])
    expect(
      await markdownProblems("~~~\na | b\n~~~\n\n````\n```\n<b>\n````")
    ).toEqual([])
  })

  it("may take any course title", async () => {
    const title = "#Me **Core** [Part] (2) | <b> __x__ ~~ ``tick"
    expect(await markdownProblems(markdownTable(["Title"], [[title]]))).toEqual(
      []
    )
  })
})
