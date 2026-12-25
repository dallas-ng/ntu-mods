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
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const press = (intent: string, fields: Record<string, string>) => {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) form.set(name, value)
  return runAdminAction(intent, form)
}

/** Whether the pipeline does any work, started the way it is in production. */
async function works(id: string): Promise<boolean> {
  const pipeline = PIPELINES.find((p) => p.id === id)
  if (pipeline?.runsOn === "github") {
    const get = async () =>
      getPipelines({} as Parameters<typeof getPipelines>[0])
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
      { scheduledTime: Date.parse("2030-12-04T04:00:00Z") } as never,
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

  it("logs a change once", async () => {
    await press("switch-off", { pipeline: "courses" })
    await press("switch-off", { pipeline: "courses" })
    expect(await recentEvents(d1(sqlite), 10)).toMatchObject([
      { pipeline: "courses", action: "off" }
    ])
  })
})

describe("Run now and Publish again", () => {
  const sent = () => {
    const [url, init] = upstream.mock.calls[0]
    return { url, body: JSON.parse(init.body), headers: init.headers }
  }

  it("start the workflow with the run token and log it", async () => {
    env.GITHUB_RUN_TOKEN = "run-token"
    expect(await press("run", { pipeline: "courses" })).toBe("run-started")
    expect(sent().url).toMatch(/\/workflows\/data-refresh\.yml\/dispatches$/)
    expect(sent().body).toEqual({ ref: "main", inputs: {} })
    expect(sent().headers.Authorization).toBe("Bearer run-token")
    upstream.mockClear()
    const semester = "2026_2"
    expect(await press("publish", { pipeline: "publish", semester })).toBe(
      "run-started"
    )
    expect(sent().body).toEqual({
      ref: "main",
      inputs: { semester: "2026;2" }
    })
    expect(await recentEvents(d1(sqlite), 10)).toMatchObject([
      { pipeline: "publish", action: "publish", detail: "2026;2" },
      { pipeline: "courses", action: "run", detail: null }
    ])
  })

  it("start nothing when off, without a token, or for a bad semester", async () => {
    expect(await press("run", { pipeline: "courses" })).toBe("action-failed")
    env.GITHUB_RUN_TOKEN = "run-token"
    await press("switch-off", { pipeline: "courses" })
    expect(await press("run", { pipeline: "courses" })).toBe("action-failed")
    expect(await press("run", { pipeline: "vacancies" })).toBe("action-failed")
    for (const fields of [
      { pipeline: "publish", semester: "2026;2; rm" },
      { pipeline: "calendar", semester: "2026_2" }
    ])
      expect(await press("publish", fields)).toBe("action-failed")
    expect(upstream).not.toHaveBeenCalled()
  })
})
