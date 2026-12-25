import { DatabaseSync } from "node:sqlite"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import type { Pipeline } from "@/lib/pipelines"
import type { GithubGet } from "@/lib/server/pipelines/github"

import { withTestCalendar } from "../../../fixtures/calendar"
import { d1 } from "../../../fixtures/d1"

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
  workflow: "data-refresh.yml",
  schedule: "0 0 * * *",
  maxAgeHours: 36,
  command: null,
  approval: "pull-request",
  branch: "data/auto-refresh",
  hosts: [],
  writes: [],
  tables: [],
  ...extra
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
  step?: string
  pulls?: { branch: string; created_at: string }[]
}

const run = (at: string | undefined) =>
  at ? [{ id: 1, html_url: "https://run", run_started_at: at }] : []

const github =
  ({ success, failure, step, pulls = [] }: Github): GithubGet =>
  async <T>(path: string) => {
    const answer = path.startsWith("/pulls")
      ? pulls.map((pr) => ({
          html_url: "https://pr",
          title: "refresh data",
          created_at: pr.created_at,
          head: { label: pr.branch }
        }))
      : path.endsWith("/jobs")
        ? { jobs: [{ steps: [{ name: step, conclusion: "failure" }] }] }
        : { workflow_runs: run(path.includes("failure") ? failure : success) }
    return answer as T
  }

const down: GithubGet = () => Promise.reject(new Error("GitHub 502"))

let sqlite: DatabaseSync
let emails: string[]
let mailWorks: boolean

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:")
  sqlite.exec(
    `CREATE TABLE vacancy_state (key TEXT PRIMARY KEY, value TEXT);
     CREATE TABLE vacancy_latest (at INTEGER)`
  )
  emails = []
  mailWorks = true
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
      pipelines
    },
    now
  )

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

  it("is left alone when switched off", async () => {
    const off = [pipeline({ enabled: false })]
    const { health } = await tick(github({ failure: iso(1) }), NOW, off)
    expect(health[0].state).toBe("off")
    expect(emails).toEqual([])
  })
})

describe("a data pull request", () => {
  const waiting = (hoursAgo: number, branch = "Dallas-Ng:data/auto-refresh") =>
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

  it("is not matched by a fork's branch of the same name", async () => {
    await tick(waiting(48, "someone:data/auto-refresh"))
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

  it("is not expected outside registration and term, or when disabled", async () => {
    const summer = Date.parse("2030-10-01T12:00:00+08:00")
    const idle = await tick(github({}), summer, only)
    expect(idle.health[0].state).toBe("waiting")
    const disabled = await tick(github({}), NOW, only, true)
    expect(disabled.health[0].state).toBe("off")
    expect(emails).toEqual([])
  })
})

it("sends the alert again when the email did not go out", async () => {
  mailWorks = false
  const broken = github({ failure: iso(1), step: "Checkout" })
  expect((await tick(broken)).emailError).toBe("Resend 403")
  mailWorks = true
  expect((await tick(broken, NOW + HOUR)).emailError).toBeNull()
  expect(emails).toHaveLength(1)
})
