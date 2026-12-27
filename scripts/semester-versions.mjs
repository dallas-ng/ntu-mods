import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"

const API = path.resolve(import.meta.dirname, "../src/data/api")

/** A short hash of data files, the same wherever the same data is. */
function versionOf(files) {
  const existing = files.filter((file) => fs.existsSync(file))
  if (!existing.length) return "none"
  const hash = crypto.createHash("sha256")
  for (const file of existing) hash.update(fs.readFileSync(file))
  return hash.digest("hex").slice(0, 16)
}

/**
 * Which data each semester has. The website and the archive each keep this from
 * their own build: the watchdog compares the two
 * (src/lib/server/pipelines/match.ts) and scripts/verify-archive.mjs compares
 * both with main.
 *
 * @returns {Record<string, { courses: string; exams: string }>} by "2026_2"
 */
export function semesterVersions(api = API) {
  const file = (kind, sem) => path.join(api, kind, `${sem}.json`)
  const sems = fs
    .readdirSync(path.join(api, "metadata"))
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -".json".length))
    .sort()
  return Object.fromEntries(
    sems.map((sem) => [
      sem,
      {
        courses: versionOf([file("metadata", sem), file("indexes", sem)]),
        exams: versionOf([file("exams", sem)])
      }
    ])
  )
}
