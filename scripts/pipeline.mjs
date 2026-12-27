#!/usr/bin/env node
// The one way to run a data pipeline. pipelines/registry.json lists them all.
//
//   pnpm pipelines list             every pipeline
//   pnpm pipelines status           how each one is doing on the live site
//   pnpm pipelines run <id> [args]  run one, here or in GitHub Actions
//   pnpm pipelines gate <id>        fail unless it is on, for a workflow that
//                                   does its own work
//
// `run` and `gate` ask the live site whether the pipeline is switched on in
// /cmd, and do nothing when that cannot be read. The site starts the refreshes
// itself, so `run` also does nothing when GitHub's schedule comes round after a
// good run. In GitHub Actions it writes a `status` output: ok, ntu-down, failed
// or nothing. Zero npm dependencies, so a workflow can call it before any
// install.
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

const ROOT = path.resolve(import.meta.dirname, "..")
const SITE = process.env.PIPELINES_ORIGIN || "https://ntumods.com"
/** The scrapers' exit code for "NTU's site is down". */
const NTU_DOWN = 75
/** The watchdog stops from 9:35pm to 9:05am, a gap of 11 and a half hours. */
const WATCHDOG_MAX_AGE_MS = 13 * 3_600_000

/** @type {{ pipelines: import("../src/lib/pipelines").RegistryEntry[] }} */
export const { pipelines } = JSON.parse(
  fs.readFileSync(path.join(ROOT, "pipelines/registry.json"), "utf8")
)

export function findPipeline(id) {
  const pipeline = pipelines.find((p) => p.id === id)
  if (!pipeline) {
    throw new Error(
      `No pipeline "${id}" in pipelines/registry.json. Known: ${pipelines.map((p) => p.id).join(", ")}`
    )
  }
  return pipeline
}

export const statusFor = (exitCode) =>
  exitCode === 0 ? "ok" : exitCode === NTU_DOWN ? "ntu-down" : "failed"

/** GET /api/pipelines, tried three times: one slow answer must not stop a run. */
async function readSite(get, pauseMs) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await get(`${SITE}/api/pipelines`, {
        signal: AbortSignal.timeout(15_000)
      })
      if (res.ok) return await res.json()
      throw new Error(`HTTP ${res.status}`)
    } catch (error) {
      if (attempt === 3) {
        throw new Error(
          `${SITE}/api/pipelines could not be read: ${error.message}`,
          { cause: error }
        )
      }
      await new Promise((resolve) => setTimeout(resolve, pauseMs))
    }
  }
}

/** Why nothing should run now, or null when it should. */
async function whyNot(pipeline, get, pauseMs) {
  if (!pipeline.enabled) return "off in pipelines/registry.json"
  const live = (await readSite(get, pauseMs)).pipelines.find(
    (p) => p.id === pipeline.id
  )
  // A pipeline added in this commit is not on the live site until it deploys.
  if (live && typeof live.enabled !== "boolean")
    throw new Error(`${SITE}/api/pipelines does not say if it is on.`)
  if (live?.enabled === false) return "off in /cmd"
  return process.env.GITHUB_EVENT_NAME === "schedule" && live?.alreadyRan
    ? "done: the site already started it, and it worked"
    : null
}

function report(status) {
  if (process.env.GITHUB_OUTPUT)
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `status=${status}\n`)
}

/**
 * @typedef {object} Deps
 * @property {(
 *   bin: string,
 *   args: string[],
 *   options: object
 * ) => { status: number | null; error?: Error }} [exec]
 * @property {(url: string, init?: RequestInit) => Promise<Response>} [get]
 * @property {number} [pauseMs] Between tries to read the site
 */

/**
 * Runs the pipeline's command, checks the files it wrote against
 * pipelines/formats.json, and returns the exit code.
 *
 * @param {string} id
 * @param {string[]} [args]
 * @param {Deps} [deps]
 */
export async function run(
  id,
  args = [],
  { exec = spawnSync, get = fetch, pauseMs = 5000 } = {}
) {
  const pipeline = findPipeline(id)
  if (!pipeline.command) {
    throw new Error(`${pipeline.name} has no command: it runs inside the site.`)
  }
  const reason = await whyNot(pipeline, get, pauseMs)
  if (reason) {
    console.log(`${pipeline.name} is ${reason}. Nothing ran.`)
    report("nothing")
    return 0
  }
  const [bin, ...rest] = pipeline.command
  const options = { cwd: ROOT, stdio: "inherit" }
  const result = exec(bin, [...rest, ...args], options)
  if (result.error) console.error(result.error.message)
  let code = result.status ?? 1
  // The last word on what a run wrote, whichever scraper wrote it.
  if (
    code === 0 &&
    pipeline.writes.some((file) => file.startsWith("src/data/"))
  )
    code = exec("python3", ["scraper/formats.py"], options).status ?? 1
  report(statusFor(code))
  return code
}

/**
 * Exit 1 unless the pipeline is on, so the workflow stops here.
 *
 * @param {string} id
 * @param {Deps} [deps]
 */
export async function gate(id, { get = fetch, pauseMs = 5000 } = {}) {
  const pipeline = findPipeline(id)
  const reason = await whyNot(pipeline, get, pauseMs)
  if (!reason) return 0
  console.error(
    `${pipeline.name} is ${reason}. Nothing ran. After switching it on, use "Run now" on /cmd.`
  )
  return 1
}

function list() {
  for (const p of pipelines) {
    const when = p.schedule
      ? `cron ${p.schedule} UTC`
      : p.runsOn === "manual"
        ? "by hand"
        : "on demand"
    console.log(
      `${p.id.padEnd(20)} ${p.enabled ? "on " : "off"}  ${when.padEnd(26)} ${p.source}`
    )
  }
}

/**
 * Exit 1 when the site is not sending alerts, so GitHub's email says so.
 *
 * @param {number} [now]
 * @param {Deps} [deps]
 */
export async function status(
  now = Date.now(),
  { get = fetch, pauseMs = 5000 } = {}
) {
  const {
    watchdogAt,
    emailWorking,
    pipelines: live
  } = await readSite(get, pauseMs)
  for (const p of live) {
    const last = p.lastOkAt ? `last good run ${p.lastOkAt}` : ""
    console.log(`${p.id.padEnd(20)} ${p.state.padEnd(10)} ${last}`.trimEnd())
  }
  const age = now - Date.parse(watchdogAt)
  if (!(age < WATCHDOG_MAX_AGE_MS)) {
    console.error(
      `The watchdog ${watchdogAt ? `last ran ${watchdogAt}` : "has never run"}, so no alerts are being sent.`
    )
    return 1
  }
  console.log(`Watchdog last ran ${watchdogAt}.`)
  if (!emailWorking) {
    console.error("Alert emails are not going out. See Alerts on /cmd.")
    return 1
  }
  return 0
}

async function main([command, id, ...args]) {
  if (command === "list") return list()
  if (command === "status") return status()
  if (command === "gate" && id) return gate(id)
  if (command === "run" && id)
    return run(id, args[0] === "--" ? args.slice(1) : args)
  console.error(
    "Usage: pnpm pipelines list | status | run <id> [args] | gate <id>"
  )
  return 2
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  try {
    process.exitCode = (await main(process.argv.slice(2))) ?? 0
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
