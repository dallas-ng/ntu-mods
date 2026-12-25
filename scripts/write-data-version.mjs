import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { semesterVersions } from "./db/lib/versions.mjs"
import { hashDir } from "./hash-dir.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const DATA_DIR = path.join(ROOT, "src/data/api")
const OUT = path.join(ROOT, "dist/client")

const version = await hashDir(DATA_DIR)

await fs.mkdir(OUT, { recursive: true })
await fs.writeFile(
  path.join(OUT, "data-version.json"),
  JSON.stringify({ version }) + "\n"
)
// Apart, because every visitor's browser reads the file above.
await fs.writeFile(
  path.join(OUT, "semester-versions.json"),
  JSON.stringify(semesterVersions(DATA_DIR)) + "\n"
)
console.log(`[data-version] ${version}`)
