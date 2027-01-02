import { env } from "cloudflare:workers"
import { readdirSync, readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from "vitest"

// Test files share loaded modules, so take and leave a fresh worker.
vi.hoisted(() => vi.resetModules())
afterAll(() => {
  vi.resetModules()
})

vi.mock("@astrojs/cloudflare/entrypoints/server", () => ({
  default: { fetch: vi.fn() }
}))
vi.mock("@/lib/server/vacancy/sweep", () => ({
  runVacancySweep: vi.fn(async () => ({ status: "idle" }))
}))
vi.mock("@/lib/server/mcp/runtime", () => ({ handleMcpRequest: vi.fn() }))

import { GET as getPipelines } from "@/astro/pages/api/pipelines"
import { GET as getWalk } from "@/astro/pages/api/walk"
import { PIPELINES } from "@/lib/pipelines"
import { runAdminAction } from "@/lib/server/admin/actions"
import { hasSwitch, recentEvents } from "@/lib/server/pipelines/switches"
import { runVacancySweep } from "@/lib/server/vacancy/sweep"
import worker from "@/worker"

import { gate, run } from "../../../../scripts/pipeline.mjs"
import { d1 } from "../../../fixtures/d1"

let sqlite: DatabaseSync
let upstream: ReturnType<typeof vi.fn>

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:")
  for (const file of readdirSync("db/migrations").sort())
    sqlite.exec(readFileSync(`db/migrations/${file}`, "utf8"))
  env.DB = d1(sqlite)
  upstream = vi.fn(async () => new Response(null, { status: 204 }))
  vi.stubGlobal("fetch", upstream)
  vi.stubGlobal("caches", {
    default: { match: async () => undefined, put: vi.fn() }
  })
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  sqlite.close()
  delete env.DB
  delete env.GITHUB_RUN_TOKEN
  delete env.BACKUPS
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const press = (intent: string, fields: Record<string, string>) =>
  runAdminAction(intent, new URLSearchParams(fields))

/** Whether the pipeline does any work, started the way it is in production. */
async function works(id: string): Promise<boolean> {
  const pipeline = PIPELINES.find((p) => p.id === id)
  if (pipeline?.runsOn === "github") {
    const get = async () =>
      getPipelines({
        request: new Request("https://ntumods.com/api/pipelines")
      } as Parameters<typeof getPipelines>[0])
    if (!pipeline.command) return (await gate(id, { get })) === 0
    const exec = vi.fn(() => ({ status: 0 }))
    await run(id, [], { get, exec })
    return exec.mock.calls.length > 0
  }
  if (id === "vacancies") {
    vi.mocked(runVacancySweep).mockClear()
    const waiting: Promise<unknown>[] = []
    const ctx = { waitUntil: (p: Promise<unknown>) => waiting.push(p) }
    await worker.scheduled(
      { scheduledTime: Date.parse("2027-01-12T04:00:00Z") } as never,
      env as never,
      ctx as never
    )
    await Promise.all(waiting)
    return vi.mocked(runVacancySweep).mock.calls.length > 0
  }
  if (id === "walks") {
    upstream.mockClear()
    const url = new URL(
      "https://ntumods.com/api/walk?a=103.680353,1.346624,1&b=103.681,1.3465,1"
    )
    await getWalk({ url, request: new Request(url) } as Parameters<
      typeof getWalk
    >[0])
    return upstream.mock.calls.length > 0
  }
  if (id === "vacancy-backup") {
    const list = vi.fn(async () => ({
      objects: [
        {
          key: "vacancy-history-2030-12-03T0000Z.csv.gz",
          uploaded: new Date("2030-12-03T00:00:00Z")
        }
      ]
    }))
    env.BACKUPS = {
      list,
      get: async () => null,
      head: async () => null,
      put: async () => {
        throw new Error("not due")
      },
      delete: async () => {}
    }
    const waiting: Promise<unknown>[] = []
    const ctx = { waitUntil: (p: Promise<unknown>) => waiting.push(p) }
    await worker.scheduled(
      {
        cron: "* 1-13 * * *",
        scheduledTime: Date.parse("2030-12-04T01:15:00Z")
      } as never,
      env as never,
      ctx as never
    )
    await Promise.all(waiting)
    delete env.BACKUPS
    return list.mock.calls.length > 0
  }
  throw new Error(`No way to start "${id}" here. Add one.`)
}

describe("the switch on /cmd", () => {
  it.each(PIPELINES.filter(hasSwitch).map((p) => p.id))(
    "stops %s and starts it again",
    async (pipeline) => {
      expect(await works(pipeline)).toBe(true)
      expect(await press("switch-off", { pipeline })).toBe("switched-off")
      expect(await works(pipeline)).toBe(false)
      expect(await press("switch-on", { pipeline })).toBe("switched-on")
      expect(await works(pipeline)).toBe(true)
    }
  )

  it("cannot turn on what the registry has off, nor an unknown pipeline", async () => {
    for (const pipeline of ["blood-parity", "terrain", "made-up"])
      expect(await press("switch-on", { pipeline })).toBe("action-failed")
    expect(await recentEvents(d1(sqlite), 10)).toEqual([])
  })

  it.each(["vacancies", "courses"])(
    "leaves %s on before migration 0007, and says that switching failed",
    async (pipeline) => {
      sqlite.exec("DROP TABLE pipeline_events")
      expect(await works(pipeline)).toBe(true)
      expect(await press("switch-off", { pipeline })).toBe("action-failed")
    }
  )

  it("counts as off while the database cannot be read", async () => {
    sqlite.exec("ALTER TABLE pipeline_events RENAME COLUMN action TO other")
    expect(await works("vacancies")).toBe(false)
  })

  it("logs a change once", async () => {
    await press("switch-off", { pipeline: "courses" })
    await press("switch-off", { pipeline: "courses" })
    expect(await recentEvents(d1(sqlite), 10)).toMatchObject([
      { pipeline: "courses", action: "off" }
    ])
  })
})

describe("Run now", () => {
  const sent = () => {
    const [url, init] = upstream.mock.calls[0]
    return { url, body: JSON.parse(init.body), headers: init.headers }
  }

  it("starts the workflow with the run token and logs it", async () => {
    env.GITHUB_RUN_TOKEN = "run-token"
    expect(await press("run", { pipeline: "courses" })).toBe("run-started")
    expect(sent().url).toMatch(/\/workflows\/courses\.yml\/dispatches$/)
    expect(sent().body).toEqual({ ref: "main" })
    expect(sent().headers.Authorization).toBe("Bearer run-token")
    expect(await recentEvents(d1(sqlite), 10)).toMatchObject([
      { pipeline: "courses", action: "run" }
    ])
  })

  it("starts nothing when off, or without a token", async () => {
    expect(await press("run", { pipeline: "courses" })).toBe("action-failed")
    env.GITHUB_RUN_TOKEN = "run-token"
    await press("switch-off", { pipeline: "courses" })
    expect(await press("run", { pipeline: "courses" })).toBe("action-failed")
    expect(await press("run", { pipeline: "vacancies" })).toBe("action-failed")
    expect(upstream).not.toHaveBeenCalled()
  })
})

describe("the cron that starts the refreshes", () => {
  // 01:15 UTC is 9:15 am in Singapore, when they are due.
  it.each([
    ["01:05", true],
    ["01:14", false],
    ["01:15", true],
    ["01:16", false],
    ["02:05", true],
    ["02:15", false],
    ["02:35", false]
  ])("at %s UTC checks the pipelines: %s", async (time, checked) => {
    const waiting: Promise<unknown>[] = []
    await worker.scheduled(
      {
        cron: "* 1-13 * * *",
        scheduledTime: Date.parse(`2030-12-04T${time}:00Z`)
      } as never,
      env as never,
      { waitUntil: (p: Promise<unknown>) => waiting.push(p) } as never
    )
    await Promise.all(waiting)
    const row = sqlite
      .prepare("SELECT 1 FROM vacancy_state WHERE key = 'watchdog'")
      .get()
    expect(row !== undefined).toBe(checked)
  })
})
