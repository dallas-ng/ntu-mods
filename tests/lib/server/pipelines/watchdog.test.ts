import { readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { lastDue, type Pipeline } from "@/lib/pipelines"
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
const vacancyBackup = pipeline({
  id: "vacancy-backup",
  name: "Vacancy history backup",
  runsOn: "worker",
  workflow: null,
  schedule: "30 0 * * 1",
  maxAgeHours: 192,
  branch: null
})

interface Github {
  success?: string
  /** What started the good run. */
  event?: string
  /** When the newest run of any kind started. */
  newest?: string
  failure?: string
  /** How GitHub ended the bad run. */
  ending?: string
  /** The step that failed, or that ran in a good run. */
  step?: string
  pulls?: { branch: string; created_at: string }[]
  /** When the data on main last changed. */
  committed?: string
}

const run = (at: string | undefined, conclusion: string, event?: string) =>
  at
    ? [
        {
          id: 1,
          html_url: "https://run",
          path: ".github/workflows/courses.yml",
          run_started_at: at,
          event,
          conclusion
        }
      ]
    : []

const github =
  ({
    success,
    event,
    newest,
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
                ? run(success, "success", event)
                : path.includes(`status=${ending}&`)
                  ? run(failure, ending)
                  : path.includes("status=")
                    ? []
                    : run(newest, "")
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
/** The workflows the site started, or null without a token for it. */
let started: string[] | null
let startError: string | null
/** The only workflow that `startError` stops, or null for all of them. */
let failsToStart: string | null
let classes: Record<string, Record<string, unknown>> | null
let backUpCalls: { due: number; now: number }[]
let backUpError: string | null
let backUpSavedAt: number
let backUpStuck: boolean

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:")
  sqlite.exec(
    `CREATE TABLE vacancy_state (key TEXT PRIMARY KEY, value TEXT);
     CREATE TABLE vacancy_latest (sem TEXT, code TEXT, at INTEGER, data TEXT);
     ${readFileSync("db/migrations/0007_pipeline_events.sql", "utf8")}`
  )
  emails = []
  mailWorks = true
  website = archive = routerError = null
  started = startError = failsToStart = classes = null
  backUpCalls = []
  backUpError = null
  backUpSavedAt = NOW
  backUpStuck = false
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
      backUp: async (due, now) => {
        backUpCalls.push({ due, now })
        if (backUpError) throw new Error(backUpError)
        if (backUpStuck) return new Promise(() => {})
        return backUpSavedAt
      },
      start: started
        ? async (workflow) => {
            if (startError && (failsToStart ?? workflow) === workflow)
              throw new Error(startError)
            started?.push(workflow)
          }
        : undefined,
      classes: async () => classes,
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
    INSERT INTO vacancy_latest VALUES ('2030_2', 'AB1000', ${at}, '{}')`)

describe("a GitHub pipeline", () => {
  it("is fine after a good run, and says so without an email", async () => {
    const { health, problems } = await tick(github({ success: iso(5) }))
    expect(health[0]).toMatchObject({ state: "ok", lastOkAt: NOW - 5 * HOUR })
    expect(problems).toEqual([])
    expect(emails).toEqual([])
  })

  it("leaves a failed run to GitHub's own email", async () => {
    const blocked = github({
      success: iso(29),
      failure: iso(5),
      step: "Scrape failed: new data was blocked"
    })
    const { health, problems } = await tick(blocked)
    expect(health[0].state).toBe("failed")
    expect(problems[0].text).toContain("The site keeps the last good data")
    expect(problems[0].url).toBe("https://run")
    await tick(blocked, NOW + 8 * 24 * HOUR)
    await tick(github({ success: iso(-200) }), NOW + 201 * HOUR)
    expect(emails).toEqual([])
  })

  it("emails once when stopped and once when fixed", async () => {
    const stopped = github({
      success: iso(29),
      failure: iso(5),
      ending: "cancelled"
    })
    await tick(stopped)
    await tick(stopped, NOW + HOUR / 2)
    expect(emails).toHaveLength(1)
    expect(emails[0]).toContain("NTUMods problem: Courses")
    expect(emails[0]).toContain("https://run")
    await tick(github({ success: iso(0), failure: iso(5) }), NOW + HOUR)
    expect(emails).toHaveLength(2)
    expect(emails[1]).toContain("NTUMods fixed: Courses")
  })

  it("tells NTU being down from a failed run", async () => {
    const step = "Scrape failed: NTU's site is down"
    const { health } = await tick(github({ failure: iso(1), step }))
    expect(health[0].state).toBe("ntu-down")
    expect(health[0].detail).toContain("NTU's site was down")
    expect(emails).toEqual([])
  })

  it("does not call a stopped run fixed when the next one fails", async () => {
    await tick(github({ failure: iso(1), ending: "cancelled" }))
    const step = "Scrape failed: NTU's site is down"
    await tick(github({ failure: iso(0), step }), NOW + HOUR)
    expect(emails).toHaveLength(1)
  })

  it("tells a site that could not be read from blocked data", async () => {
    const step = "Nothing ran: the live site could not be read"
    const { health } = await tick(github({ failure: iso(1), step }))
    expect(health[0].detail).toContain("The live site could not say")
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
    await tick(github({ failure: iso(1), ending: "cancelled" }))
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
    const idle = github({
      success: iso(-3),
      step: "Nothing ran: off, or already done"
    })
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
    const ran = await tick(github({}), NOW, only)
    expect(ran.health[0].lastOkAt).toBe(NOW)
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

describe("the vacancy history backup", () => {
  const only = [vacancyBackup]

  it("is fine after a save, asking for the weekly due time", async () => {
    backUpSavedAt = NOW - HOUR
    const { health, problems } = await tick(github({}), NOW, only)
    expect(health[0]).toMatchObject({ state: "ok", lastOkAt: NOW - HOUR })
    expect(problems).toEqual([])
    expect(emails).toEqual([])
    expect(backUpCalls).toEqual([
      { due: lastDue(vacancyBackup.schedule, NOW), now: NOW }
    ])
  })

  it("fails on the first failure, emails, and emails again when fixed", async () => {
    backUpSavedAt = NOW - HOUR
    await tick(github({}), NOW, only)
    backUpError = "The BACKUPS bucket is not bound."
    const text =
      "The weekly backup was not saved. It is tried again at the next check. The BACKUPS bucket is not bound."
    const failed = await tick(github({}), NOW + HOUR, only)
    expect(failed.health[0]).toMatchObject({
      state: "failed",
      lastOkAt: NOW - HOUR,
      detail: text
    })
    expect(failed.problems[0]).toMatchObject({
      key: "vacancy-backup:failed",
      text
    })
    expect(emails).toHaveLength(1)
    expect(emails[0]).toContain("NTUMods problem: Vacancy history backup")
    expect(emails[0]).toContain(text)
    await tick(github({}), NOW + 2 * HOUR, only)
    expect(emails).toHaveLength(1)
    backUpError = null
    backUpSavedAt = NOW + 3 * HOUR
    const ok = await tick(github({}), NOW + 3 * HOUR, only)
    expect(ok.health[0]).toMatchObject({
      state: "ok",
      lastOkAt: NOW + 3 * HOUR
    })
    expect(emails).toHaveLength(2)
    expect(emails[1]).toContain("NTUMods fixed: Vacancy history backup")
  })

  it("does not hold up the other checks when it is stuck", async () => {
    vi.useFakeTimers()
    try {
      backUpStuck = true
      const checking = tick(github({}), NOW, [vacancyBackup, walks])
      await vi.advanceTimersByTimeAsync(60_000)
      const { health } = await checking
      expect(health.map((h) => h.state)).toEqual(["failed", "ok"])
      expect(emails[0]).toContain("It took too long.")
    } finally {
      vi.useRealTimers()
    }
  })

  it("never saves while switched off", async () => {
    await flip("vacancy-backup", false, NOW - HOUR)
    const { health, problems } = await tick(github({}), NOW, only)
    expect(health[0]).toMatchObject({
      state: "off",
      detail: "No backups are made while it is off."
    })
    expect(problems).toEqual([])
    expect(emails).toEqual([])
    expect(backUpCalls).toEqual([])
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
  const broken = github({ failure: iso(1), ending: "cancelled" })
  expect((await tick(broken)).emailError).toBe("Resend 403")
  mailWorks = true
  expect((await tick(broken, NOW + HOUR)).emailError).toBeNull()
  expect(emails).toHaveLength(1)
})

it("proves that emails work again when the problem is gone by then", async () => {
  mailWorks = false
  await tick(github({ failure: iso(1), ending: "cancelled" }))
  const fine = github({ success: iso(-1) })
  expect((await tick(fine, NOW + HOUR)).emailError).toBe("Resend 403")
  mailWorks = true
  expect((await tick(fine, NOW + 2 * HOUR)).emailError).toBeNull()
  expect(emails).toHaveLength(1)
  expect(emails[0]).toContain("could not be sent: Resend 403")
  await tick(fine, NOW + 3 * HOUR)
  expect(emails).toHaveLength(1)
})

describe("starting pipelines on time", () => {
  // Due at 8 am. NOW is noon.
  const DUE = NOW - 4 * HOUR
  const yesterday = { success: iso(24), newest: iso(24) }
  const listed = (code: string, ...indexes: string[]) =>
    sqlite
      .prepare("INSERT INTO vacancy_latest VALUES ('2030_2', ?, ?, ?)")
      .run(
        code,
        NOW,
        JSON.stringify(Object.fromEntries(indexes.map((i) => [i, [1, 0]])))
      )

  beforeEach(() => {
    started = []
  })

  it("starts one that is due, once", async () => {
    await tick(github(yesterday), DUE - HOUR)
    expect(started).toEqual([])
    const state = await tick(github(yesterday))
    expect(started).toEqual(["courses.yml"])
    expect(state.starts.at).toEqual({ courses: NOW })
    // Still running, or failed: not again until tomorrow.
    await tick(github(yesterday), NOW + HOUR)
    expect(started).toHaveLength(1)
    const next = github({ ...yesterday, success: iso(0) })
    const { starts } = await tick(next, NOW + 21 * HOUR)
    expect(started).toHaveLength(2)
    // For /cmd, which would otherwise say that a person started them.
    expect(starts.bySite).toEqual({ courses: [NOW, NOW + 21 * HOUR] })
  })

  it("leaves one that GitHub has already started", async () => {
    await tick(github({ ...yesterday, newest: iso(1) }))
    const ran = github({ success: iso(1), newest: iso(1) })
    const { starts } = await tick(ran, NOW + HOUR)
    expect(started).toEqual([])
    expect(starts.bySite).toEqual({})
  })

  it("starts nothing that is off, or while GitHub cannot be read", async () => {
    await tick(down)
    await tick(github(yesterday), NOW, [pipeline({ enabled: false })])
    await tick(github(yesterday), NOW, [liveCheck, walks])
    await flip("courses", false, NOW - HOUR)
    await tick(github(yesterday))
    expect(started).toEqual([])
  })

  it("does not take GitHub's own late run for a second refresh", async () => {
    await tick(github({ success: iso(3), event: "workflow_dispatch" }))
    // It passed two hours later by doing nothing.
    const late = { success: iso(1), event: "schedule" }
    const { health } = await tick(github(late), NOW + HOUR)
    expect(health[0].lastOkAt).toBe(NOW - 3 * HOUR)
    // The first run of the day did the work, whoever started it.
    const next = github({ success: iso(-22), event: "schedule" })
    const tomorrow = await tick(next, NOW + 23 * HOUR)
    expect(tomorrow.health[0].lastOkAt).toBe(NOW + 22 * HOUR)
  })

  it("emails when it could not start them for an hour", async () => {
    startError = "GitHub 401: Bad credentials"
    await tick(github(yesterday))
    expect(emails).toEqual([])
    await tick(github(yesterday), NOW + HOUR)
    expect(emails).toHaveLength(1)
    expect(emails[0]).toContain("NTUMods problem: Automatic starts")
    expect(emails[0]).toContain("GitHub 401: Bad credentials")
    // GitHub's own run came round, which does not mend the token.
    const ran = github({ success: iso(-1), newest: iso(-1) })
    await tick(ran, NOW + 2 * HOUR)
    expect(emails).toHaveLength(1)
    startError = null
    await tick(ran, NOW + 21 * HOUR)
    expect(started).toEqual(["courses.yml"])
    expect(emails[1]).toContain("NTUMods fixed: Automatic starts")
  })

  it("still emails about one that cannot start when another can", async () => {
    const both = [
      pipeline({}),
      pipeline({ id: "calendar", workflow: "calendar.yml" })
    ]
    startError = "GitHub 422: Workflow is disabled"
    failsToStart = "courses.yml"
    await tick(github(yesterday), NOW, both)
    expect(started).toEqual(["calendar.yml"])
    await tick(github(yesterday), NOW + HOUR, both)
    expect(emails[0]).toContain("GitHub 422: Workflow is disabled")
  })

  it("refreshes the courses once when NTU adds an index", async () => {
    classes = { AB1000: { "10001": {} } }
    listed("AB1000", "10001")
    // Dropped by NTU, so not new.
    listed("CD2000", "20001")
    const today = { success: iso(4), newest: iso(4) }
    const before = await tick(github(today))
    expect(before.starts.newClasses).toEqual({})
    expect(before.health[0].detail).toBeUndefined()

    sqlite.exec("DELETE FROM vacancy_latest")
    listed("AB1000", "10001", "10002")
    const state = await tick(github(today), NOW + HOUR)
    expect(started).toEqual(["courses.yml"])
    expect(state.starts.newClasses).toEqual({ "AB1000:10002": NOW + HOUR })
    expect(state.health[0].detail).toContain("in AB1000.")
    // Found, and waiting in a pull request, or not in NTU's schedule at all.
    const refreshed = github({ success: iso(-1) })
    await tick(refreshed, NOW + 9 * HOUR)
    expect(started).toHaveLength(1)
    classes.AB1000["10002"] = {}
    const live = await tick(refreshed, NOW + 10 * HOUR)
    expect(live.starts.newClasses).toEqual({})
    // Not read since yesterday, so it may be gone by now.
    delete classes.AB1000["10002"]
    const old = await tick(refreshed, NOW + 25 * HOUR)
    expect(old.starts.newClasses).toEqual({})
  })
})

describe("a problem that stays", () => {
  const broken = github({ failure: iso(1), ending: "cancelled" })
  const DAY = 24 * HOUR

  it("is sent again each week until it is fixed", async () => {
    await tick(broken)
    await tick(broken, NOW + 6 * DAY)
    expect(emails).toHaveLength(1)
    await tick(broken, NOW + 7 * DAY)
    expect(emails).toHaveLength(2)
    expect(emails[1]).toContain("NTUMods still needs you: Courses")
    expect(emails[1]).toContain("stopped before it finished")
    expect(emails[1]).toContain("Open for 7 days.")
    await tick(broken, NOW + 13 * DAY)
    expect(emails).toHaveLength(2)
    await tick(broken, NOW + 14 * DAY)
    expect(emails).toHaveLength(3)
  })

  it("is listed in an email about something else", async () => {
    await tick(broken)
    expect(emails).toHaveLength(1)
    routerError = "MazeMap 503"
    const both = [pipeline({}), walks]
    await tick(broken, NOW + HOUR, both)
    await tick(broken, NOW + 2 * HOUR, both)
    expect(emails[1]).toContain("NTUMods problem: Walking routes")
    expect(emails[1]).toMatch(/Still open:\s+Courses: .* Open for 2 hours\./)
  })
})
