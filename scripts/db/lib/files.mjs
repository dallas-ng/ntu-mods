import fs from "fs"
import path from "path"

export const ROOT = path.join(import.meta.dirname, "../../..")

export const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf-8"))
