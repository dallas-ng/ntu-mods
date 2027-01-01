#!/usr/bin/env node
/**
 * Post-deploy smoke test for the archive proxy (src/worker.ts).
 *
 * Node scripts/live-check.mjs [--url https://ntumods.com]
 *
 * Checks that a real archived offering is served from the archive worker
 * (X-Archive-Hit), that its HTML has no fallback marker (X-Archive-Fallback),
 * that its /_astro/* assets resolve, that the Markdown twin is served, and that
 * the website and the archive were both built from the course data in this
 * checkout. A failed check is tried again, because right after a deploy a page
 * and its files can come from different builds. Zero npm dependencies so it can
 * run in a minimal CI job.
 */

import { execFileSync } from "node:child_process"
import { setTimeout as sleep } from "node:timers/promises"

import { semesterVersions } from "./semester-versions.mjs"

const DEFAULT_ORIGIN = "https://ntumods.com"

function parseOrigin(argv) {
  let value = DEFAULT_ORIGIN
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--url") {
      value = argv[++i]
    } else if (arg.startsWith("--url=")) {
      value = arg.slice("--url=".length)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  if (!value) throw new Error("Missing value for --url")
  return value.replace(/\/+$/, "")
}

/** The builds of a merge take up to this long. */
const BUILD_MS = 60 * 60_000

/** Within the 10 minutes that live-check.yml allows. */
const ATTEMPTS = 3
const RETRY_MS = 2 * 60_000

let results = []

function check(name, ok, detail = "") {
  results.push({ name, ok })
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`)
  return ok
}

async function fetchWithCheck(name, url, init) {
  let res
  try {
    const timeout = AbortSignal.timeout(15_000)
    const signal = init?.signal
      ? AbortSignal.any([init.signal, timeout])
      : timeout
    res = await fetch(url, { ...init, signal })
  } catch (error) {
    check(name, false, `request failed: ${String(error)}`)
    return null
  }
  if (!res.ok) {
    check(name, false, `HTTP ${res.status}`)
  } else {
    check(name, true, `${res.status}`)
  }
  return res
}

/** Semesters whose data in `built` is not what this checkout has. */
function outOfDate(built) {
  if (!built) return ["every semester"]
  const main = semesterVersions()
  return [...new Set([...Object.keys(main), ...Object.keys(built)])].filter(
    (sem) =>
      main[sem]?.courses !== built[sem]?.courses ||
      main[sem]?.exams !== built[sem]?.exams
  )
}

/** Whether what is live was built from main's course data. */
async function verifyData(origin, archive) {
  const committed = execFileSync("git", ["log", "-1", "--format=%ct"], {
    encoding: "utf8"
  })
  if (Date.now() - Number(committed) * 1000 < BUILD_MS) {
    console.log("SKIP  course data: main changed within the hour")
    return
  }
  const res = await fetch(`${origin}/semester-versions.json`, {
    signal: AbortSignal.timeout(15_000)
  })
  const website = res.ok ? await res.json() : null
  for (const [name, built] of [
    ["website", website],
    ["old course pages", archive]
  ]) {
    const old = outOfDate(built)
    check(
      `${name} built from main's course data`,
      old.length === 0,
      old.length ? `not for ${old.join(", ")}` : ""
    )
  }
}

/** Runs every check once. Whether all of them passed. */
async function verify(origin) {
  results = []
  console.log(`Verifying archive proxy at ${origin}`)

  // 1. Archive health + sample path.
  const healthUrl = `${origin}/api/archive-health`
  const healthRes = await fetchWithCheck("archive-health", healthUrl)
  if (!healthRes) return false
  let health
  try {
    health = await healthRes.json()
  } catch (error) {
    check("archive-health JSON", false, String(error))
    return false
  }
  const healthOk = health?.ok === true
  check("archive-health ok", healthOk, `ok=${String(health?.ok)}`)
  const samplePath = health?.archive?.samplePath
  if (
    !healthOk ||
    typeof samplePath !== "string" ||
    !samplePath.startsWith("/")
  ) {
    check("archive-health samplePath", false, String(samplePath))
    return false
  }
  check("archive-health samplePath", true, samplePath)

  // 2. Archived offering HTML, hit header, no fallback header, asset links.
  const pageUrl = `${origin}${samplePath}`
  const pageRes = await fetchWithCheck("offering HTML", pageUrl)
  if (!pageRes) return false
  check(
    "offering X-Archive-Hit",
    pageRes.headers.get("x-archive-hit") === "1",
    `x-archive-hit=${pageRes.headers.get("x-archive-hit")}`
  )
  const fallbackHeader = pageRes.headers.get("x-archive-fallback")
  check(
    "offering no X-Archive-Fallback",
    fallbackHeader === null,
    fallbackHeader === null ? "" : `x-archive-fallback=${fallbackHeader}`
  )
  const html = await pageRes.text()
  const assetPaths = new Set()
  const assetPattern = /(?:\b(?:href|src)\s*=\s*["'])(\/_astro\/[^"'?#\s]+)/gi
  for (const match of html.matchAll(assetPattern)) {
    assetPaths.add(match[1])
  }
  check(
    "offering has /_astro assets",
    assetPaths.size > 0,
    `${assetPaths.size} found`
  )
  for (const assetPath of [...assetPaths].sort()) {
    await fetchWithCheck(`asset HEAD ${assetPath}`, `${origin}${assetPath}`, {
      method: "HEAD"
    })
  }

  // 3. Archived Markdown twin.
  const mdUrl = `${origin}${samplePath}.md`
  const mdRes = await fetchWithCheck("offering Markdown", mdUrl)
  if (mdRes) {
    check(
      "Markdown X-Archive-Hit",
      mdRes.headers.get("x-archive-hit") === "1",
      `x-archive-hit=${mdRes.headers.get("x-archive-hit")}`
    )
    const contentType = mdRes.headers.get("content-type") ?? ""
    check(
      "Markdown content-type",
      contentType.toLowerCase().includes("text/markdown"),
      contentType
    )
  }

  // 4. The course data itself.
  await verifyData(origin, health.archive.semesters)

  const failed = results.filter((r) => !r.ok)
  console.log(
    `\n${failed.length === 0 ? "All checks passed" : `${failed.length} check(s) failed`} (${results.length} total)`
  )
  return failed.length === 0
}

async function main() {
  const origin = parseOrigin(process.argv.slice(2))
  for (let attempt = 1; ; attempt++) {
    const passed = await verify(origin).catch((error) => {
      console.error(`Unexpected error: ${String(error)}`)
      return false
    })
    if (passed) return
    if (attempt === ATTEMPTS) process.exit(1)
    console.log(
      `\nAttempt ${attempt} of ${ATTEMPTS} failed. Trying again in ${RETRY_MS / 60_000} minutes.\n`
    )
    await sleep(RETRY_MS)
  }
}

main().catch((error) => {
  console.error(`Unexpected error: ${String(error)}`)
  process.exit(1)
})
