import { readdirSync, readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { env } from "cloudflare:workers"
import { afterEach, describe, expect, it, vi } from "vitest"

import { duration } from "@/components/cmd/format"
import { PIPELINES, describeSchedule } from "@/lib/pipelines"
import { attention } from "@/lib/server/admin/attention"
import { cached, forgetCached } from "@/lib/server/admin/cache"
import { runDays, toRuns } from "@/lib/server/admin/history"
import { getDataStats, getSystemStats } from "@/lib/server/admin/stats"
import { viewFrom, viewUrl } from "@/lib/server/admin/views"
import type { WorkflowRun } from "@/lib/server/pipelines/github"
import type { WatchdogState } from "@/lib/server/pipelines/watchdog"

import { d1 } from "../../../fixtures/d1"

const HOUR = 3_600_000
const NOW = Date.parse("2026-12-27T12:00:00+08:00")

let nextId = 1
const workflowRun = (
  startedAt: string,
  extra: Partial<WorkflowRun> = {}
): WorkflowRun => ({
  id: nextId++,
  html_url: "https://run",
  path: ".github/workflows/courses.yml",
  event: "schedule",
  status: "completed",
  conclusion: "success",
  run_started_at: startedAt,
  updated_at: new Date(Date.parse(startedAt) + 9 * 60_000).toISOString(),
  ...extra
})

describe("run history", () => {
  it("names the pipeline, the result and how long it took", () => {
    const runs = toRuns(
      [
        workflowRun("2026-12-25T00:10:00Z"),
        workflowRun("2026-12-26T00:10:00Z", { conclusion: "failure" }),
        workflowRun("2026-12-27T00:10:00Z", {
          status: "in_progress",
          conclusion: null,
          event: "workflow_dispatch"
        })
      ],
      []
    )
    expect(runs.map((run) => [run.pipeline, run.result, run.byHand])).toEqual([
      ["courses", "running", true],
      ["courses", "failed", false],
      ["courses", "finished", false]
    ])
    expect(runs.map((run) => run.durationMs)).toEqual([null, 540_000, 540_000])
  })

  it("tells a run the site started from one a person did", () => {
    const dispatched = { event: "workflow_dispatch" }
    const runs = toRuns(
      [
        workflowRun("2026-12-25T00:30:40Z", dispatched),
        workflowRun("2026-12-25T05:00:00Z", dispatched),
        workflowRun("2026-12-26T00:30:40Z", {
          ...dispatched,
          path: ".github/workflows/venues.yml"
        }),
        workflowRun("2026-12-26T02:00:00Z")
      ],
      [],
      {
        courses: ["2026-12-25T00:30:00Z", "2026-12-26T00:30:00Z"].map(
          Date.parse
        )
      }
    )
    expect(runs.map((run) => [run.pipeline, run.byHand])).toEqual([
      ["courses", false],
      ["venues", true],
      ["courses", true],
      ["courses", false]
    ])
  })

  it("leaves out cancelled runs, other workflows and repeats", () => {
    const twice = workflowRun("2026-12-26T00:10:00Z")
    const runs = toRuns(
      [
        twice,
        twice,
        workflowRun("2026-12-26T01:00:00Z", { conclusion: "cancelled" }),
        workflowRun("2026-12-26T02:00:00Z", {
          path: ".github/workflows/ci.yml"
        })
      ],
      []
    )
    expect(runs.map((run) => run.id)).toEqual([twice.id])
  })

  it("shows a run that did nothing because its switch was off", () => {
    const event = (action: "on" | "off", at: string) => ({
      at: Date.parse(at),
      pipeline: "courses",
      action,
      detail: null
    })
    const runs = toRuns(
      [
        workflowRun("2026-12-24T00:10:00Z"),
        workflowRun("2026-12-25T00:10:00Z"),
        // It could not ask whether it is on.
        workflowRun("2026-12-25T01:10:00Z", { conclusion: "failure" }),
        workflowRun("2026-12-26T00:10:00Z")
      ],
      [
        event("on", "2026-12-25T12:00:00Z"),
        event("off", "2026-12-24T12:00:00Z")
      ]
    )
    expect(runs.map((run) => run.result)).toEqual([
      "finished",
      "failed",
      "off",
      "finished"
    ])
  })

  it("sorts runs into Singapore days, oldest first", () => {
    const runs = toRuns(
      [
        // 00:30 on the 27th and 23:30 on the 26th in Singapore.
        workflowRun("2026-12-26T16:30:00Z"),
        workflowRun("2026-12-26T15:30:00Z")
      ],
      []
    )
    const days = runDays(runs, "courses", NOW)
    expect(days.map((day) => day.runs.length)).toEqual([
      ...Array<number>(12).fill(0),
      1,
      1
    ])
    expect(runDays(runs, "venues", NOW).every((day) => !day.runs.length)).toBe(
      true
    )
  })
})

describe("what needs attention", () => {
  const state = (extra: Partial<WatchdogState> = {}): WatchdogState => ({
    at: NOW - HOUR,
    problems: [],
    notified: [],
    health: [],
    pulls: [],
    data: { at: NOW, changed: {} },
    match: [],
    mismatchSince: null,
    firstSeen: {},
    githubFailingSince: null,
    starts: { at: {}, bySite: {}, newClasses: {}, failing: null },
    emailedAt: NOW,
    emailError: null,
    ...extra
  })
  const pull = {
    pipeline: "courses",
    number: 7,
    title: "New data",
    url: "https://pull/7",
    since: NOW - 30 * HOUR
  }

  it("is empty when everything works", () => {
    expect(
      attention({ state: state(), emailError: null, canRun: true }, NOW)
    ).toEqual([])
  })

  it("puts what is broken first and lists a pull request once", () => {
    const items = attention(
      {
        state: state({
          pulls: [pull, { ...pull, number: 8, url: "https://pull/8" }],
          problems: [
            {
              key: "courses:pr",
              pipeline: "courses",
              name: "Courses",
              text: "Waiting",
              url: pull.url,
              since: pull.since
            },
            {
              key: "maps:failed",
              pipeline: "venues",
              name: "Maps",
              text: "Failed",
              since: NOW - HOUR
            }
          ]
        }),
        emailError: "ALERT_EMAIL is not set.",
        canRun: false
      },
      NOW
    )
    expect(items.map((item) => [item.name, item.broken])).toEqual([
      ["Maps", true],
      ["Courses", false],
      ["New data", false],
      ["Alert emails", false],
      ["Starting pipelines", false]
    ])
  })

  it("says so when the check itself has stopped", () => {
    const [item] = attention(
      { state: state({ at: NOW - 14 * HOUR }), emailError: null, canRun: true },
      NOW
    )
    expect(item).toMatchObject({ name: "Pipeline checks", broken: true })
  })
})

describe("words", () => {
  it("describes every schedule in the registry in Singapore time", () => {
    const said = Object.fromEntries(
      PIPELINES.map((pipeline) => [pipeline.id, describeSchedule(pipeline)])
    )
    expect(said).toMatchObject({
      courses: "Daily, 9:15 am",
      "academic-calendar": "Mondays, 9:15 am",
      vacancies: "Daily, 9:00 am to 10:00 pm",
      terrain: "By hand"
    })
    // A cron in a form it does not know comes back as it is.
    expect(Object.values(said).filter((text) => text.includes("*"))).toEqual([])
    expect(
      describeSchedule({
        runsOn: "github",
        schedule: "30 20 * * 6"
      })
    ).toBe("Sundays, 4:30 am")
  })

  it("rounds a duration without a 60 in it", () => {
    expect(
      [12_000, 59_700, 540_000, 3_599_000, 5_400_000].map(duration)
    ).toEqual(["12 s", "1 min", "9 min", "1 hr", "1 hr 30 min"])
  })
})

describe("views", () => {
  it("falls back to the overview", () => {
    expect(["data", "system", "x", null].map(viewFrom)).toEqual([
      "data",
      "system",
      "overview",
      "overview"
    ])
    expect(viewUrl("overview")).toBe("/cmd")
    expect(viewUrl("data", { notice: "run-started" })).toBe(
      "/cmd?view=data&notice=run-started"
    )
  })
})

describe("cached", () => {
  afterEach(() => {
    vi.useRealTimers()
  })
  it("asks again only after the time is up", async () => {
    vi.useFakeTimers()
    let calls = 0
    const load = async () => ++calls
    const get = cached(1000, load)
    expect([await get(), await get()]).toEqual([1, 1])
    vi.advanceTimersByTime(1000)
    expect(await get()).toBe(2)
    forgetCached()
    expect([await get(), await get()]).toEqual([3, 3])
  })

  it("does not keep an answer with an error in it", async () => {
    let calls = 0
    const once = (failed: object, good: object) => {
      calls = 0
      return cached(1000, async () => (calls++ ? good : failed))
    }
    const whole = once({ runs: [], error: "GitHub 502" }, { error: null })
    expect(await whole()).toMatchObject({ error: "GitHub 502" })
    expect(await whole()).toEqual({ error: null })
    const part = once({ runs: { error: "GitHub 502" } }, { runs: [] })
    await part()
    expect(await part()).toEqual({ runs: [] })
    expect(await part()).toEqual({ runs: [] })
    expect(calls).toBe(2)
  })
})

describe("numbers from the build", () => {
  const original = env.ASSETS
  afterEach(() => {
    env.ASSETS = original
    vi.useRealTimers()
  })

  it("lists the newest semesters first, from what the build wrote", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.now() + 12 * HOUR)
    const files: Record<string, unknown> = {
      "/semester-versions.json": {
        "2026_1": { counts: { courses: 5, indexes: 9, exams: 0 } },
        "2026_2": { counts: { courses: 7, indexes: 11, exams: 3 } }
      },
      "/data-version.json": { version: "abc" }
    }
    env.ASSETS = {
      fetch: async (url: string) => {
        const file = files[new URL(url).pathname]
        return file ? Response.json(file) : new Response(null, { status: 404 })
      }
    } as unknown as typeof env.ASSETS
    expect(await getDataStats()).toEqual({
      semesters: [
        { sem: "2026_2", courses: 7, indexes: 11, exams: 3 },
        { sem: "2026_1", courses: 5, indexes: 9, exams: 0 }
      ],
      updated: null,
      dataVersion: "abc"
    })
  })
})

describe("numbers from the database", () => {
  afterEach(() => {
    delete env.DB
    vi.useRealTimers()
  })

  it("reads each view's numbers, and an error when it cannot", async () => {
    vi.useFakeTimers()
    // Past anything another test file left in the cache.
    vi.setSystemTime(Date.now() + 24 * HOUR)
    expect(await getSystemStats()).toEqual({ error: "D1 binding missing" })

    const sqlite = new DatabaseSync(":memory:")
    for (const file of readdirSync("db/migrations").sort())
      sqlite.exec(readFileSync(`db/migrations/${file}`, "utf8"))
    sqlite.exec(`
      INSERT INTO article_views (slug, visitor_id) VALUES ('cgpa', '1'), ('cgpa', '2'), ('exams', '1');
      INSERT INTO vacancy_latest (sem, code, at, data) VALUES ('2026_2', 'SC1003', 42, '{}');
    `)
    env.DB = d1(sqlite)
    vi.advanceTimersByTime(61_000)

    const stats = await getSystemStats()
    if ("error" in stats) throw new Error(stats.error)
    expect(stats.vacancy).toMatchObject({
      latestAt: 42,
      courses: 1,
      leaseHeld: false
    })
    expect(stats.articles).toEqual([
      { slug: "cgpa", views: 2 },
      { slug: "exams", views: 1 }
    ])
    expect(stats.tables[0]).toEqual({ name: "article_views", rows: 3 })
    sqlite.close()
  })
})
