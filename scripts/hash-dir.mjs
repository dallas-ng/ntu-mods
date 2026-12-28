import crypto from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"

async function listFiles(dir, prefix = "") {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      files.push(...(await listFiles(path.join(dir, entry.name), relative)))
    } else if (entry.isFile()) {
      files.push(relative)
    }
  }
  return files
}

/**
 * SHA-256 over every file's relative path and bytes, in sorted order, leaving
 * out the relative paths in `skip`. One ending in "/" is a whole folder.
 */
export async function hashDir(dir, skip = []) {
  const files = (await listFiles(dir))
    .filter(
      (relative) =>
        !skip.some((entry) =>
          entry.endsWith("/") ? relative.startsWith(entry) : relative === entry
        )
    )
    .sort()
  const hash = crypto.createHash("sha256")
  for (const relative of files) {
    hash.update(relative)
    hash.update(await fs.readFile(path.join(dir, relative)))
  }
  return hash.digest("hex")
}
