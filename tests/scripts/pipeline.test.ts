import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { pipelines, run, status } from "../../scripts/pipeline.mjs"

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

describe("pipeline run", () => {
  it.each([
    [0, 0, "ok"],
    [75, 75, "ntu-down"],
    [1, 1, "failed"],
    // Killed by a signal.
    [null, 1, "failed"]
  ])("exit %s gives %s and says %s", (child, code, word) => {
    expect(run("courses", [], exits(child))).toBe(code)
    expect(readFileSync(output, "utf8")).toBe(`status=${word}\n`)
  })

  it("passes extra arguments to the pipeline's own command", () => {
    const exec = exits(0)
    run("courses", ["--accept-drop"], exec)
    const command = pipelines.find((p) => p.id === "courses")?.command ?? []
    expect(exec).toHaveBeenCalledWith(
      command[0],
      [...command.slice(1), "--accept-drop"],
      expect.anything()
    )
  })

  it("runs nothing for a pipeline that is off", () => {
    const courses = pipelines.find((p) => p.id === "courses")
    if (!courses) throw new Error("no courses pipeline")
    courses.enabled = false
    try {
      const exec = exits(0)
      expect(run("courses", [], exec)).toBe(0)
      expect(exec).not.toHaveBeenCalled()
      expect(readFileSync(output, "utf8")).toBe("status=off\n")
    } finally {
      courses.enabled = true
    }
  })

  it("refuses a pipeline that is not in the registry", () => {
    expect(() => run("made-up", [], exits(0))).toThrow(/made-up/)
  })
})

describe("pipeline status", () => {
  const now = Date.parse("2030-12-04T04:00:00Z")
  const site = (body: unknown, code = 200) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status: code }))
  const live = {
    watchdogAt: "2030-12-04T03:35:00Z",
    emailWorking: true,
    pipelines: [{ id: "courses", state: "ok", lastOkAt: null, detail: null }]
  }

  it("passes only while the site can send alerts", async () => {
    expect(await status(now, site(live))).toBe(0)
    expect(await status(now, site({ ...live, emailWorking: false }))).toBe(1)
    expect(await status(now, site({ ...live, watchdogAt: null }))).toBe(1)
    const old = "2030-12-03T03:35:00Z"
    expect(await status(now, site({ ...live, watchdogAt: old }))).toBe(1)
    expect(await status(now, site({}, 503))).toBe(1)
  })
})
