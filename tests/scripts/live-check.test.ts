import { spawnSync } from "node:child_process"
import { expect, it } from "vitest"

/**
 * Runs the script against a fake site whose script file is missing for the
 * first `broken` attempts, without waiting between them.
 */
function liveCheck(broken: number) {
  const stub = `
    import timers from "node:timers/promises"
    import { syncBuiltinESMExports } from "node:module"
    timers.setTimeout = async (ms) => console.log("WAIT " + ms)
    syncBuiltinESMExports()
    // Main has just changed, so the course data is not compared.
    Date.now = () => 0
    let attempt = 0
    const hit = { "x-archive-hit": "1", "content-type": "text/markdown" }
    globalThis.fetch = async (url) => {
      const { pathname } = new URL(url)
      if (pathname === "/api/archive-health") {
        attempt++
        return Response.json({ ok: true, archive: { samplePath: "/mods/A" } })
      }
      if (pathname === "/_astro/a.js")
        return new Response("", { status: attempt > ${broken} ? 200 : 404 })
      return new Response('<script src="/_astro/a.js">', { headers: hit })
    }`
  const { status, stdout } = spawnSync(
    process.execPath,
    [
      "--import",
      `data:text/javascript,${encodeURIComponent(stub)}`,
      "scripts/live-check.mjs"
    ],
    { encoding: "utf8" }
  )
  return { status, waits: stdout.match(/^WAIT 120000$/gm)?.length ?? 0 }
}

it("passes at once when the site is fine", () => {
  expect(liveCheck(0)).toEqual({ status: 0, waits: 0 })
})

it("tries again when a deploy is still settling", () => {
  expect(liveCheck(1)).toEqual({ status: 0, waits: 1 })
})

it("fails when the site stays broken", () => {
  expect(liveCheck(3)).toEqual({ status: 1, waits: 2 })
})
