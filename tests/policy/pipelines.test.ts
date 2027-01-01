import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

import { SWAP_CRON } from "@/lib/swap/config"
import { NTU_VACANCY_HOURS } from "@/lib/vacancy/schedule"

import {
  DAILY,
  lastDue,
  PIPELINES,
  startedBySite,
  WEEKLY,
  type Pipeline
} from "@/lib/pipelines"

/**
 * No data pipeline exists outside pipelines/registry.json: every workflow,
 * schedule, outside source, data file and database table has an owner there, or
 * is listed here with the reason it is not data. Failing? Add the pipeline to
 * the registry, after asking the maintainer.
 */

const ROOT = path.resolve(__dirname, "../..")
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8")

const files = execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard"],
  { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 }
)
  .split("\n")
  .filter(Boolean)

const WORKFLOWS = ".github/workflows/"
/** The steps some pipelines share. It only runs when their workflow calls it. */
const SHARED_WORKFLOW = "refresh.yml"
/** Tests and releases: neither fetches or publishes data. */
const OTHER_WORKFLOWS = ["ci.yml", "mcp-publish.yml", SHARED_WORKFLOW]

/** Services and links that are not a source of data. */
const OTHER_HOSTS = [
  "api.cloudflare.com",
  "api.github.com",
  "api.indexnow.org",
  "api.resend.com",
  "chatgpt.com",
  "claude.ai",
  "challenges.cloudflare.com",
  "developers.cloudflare.com",
  "github.com",
  "oauth.telegram.org",
  "packages.microsoft.com",
  "posthog.com",
  "schema.org",
  "schemas.agentskills.io",
  "static.modelcontextprotocol.io",
  "t.me",
  "us-assets.i.posthog.com",
  "us.i.posthog.com",
  "us.posthog.com",
  "www.google.com",
  "www.sitemaps.org",
  "www.w3.org"
]

/** Built from other data files by `pnpm data`, and committed with them. */
const DERIVED_FILES = ["src/data/api/semesters.json"]

/** What visitors and the maintainer do on the site. */
const OTHER_TABLES = [
  "article_view_baselines",
  "article_views",
  "pipeline_events"
]

/**
 * The copy of the course data the site used to read. Nothing reads or writes
 * these now. They can be dropped from production once the site that stopped
 * using them is live.
 */
const UNUSED_TABLES = [
  "class_indexes",
  "class_slots",
  "exams",
  "loads",
  "offering_programmes",
  "offerings",
  "prerequisites",
  "programmes",
  "semesters"
]

const WRITERS = [
  "scripts/db/seed-walks.mts",
  // Only prints the SQL that puts a backup back.
  "scripts/vacancy-restore.mts",
  "src/astro/pages/api/article-views.ts",
  "src/astro/pages/api/walk.ts",
  "src/lib/server/pipelines/switches.ts",
  "src/lib/server/pipelines/watchdog.ts",
  "src/lib/server/vacancy/sweep.ts",
  "src/lib/server/walks.ts"
]

/** Index Marketplace, which only writes to its own database (SWAPS_DB). */
const SWAPS =
  /^(scripts\/db\/seed-swaps\.mjs|src\/(lib\/server|astro\/pages\/api)\/swaps?\/.*)$/

const crons = (source: string) =>
  [...source.matchAll(/^\s*- cron: "([^"]+)"/gm)].map((match) => match[1])
const isCode = (file: string) => /\.(astro|mjs|mts|py|sh|ts|tsx)$/.test(file)
/** Without comment lines, which mention tables and pages nobody calls. */
const code = (file: string) =>
  read(file)
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/?\*|#)/.test(line))
    .join("\n")
const owned = (key: "hosts" | "tables" | "writes") =>
  PIPELINES.flatMap((pipeline) => pipeline[key])

describe("the pipeline registry", () => {
  it("has complete entries", () => {
    const ids = PIPELINES.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    const problems = PIPELINES.flatMap((p) => [
      ...(!p.schedule || p.maxAgeHours !== null
        ? []
        : [
            `${p.id}: a schedule needs maxAgeHours, or nobody hears it stopped`
          ]),
      ...(p.approval !== "pull-request" || p.writes.length
        ? []
        : [`${p.id}: a pull request needs the files it writes`])
    ])
    expect(problems).toEqual([])
  })

  it("runs every scheduled pipeline at one time", () => {
    const others = PIPELINES.filter(
      (p) =>
        p.runsOn === "github" &&
        p.schedule !== null &&
        ![DAILY, WEEKLY].includes(p.schedule)
    )
    expect(
      others.map((p) => `${p.id}: ${p.schedule}`),
      "Use DAILY or WEEKLY from src/lib/pipelines.ts."
    ).toEqual([])
  })

  it("lists every workflow", () => {
    const workflows = files
      .filter((file) => file.startsWith(WORKFLOWS))
      .map((file) => file.slice(WORKFLOWS.length))
    const listed = PIPELINES.flatMap((p) => p.workflow ?? [])
    expect(workflows.sort()).toEqual([...listed, ...OTHER_WORKFLOWS].sort())
    for (const file of OTHER_WORKFLOWS)
      expect(crons(read(WORKFLOWS + file)), `${file} has a schedule`).toEqual(
        []
      )
    expect(read(WORKFLOWS + SHARED_WORKFLOW)).toMatch(
      /\non:\n {2}workflow_call:\n(?: {4}.*\n)+\njobs:\n/
    )
  })

  it.each(
    PIPELINES.filter(
      (p): p is Pipeline & { workflow: string } => p.workflow !== null
    )
  )("$id: its workflow follows the registry and its switch", (p) => {
    let source = read(WORKFLOWS + p.workflow)
    if (startedBySite(p)) {
      expect(source).toContain("workflow_dispatch:")
      expect(lastDue(p.schedule, Date.now()), "one fixed time").not.toBeNull()
    }
    // GitHub lists workflows by name, so the first word groups them by what
    // they do. "Data" is for those that change the site's data.
    expect(source).toMatch(
      p.approval === "pull-request"
        ? new RegExp(`^name: "Data: ${p.name}"\n`)
        : /^name: "(Backup|Check): .+"\n/
    )
    expect(crons(source)).toEqual(p.schedule ? [p.schedule] : [])
    if (source.includes(`uses: ./${WORKFLOWS}${SHARED_WORKFLOW}\n`)) {
      expect(source).toContain(`      pipeline: ${p.id}\n`)
      source = read(WORKFLOWS + SHARED_WORKFLOW).replace('"$PIPELINE"', p.id)
    }
    // The watchdog reads these step names to tell that it did nothing.
    if (source.includes(`scripts/pipeline.mjs gate ${p.id}\n`))
      expect(source).toContain("name: Check that this pipeline is on\n")
    else {
      expect(source).toContain(`scripts/pipeline.mjs run ${p.id}`)
      expect(source).toContain('name: "Nothing ran: off, or already done"\n')
    }
    // The reasons it gives in an alert.
    if (p.approval === "pull-request") {
      expect(source).toMatch(/name: "Scrape failed: .+ site is down"\n/)
      expect(source).toContain('name: "Scrape failed: new data was blocked"\n')
      expect(source).toContain(
        'name: "Nothing ran: the live site could not be read"\n'
      )
    }
  })

  it("names each pipeline's script after it", () => {
    // It runs the courses script, to compare a second parser with it.
    const shared = ["blood-parity"]
    const scripts = PIPELINES.filter((p) => !shared.includes(p.id)).flatMap(
      (p) =>
        p.command
          ? [[p.id, path.parse(p.command[1]).name.replace(/_/g, "-")]]
          : []
    )
    expect(scripts.map(([, script]) => script)).toEqual(
      scripts.map(([id]) => id)
    )
  })

  it("lists the site's own schedules", () => {
    const [, list] = /"crons": (\[[^\]]*\])/.exec(read("wrangler.jsonc")) ?? []
    // DAILY and WEEKLY run from the vacancy cron, which has to cover them.
    const listed = PIPELINES.filter(
      (p) => p.runsOn === "worker" && p.schedule !== WEEKLY
    ).flatMap((p) => p.schedule ?? [])
    expect(JSON.parse(list ?? "[]")).toEqual([...listed, SWAP_CRON])
    const hour = Number(DAILY.split(" ")[1])
    expect(hour).toBeGreaterThanOrEqual(NTU_VACANCY_HOURS.open - 8)
    expect(hour).toBeLessThan(NTU_VACANCY_HOURS.close - 8)
    expect(read("archive/wrangler.jsonc")).not.toContain('"crons"')
  })

  it("lists every outside source", () => {
    const allowed = new Set([...owned("hosts"), ...OTHER_HOSTS])
    const seen = new Set<string>()
    const server =
      /^(scraper\/(?!blood\/|tests\/|test_)|scripts\/|archive\/|\.github\/workflows\/|src\/worker\.ts|src\/lib\/|src\/astro\/.*\.ts$)/
    const host = "https?:\\/\\/([a-z0-9-]+(?:\\.[a-z0-9-]+)+)"
    const unlisted = files.flatMap((file) => {
      if (!isCode(file) && !file.endsWith(".yml")) return []
      // Pages may link anywhere, but not fetch.
      const pattern = server.test(file)
        ? host
        : file.startsWith("src/")
          ? `fetch\\(\\s*["'\`]${host}`
          : null
      if (!pattern) return []
      return [...code(file).matchAll(new RegExp(pattern, "gi"))]
        .map((match) => match[1])
        .filter((name) => {
          seen.add(name)
          return !allowed.has(name)
        })
        .map((name) => `${file}: ${name}`)
    })
    expect([...new Set(unlisted)]).toEqual([])
    expect(owned("hosts").filter((name) => !seen.has(name))).toEqual([])
  })

  it("lists every data file", () => {
    const writes = owned("writes")
    const covers = (entry: string, file: string) =>
      entry.endsWith("/") ? file.startsWith(entry) : file === entry
    const data = files.filter((file) =>
      /^(src|scraper)\/data\/.*(?<!\.gitignore)$/.test(file)
    )
    expect(
      data.filter(
        (file) =>
          !DERIVED_FILES.includes(file) &&
          !writes.some((entry) => covers(entry, file))
      )
    ).toEqual([])
    expect(
      writes.filter((entry) => !files.some((file) => covers(entry, file)))
    ).toEqual([])
  })

  it("lists every table, and every file that writes to one", () => {
    const listed = [
      ...owned("tables"),
      ...OTHER_TABLES,
      ...UNUSED_TABLES
    ].sort()
    const tables = files
      .filter((file) => file.startsWith("db/migrations/"))
      .flatMap((file) => [...read(file).matchAll(/^CREATE TABLE (\w+)/gm)])
      .map((match) => match[1])
    expect(tables.sort()).toEqual(listed)

    const write =
      /\b(?:(?:INSERT(?: OR \w+)? INTO|REPLACE INTO|DELETE FROM)\s+"?\w+"?\s*(?:\(|WHERE\b|["'`;])|UPDATE\s+"?\w+"?\s+SET\b)/gi
    const writers = files.filter(
      (file) =>
        /^(src|scripts|archive)\//.test(file) &&
        isCode(file) &&
        !SWAPS.test(file) &&
        [...code(file).matchAll(write)].length > 0
    )
    expect(writers.sort()).toEqual(WRITERS)
  })

  it("reaches the live database from one script, which only reads", () => {
    const remote = files.filter(
      (file) =>
        /^(src|scripts|scraper|\.github)\//.test(file) &&
        /--remote\b/.test(code(file))
    )
    expect(remote).toEqual(["scripts/deploy-checks.mjs"])
    expect(code(remote[0])).not.toMatch(/--file\b/)
  })
})
