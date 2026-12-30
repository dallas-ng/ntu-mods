import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

import {
  buildCacheManifest,
  CACHE_MANIFEST_FILE
} from "./cache-manifest.mjs"
import { hashDir } from "./hash-dir.mjs"
import { semesterVersions } from "./semester-versions.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const DATA_DIR = path.join(ROOT, "src/data/api")
const OUT = path.join(ROOT, "dist/client")

const version = await hashDir(DATA_DIR)

await fs.mkdir(OUT, { recursive: true })
await fs.writeFile(
  path.join(OUT, "data-version.json"),
  JSON.stringify({ version }) + "\n"
)
// Apart, because every visitor's browser reads the file above. /cmd shows the
// counts.
const read = async (kind, sem) =>
  JSON.parse(
    await fs
      .readFile(path.join(DATA_DIR, kind, `${sem}.json`), "utf8")
      .catch(() => "{}")
  )
const semesters = {}
for (const [sem, versions] of Object.entries(semesterVersions(DATA_DIR))) {
  const indexes = Object.values(await read("indexes", sem))
  semesters[sem] = {
    ...versions,
    counts: {
      courses: Object.keys(await read("metadata", sem)).length,
      indexes: indexes.reduce((sum, i) => sum + Object.keys(i).length, 0),
      exams: Object.keys(await read("exams", sem)).length
    }
  }
}
await fs.writeFile(
  path.join(OUT, "semester-versions.json"),
  JSON.stringify(semesters) + "\n"
)
const coursesDir = await fs
  .stat(path.join(OUT, "data/api/courses"))
  .then(() => path.join(OUT, "data/api/courses"))
  .catch(() => path.join(ROOT, "public/data/api/courses"))
const cacheManifest = await buildCacheManifest({
  root: ROOT,
  clientDir: OUT,
  coursesDir
})
await fs.writeFile(
  path.join(OUT, CACHE_MANIFEST_FILE),
  JSON.stringify(cacheManifest) + "\n"
)
console.log(
  `[data-version] ${version} (${Object.keys(cacheManifest.courses).length} courses, ${Object.keys(cacheManifest.staticFiles).length} static files, ${Object.keys(cacheManifest.tags).length} route tags tracked)`
)
