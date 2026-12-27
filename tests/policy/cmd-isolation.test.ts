import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

// Every page carries the styles of globals.css inline, so whatever /cmd added
// there, or to a shared script, every visitor would download.

const ROOT = path.resolve(__dirname, "../..")
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8")
const isCmd = (file: string) =>
  file === "src/astro/pages/cmd.astro" || file.startsWith("src/components/cmd/")

const files = readdirSync(path.join(ROOT, "src"), {
  recursive: true,
  encoding: "utf8"
})
  .map((file) => `src/${file.split(path.sep).join("/")}`)
  .filter((file) => /\.(ts|tsx|astro)$/.test(file))
const cmdFiles = files.filter(isCmd)
const otherFiles = files.filter((file) => !isCmd(file))

/** The class names in a file's class attributes. */
function classesIn(source: string): string[] {
  const attributes = source.matchAll(
    /\bclass(?:Name|:list)?=(?:"([^"]*)"|\{\[([\s\S]*?)\]\}(?=[\s>/]))/g
  )
  return [...attributes].flatMap(([, plain, list]) =>
    (
      plain ??
      // Calls such as cardVariants() take their classes from shared files.
      [...(list ?? "").replace(/\w+\([^)]*\)/g, "").matchAll(/"([^"]*)"/g)]
        .map((match) => match[1])
        .join(" ")
    )
      .split(/\s+/)
      .filter(Boolean)
  )
}

describe("/cmd stays out of every other page", () => {
  const css = read("src/styles/cmd.css")
  const used = new Set(cmdFiles.flatMap((file) => classesIn(read(file))))

  it("is skipped by the shared stylesheet", () => {
    const globals = read("src/styles/globals.css")
    expect(globals).toContain('@source not "../astro/pages/cmd.astro";')
    expect(globals).toContain('@source not "../components/cmd";')
    expect(globals).not.toContain("cmd-")
  })

  it("inlines its own stylesheet, from the page alone", () => {
    expect(read("src/astro/pages/cmd.astro")).toContain(
      'from "@/styles/cmd.css?inline"'
    )
    expect(
      otherFiles.filter((file) => read(file).includes("styles/cmd.css"))
    ).toEqual([])
  })

  it("is not imported by other pages", () => {
    const leaks = otherFiles.filter(
      (file) =>
        !file.startsWith("src/lib/server/admin/") &&
        /["'](?:@\/components\/cmd|@\/lib\/server\/admin)\//.test(read(file))
    )
    expect(leaks).toEqual([])
  })

  it("adds no scripts to the shared bundles", () => {
    const hydrated = cmdFiles.filter((file) =>
      /\sclient:|<script(?![^>]*is:inline)/.test(read(file))
    )
    expect(hydrated).toEqual([])
  })

  it("uses only its own classes and ones another page has too", () => {
    expect(used.size).toBeGreaterThan(50)
    const shared = new Set(
      otherFiles.flatMap((file) => read(file).split(/[\s"'`{}]+/))
    )
    const missing = [...used].filter((name) =>
      name.startsWith("cmd")
        ? !new RegExp(`\\.${name}(?![\\w-])`).test(css)
        : !shared.has(name)
    )
    expect(missing).toEqual([])
  })

  it("has no styles left over", () => {
    const styled = new Set(
      [...css.matchAll(/\.(cmd[\w-]*)/g)].map((match) => match[1])
    )
    // The comments name the test file and the stylesheet.
    expect([...styled].filter((name) => !used.has(name))).toEqual([])
  })
})
