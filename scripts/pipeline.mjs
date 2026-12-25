#!/usr/bin/env node
// The one way to run a data pipeline. pipelines/registry.json lists them all.
//
//   pnpm pipeline list             every pipeline
//   pnpm pipeline status           how each one is doing on the live site
//   pnpm pipeline run <id> [args]  run one, here or in GitHub Actions
//
// In GitHub Actions `run` also writes a `status` output: ok, ntu-down, failed
// or off. Zero npm dependencies, so a workflow can call it before any install.
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

const ROOT = path.resolve(import.meta.dirname, "..")
const SITE = process.env.PIPELINES_ORIGIN || "https://ntumods.com"
/** The scrapers' exit code for "NTU's site is down". */
const NTU_DOWN = 75
/** The watchdog only runs from 9am to 10pm, so its longest gap is 11 hours. */
const WATCHDOG_MAX_AGE_MS = 12 * 3_600_000

/** @type {{ pipelines: import("../src/lib/pipelines").Pipeline[] }} */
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

function report(status) {
  if (process.env.GITHUB_OUTPUT)
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `status=${status}\n`)
}

/**
 * Runs the pipeline's command and returns its exit code.
 *
 * @param {string} id
 * @param {string[]} [args]
 * @param {(
 *   bin: string,
 *   args: string[],
 *   options: object
 * ) => { status: number | null; error?: Error }} [exec]
 */
export function run(id, args = [], exec = spawnSync) {
  const pipeline = findPipeline(id)
  if (!pipeline.enabled) {
    console.log(
      `${pipeline.name} is off in pipelines/registry.json. Nothing ran.`
    )
    report("off")
    return 0
  }
  if (!pipeline.command) {
    throw new Error(
      `${pipeline.name} has no command: it runs ${pipeline.runsOn === "worker" ? "inside the site" : `in ${pipeline.workflow}`}.`
    )
  }
  const [bin, ...rest] = pipeline.command
  const result = exec(bin, [...rest, ...args], { cwd: ROOT, stdio: "inherit" })
  if (result.error) console.error(result.error.message)
  const code = result.status ?? 1
  report(statusFor(code))
  return code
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

/** Exit 1 when the site is not sending alerts, so GitHub's email says so. */
export async function status(now = Date.now(), get = fetch) {
  const res = await get(`${SITE}/api/pipelines`, {
    signal: AbortSignal.timeout(15_000)
  })
  if (!res.ok) {
    console.error(`${SITE}/api/pipelines answered HTTP ${res.status}.`)
    return 1
  }
  const { watchdogAt, emailWorking, pipelines: live } = await res.json()
  for (const p of live) {
    const last = p.lastOkAt ? `last good run ${p.lastOkAt}` : ""
    console.log(
      [p.id.padEnd(20), p.state.padEnd(10), last, p.detail]
        .filter(Boolean)
        .join(" ")
    )
  }
  const age = now - Date.parse(watchdogAt)
  if (!(age < WATCHDOG_MAX_AGE_MS)) {
    console.error(
      `The watchdog last ran ${watchdogAt ?? "never"}, so no alerts are being sent.`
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
  if (command === "run" && id)
    return run(id, args[0] === "--" ? args.slice(1) : args)
  console.error("Usage: pnpm pipeline list | status | run <id> [args]")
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
