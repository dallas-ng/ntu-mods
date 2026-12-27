import { readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import type { Pipeline } from "@/lib/pipelines"
import type { GithubGet } from "@/lib/server/pipelines/github"
import type { Versions } from "@/lib/server/pipelines/match"

import { withTestCalendar } from "../../../fixtures/calendar"
import { d1 } from "../../../fixtures/d1"

const { recordEvent } = await import("@/lib/server/pipelines/switches")
const { runWatchdog } = await withTestCalendar(
  () => import("@/lib/server/pipelines/watchdog")
)

const HOUR = 3_600_000
// Noon in the registration window of the test calendar's Semester 2.
const NOW = Date.parse("2030-12-04T12:00:00+08:00")
const iso = (hoursAgo: number, now = NOW) =>
  new Date(now - hoursAgo * HOUR).toISOString()

const pipeline = (extra: Partial<Pipeline>): Pipeline => ({
  id: "courses",
  name: "Courses",
  source: "NTU",
  enabled: true,
  runsOn: "github",
  workflow: "courses.yml",
  schedule: "0 0 * * *",
  maxAgeHours: 36,
  command: null,
  approval: "pull-request",
  branch: "data/courses",
  hosts: [],
  writes: [],
  tables: [],
  ...extra
})
const walks = pipeline({
  id: "walks",
  name: "Walking routes",
  runsOn: "worker",
  workflow: null,
  maxAgeHours: null,
  branch: null
})
const liveCheck = pipeline({
  id: "live-check",
  name: "Live check",
  approval: "none",
  maxAgeHours: null,
  branch: null
})
const vacancies = pipeline({
  id: "vacancies",
  name: "Vacancies",
  runsOn: "worker",
  workflow: null,
  maxAgeHours: 2,
  branch: null
})

interface Github {
  success?: string
  failure?: string
  /** How GitHub ended the bad run. */
  ending?: string
  /** The step that failed, or that ran in a good run. */
  step?: string
  pulls?: { branch: string; created_at: string }[]
  /** When the data on main last changed. */
  committed?: string
}

const run = (at: string | undefined, conclusion: string) =>
  at
    ? [
        {
          id: 1,
          html_url: "https://run",
          path: ".github/workflows/courses.yml",
          run_started_at: at,
          conclusion
        }
      ]
    : []

const github =
  ({
    success,
    failure,
    ending = "failure",
    step,
    pulls = [],
    committed = iso(9)
  }: Github): GithubGet =>
  async <T>(path: string) => {
    const answer = path.startsWith("/pulls")
      ? pulls.map((pr) => ({
          number: 7,
          html_url: "https://pr",
          title: "refresh data",
          created_at: pr.created_at,
          head: { label: pr.branch }
        }))
      : path.startsWith("/commits")
        ? [{ commit: { committer: { date: committed } } }]
        : path.endsWith("/jobs")
          ? {
              jobs: [
                {
                  steps: [
                    { name: step, conclusion: failure ? "failure" : "success" }
                  ]
                }
              ]
            }
          : {
              workflow_runs: path.includes("status=success")
                ? run(success, "success")
                : path.includes(`status=${ending}&`)
                  ? run(failure, ending)
                  : []
            }
    return answer as T
  }

const down: GithubGet = () => Promise.reject(new Error("GitHub 502"))

let sqlite: DatabaseSync
let emails: string[]
let mailWorks: boolean
let website: Versions | null
let archive: Versions | null
let routerError: string | null

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:")
  sqlite.exec(
    `CREATE TABLE vacancy_state (key TEXT PRIMARY KEY, value TEXT);
     CREATE TABLE vacancy_latest (at INTEGER);
     ${readFileSync("db/migrations/0007_pipeline_events.sql", "utf8")}`
  )
  emails = []
  mailWorks = true
  website = archive = routerError = null
})
afterEach(() => sqlite.close())

const tick = (
  get: GithubGet,
  now = NOW,
  pipelines = [pipeline({})],
  disabled = false
) =>
  runWatchdog(
    {
      db: d1(sqlite),
      github: get,
      send: async (subject, text) => {
        if (!mailWorks) throw new Error("Resend 403")
        emails.push(`${subject}\n${text}`)
      },
      sem: "2030_2",
      vacancySweepDisabled: disabled,
      versions: async () => ({ website, archive }),
      checkRouter: async () => {
        if (routerError) throw new Error(routerError)
      },
      pipelines
    },
    now
  )

const flip = (id: string, on: boolean, at: number) =>
  recordEvent(d1(sqlite), {
    at,
    pipeline: id,
    action: on ? "on" : "off"
  })

const readAt = (at: number) =>
  sqlite.exec(`DELETE FROM vacancy_latest;
    INSERT INTO vacancy_latest VALUES (${at})`)

describe("a GitHub pipeline", () => {
  it("is fine after a good run, and says so without an email", async () => {
    const { health, problems } = await tick(github({ success: iso(5) }))
    expect(health[0]).toMatchObject({ state: "ok", lastOkAt: NOW - 5 * HOUR })
    expect(problems).toEqual([])
    expect(emails).toEqual([])
  })

  it("emails once when blocked and once when fixed", async () => {
    const blocked = github({
      success: iso(29),
      failure: iso(5),
      step: "Scrape failed: new data was blocked"
    })
    await tick(blocked)
    await tick(blocked, NOW + HOUR / 2)
    expect(emails).toHaveLength(1)
    expect(emails[0]).toContain("NTUMods problem: Courses")
    expect(emails[0]).toContain("The site keeps the last good data")
    expect(emails[0]).toContain("https://run")
    await tick(github({ success: iso(0), failure: iso(5) }), NOW + HOUR)
    expect(emails).toHaveLength(2)
    expect(emails[1]).toContain("NTUMods fixed: Courses")
  })

  it("tells NTU being down from a failed run", async () => {
    const step = "Scrape failed: NTU's site is down"
    const { health } = await tick(github({ failure: iso(1), step }))
    expect(health[0].state).toBe("ntu-down")
    expect(emails[0]).toContain("NTU's site was down")
    // Down, then blocked: a second problem, not a recovery.
    await tick(github({ failure: iso(0), step: "Checkout" }), NOW + HOUR)
    expect(emails[1]).toContain('The last run failed at "Checkout"')
    expect(emails[1]).not.toContain("working again")
  })

  it("tells a site that could not be read from blocked data", async () => {
    const step = "Nothing ran: the live site could not be read"
    await tick(github({ failure: iso(1), step }))
    expect(emails[0]).toContain("The live site could not say")
  })

  it.each([
    ["cancelled", "stopped before it finished"],
    ["timed_out", "took too long"],
    ["startup_failure", "could not start"]
  ])("reports a run that ended as %s", async (ending, words) => {
    const { health } = await tick(github({ failure: iso(1), ending }))
    expect(health[0].state).toBe("failed")
    expect(emails[0]).toContain(words)
  })

  it("reports a run that never started", async () => {
    const { health } = await tick(github({ success: iso(24) }))
    expect(health[0].state).toBe("ok")
    await tick(github({ success: iso(24) }), NOW + 13 * HOUR)
    expect(emails[0]).toContain("No good run for 37 hours")
  })

  it("gives a pipeline that has never run one age limit to start", async () => {
    const { health } = await tick(github({}))
    expect(health[0].state).toBe("waiting")
    await tick(github({}), NOW + 35 * HOUR)
    expect(emails).toEqual([])
    await tick(github({}), NOW + 37 * HOUR)
    expect(emails).toHaveLength(1)
  })

  it("keeps the last known state while GitHub cannot be read", async () => {
    const step = "Checkout"
    await tick(github({ failure: iso(1), step }))
    const state = await tick(down, NOW + HOUR)
    expect(state.health[0].state).toBe("unknown")
    expect(state.problems.map((p) => p.key)).toEqual(["courses:failed"])
    expect(emails).toHaveLength(1)
    await tick(down, NOW + 5 * HOUR)
    expect(emails).toHaveLength(2)
    expect(emails[1]).toContain("GitHub has not answered for 4 hours")
  })

  it("is left alone when off in the registry", async () => {
    const off = [pipeline({ enabled: false })]
    const { health } = await tick(github({ failure: iso(1) }), NOW, off)
    expect(health[0].state).toBe("off")
    expect(emails).toEqual([])
  })

  it("is confirmed off by a run that did nothing", async () => {
    await tick(github({ success: iso(5) }))
    await flip("courses", false, NOW + HOUR)
    const pending = await tick(github({ success: iso(5) }), NOW + 2 * HOUR)
    expect(pending.health[0]).toMatchObject({
      state: "off",
      lastOkAt: NOW - 5 * HOUR,
      detail: expect.stringContaining("Not confirmed yet")
    })
    const idle = github({ success: iso(-3), step: "Switched off, nothing ran" })
    const { health } = await tick(idle, NOW + 90 * HOUR)
    expect(health[0]).toMatchObject({
      state: "off",
      lastOkAt: NOW - 5 * HOUR,
      detail: "Confirmed. The last run did nothing."
    })
    expect(emails).toEqual([])
    // On again: neither overdue nor failing until its next run has had time.
    await flip("courses", true, NOW + 91 * HOUR)
    const on = await tick(idle, NOW + 92 * HOUR)
    expect(on.health[0]).toMatchObject({
      state: "ok",
      lastOkAt: NOW - 5 * HOUR
    })
    expect(emails).toEqual([])
    await tick(idle, NOW + 128 * HOUR)
    expect(emails[0]).toContain("No good run for")
  })

  it("is confirmed off by a run stopped at its gate", async () => {
    await flip("courses", false, NOW - 2 * HOUR)
    const step = "Check that this pipeline is on"
    const gated = github({ failure: iso(1), step })
    expect((await tick(gated)).health[0].detail).toContain("Confirmed")
    await flip("courses", true, NOW)
    expect((await tick(gated, NOW + HOUR)).problems).toEqual([])
    expect(emails).toEqual([])
  })

  it("is reported when it runs while switched off", async () => {
    await flip("courses", false, NOW - 2 * HOUR)
    await tick(github({ success: iso(1), step: "Open or update pull request" }))
    expect(emails[0]).toContain("It ran after you switched it off.")
  })

  it("is reported when it runs and fails while switched off", async () => {
    await flip("courses", false, NOW - 2 * HOUR)
    const idle = "Nothing ran: the live site could not be read"
    const { health } = await tick(github({ failure: iso(1), step: idle }))
    expect(health[0].detail).toContain("Not confirmed yet")
    expect(emails).toEqual([])
    const step = "Scrape failed: new data was blocked"
    await tick(github({ failure: iso(1), step }))
    expect(emails[0]).toContain("It ran after you switched it off.")
  })
})

describe("a data pull request", () => {
  const waiting = (hoursAgo: number, branch = "Dallas-Ng:data/courses") =>
    github({
      success: iso(1),
      pulls: [{ branch, created_at: iso(hoursAgo) }]
    })

  it("gets one email after a day, and none when merged", async () => {
    await tick(waiting(23))
    expect(emails).toEqual([])
    await tick(waiting(25))
    await tick(waiting(26))
    expect(emails).toHaveLength(1)
    expect(emails[0]).toContain("NTUMods data is waiting for you: Courses")
    await tick(github({ success: iso(1) }))
    expect(emails).toHaveLength(1)
  })

  it("shows on /cmd at once, with when the live data last changed", async () => {
    const courses = [pipeline({ writes: ["src/data/api/exams/"] })]
    const state = await tick(waiting(2), NOW, courses)
    expect(state.pulls).toEqual([
      {
        pipeline: "courses",
        number: 7,
        title: "refresh data",
        url: "https://pr",
        since: NOW - 2 * HOUR
      }
    ])
    expect(state.data.changed.courses).toBe(NOW - 9 * HOUR)
    // Neither is lost while GitHub cannot be read.
    const later = await tick(down, NOW + 7 * HOUR, courses)
    expect(later.pulls).toEqual(state.pulls)
    expect(later.data).toEqual(state.data)
  })

  it("is not matched by a fork's branch of the same name", async () => {
    await tick(waiting(48, "someone:data/courses"))
    expect(emails).toEqual([])
  })
})

describe("the vacancy sweep", () => {
  const only = [vacancies]

  it("is overdue two hours after its last reading", async () => {
    readAt(NOW - HOUR)
    await tick(github({}), NOW, only)
    expect(emails).toEqual([])
    sqlite.exec(
      `INSERT INTO vacancy_state VALUES ('breaker', '{"pausedUntil":${NOW + 9 * HOUR}}')`
    )
    await tick(github({}), NOW + 2 * HOUR, only)
    expect(emails[0]).toContain("No good run for 3 hours")
    expect(emails[0]).toContain("reading it is paused")
    readAt(NOW + 3 * HOUR)
    await tick(github({}), NOW + 3 * HOUR, only)
    expect(emails[1]).toContain("NTUMods fixed: Vacancies")
  })

  it("is not judged in the first hours after NTU's page opens", async () => {
    readAt(NOW - 14 * HOUR)
    await tick(github({}), NOW - 24 * HOUR, only)
    await tick(github({}), NOW - 2 * HOUR, only)
    expect(emails).toEqual([])
  })

  it("is confirmed off once readings stop, and reported if they do not", async () => {
    readAt(NOW - HOUR)
    await flip("vacancies", false, NOW - HOUR)
    const { health } = await tick(github({}), NOW + 20 * HOUR, only)
    expect(health[0]).toMatchObject({
      state: "off",
      lastOkAt: NOW - HOUR,
      detail: "Confirmed. No readings since it was switched off."
    })
    expect(emails).toEqual([])
    readAt(NOW)
    await tick(github({}), NOW, only)
    expect(emails[0]).toContain("It ran after you switched it off.")
  })

  it("is not expected outside registration and term, or when disabled", async () => {
    const summer = Date.parse("2030-10-01T12:00:00+08:00")
    const idle = await tick(github({}), summer, only)
    expect(idle.health[0].state).toBe("waiting")
    const disabled = await tick(github({}), NOW, only, true)
    expect(disabled.health[0].state).toBe("off")
    expect(emails).toEqual([])
  })
})

describe("the match of website and old course pages", () => {
  const only = [liveCheck]
  const good = github({ success: iso(1) })
  const holds = (courses: string): Versions => ({
    "2030_2": { courses, exams: "none" }
  })

  it("is fine when both hold the same data", async () => {
    website = archive = holds("a")
    const state = await tick(good, NOW, only)
    expect(state.match).toEqual([{ sem: "2030_2", state: "same" }])
    await tick(good, NOW + 9 * HOUR, only)
    expect(emails).toEqual([])
  })

  it("emails about a difference that lasts an hour, and its end", async () => {
    website = holds("b")
    archive = holds("a")
    const { health } = await tick(good, NOW, only)
    expect(health[0].state).toBe("ok")
    expect(emails).toEqual([])
    const late = await tick(good, NOW + HOUR, only)
    expect(late.health[0].state).toBe("mismatch")
    expect(emails[0]).toContain(
      "The website and the old course pages hold different data for 2030;2."
    )
    archive = holds("b")
    await tick(good, NOW + 2 * HOUR, only)
    expect(emails).toHaveLength(2)
    expect(emails[1]).toContain("NTUMods fixed: Live check")
  })

  it("says nothing about old course pages from before it was added", async () => {
    website = holds("b")
    await tick(good, NOW, only)
    const { match } = await tick(good, NOW + 2 * HOUR, only)
    expect(match).toEqual([{ sem: "2030_2", state: "unknown" }])
    expect(emails).toEqual([])
  })
})

it("reports walking routes after two failed checks in a row", async () => {
  routerError = "MazeMap 503"
  const once = await tick(github({}), NOW, [walks])
  expect(once.health[0].state).toBe("unknown")
  routerError = null
  await tick(github({}), NOW + HOUR, [walks])
  routerError = "MazeMap 503"
  await tick(github({}), NOW + 2 * HOUR, [walks])
  expect(emails).toEqual([])
  const twice = await tick(github({}), NOW + 3 * HOUR, [walks])
  expect(twice.health[0]).toMatchObject({
    state: "failed",
    lastOkAt: NOW + HOUR
  })
  expect(emails[0]).toContain("Routes already saved still show. MazeMap 503")
})

it("sends the alert again when the email did not go out", async () => {
  mailWorks = false
  const broken = github({ failure: iso(1), step: "Checkout" })
  expect((await tick(broken)).emailError).toBe("Resend 403")
  mailWorks = true
  expect((await tick(broken, NOW + HOUR)).emailError).toBeNull()
  expect(emails).toHaveLength(1)
})
