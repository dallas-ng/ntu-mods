import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { gate, pipelines, run, status } from "../../scripts/pipeline.mjs"

let dir: string
let output: string

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "pipeline-"))
  output = path.join(dir, "output")
  writeFileSync(output, "")
  vi.stubEnv("GITHUB_OUTPUT", output)
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  rmSync(dir, { recursive: true })
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const exits = (status: number | null) => vi.fn(() => ({ status }))
const site = (body: unknown, code = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status: code }))
const live = {
  watchdogAt: "2030-12-04T03:35:00Z",
  emailWorking: true,
  pipelines: [{ id: "courses", enabled: true, state: "ok", lastOkAt: null }]
}
const on = { get: site(live), pauseMs: 0 }
const off = {
  get: site({ pipelines: [{ id: "courses", enabled: false }] }),
  pauseMs: 0
}

describe("pipeline run", () => {
  it.each([
    [0, 0, "ok"],
    [75, 75, "ntu-down"],
    [1, 1, "failed"],
    // Killed by a signal.
    [null, 1, "failed"]
  ])("exit %s gives %s and says %s", async (child, code, word) => {
    expect(await run("courses", [], { ...on, exec: exits(child) })).toBe(code)
    expect(readFileSync(output, "utf8")).toBe(`status=${word}\n`)
  })

  it("passes extra arguments to the pipeline's own command", async () => {
    const exec = exits(0)
    await run("courses", ["--accept-drop"], { ...on, exec })
    const command = pipelines.find((p) => p.id === "courses")?.command ?? []
    expect(exec).toHaveBeenCalledWith(
      command[0],
      [...command.slice(1), "--accept-drop"],
      expect.anything()
    )
  })

  it("fails when what was written is in the wrong format", async () => {
    const exec = vi.fn((_bin: string, [script]: string[]) => ({
      status: script === "scraper/formats.py" ? 1 : 0
    }))
    expect(await run("courses", [], { ...on, exec })).toBe(1)
    expect(exec).toHaveBeenCalledTimes(2)
    expect(readFileSync(output, "utf8")).toBe("status=failed\n")
  })

  it("runs nothing when switched off on /cmd", async () => {
    const exec = exits(0)
    expect(await run("courses", [], { ...off, exec })).toBe(0)
    expect(exec).not.toHaveBeenCalled()
    expect(readFileSync(output, "utf8")).toBe("status=nothing\n")
  })

  it("leaves out GitHub's late run when the site was first", async () => {
    const exec = exits(0)
    const ran = {
      get: site({
        pipelines: [{ id: "courses", enabled: true, alreadyRan: true }]
      }),
      pauseMs: 0
    }
    vi.stubEnv("GITHUB_EVENT_NAME", "schedule")
    expect(await run("courses", [], { ...ran, exec })).toBe(0)
    expect(exec).not.toHaveBeenCalled()
    expect(readFileSync(output, "utf8")).toBe("status=nothing\n")
    // Started by hand or by the site, it always runs.
    vi.stubEnv("GITHUB_EVENT_NAME", "workflow_dispatch")
    ran.get.mockClear()
    await run("courses", [], { ...ran, exec })
    expect(exec).toHaveBeenCalled()
  })

  it("runs nothing when the switch cannot be read", async () => {
    const exec = exits(0)
    const get = site({}, 503)
    const attempt = run("courses", [], { get, pauseMs: 0, exec })
    await expect(attempt).rejects.toThrow(/could not be read: HTTP 503/)
    expect(get).toHaveBeenCalledTimes(3)
    expect(exec).not.toHaveBeenCalled()
  })

  it("runs nothing for a pipeline that is off in the registry", async () => {
    const courses = pipelines.find((p) => p.id === "courses")
    if (!courses) throw new Error("no courses pipeline")
    courses.enabled = false
    try {
      const exec = exits(0)
      expect(await run("courses", [], { ...on, exec })).toBe(0)
      expect(exec).not.toHaveBeenCalled()
      expect(readFileSync(output, "utf8")).toBe("status=nothing\n")
    } finally {
      courses.enabled = true
    }
  })

  it("refuses a pipeline that is not in the registry", async () => {
    await expect(run("made-up", [], on)).rejects.toThrow(/made-up/)
  })
})

describe("pipeline gate", () => {
  it("stops a workflow unless its pipeline is on", async () => {
    expect(await gate("courses", on)).toBe(0)
    expect(await gate("courses", off)).toBe(1)
    const unreadable = { get: site({}, 503), pauseMs: 0 }
    await expect(gate("courses", unreadable)).rejects.toThrow(/HTTP 503/)
  })
})

describe("pipeline status", () => {
  const now = Date.parse("2030-12-04T04:00:00Z")
  const check = (body: unknown, code?: number) =>
    status(now, { get: site(body, code), pauseMs: 0 })

  it("passes only while the site can send alerts", async () => {
    expect(await check(live)).toBe(0)
    expect(await check({ ...live, emailWorking: false })).toBe(1)
    expect(await check({ ...live, watchdogAt: null })).toBe(1)
    const old = "2030-12-03T03:35:00Z"
    expect(await check({ ...live, watchdogAt: old })).toBe(1)
    await expect(check({}, 503)).rejects.toThrow(/HTTP 503/)
  })
})
