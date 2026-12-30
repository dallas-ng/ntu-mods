#!/usr/bin/env node
// Copies the vacancy history to this repository's "backups" release, outside
// Cloudflare. NTU's page only shows the numbers of the moment, so a lost row
// cannot be scraped again.
//
//   pnpm pipelines run vacancy-backup                  make a backup
//   node scripts/vacancy-backup.mjs --to-sql <file>    print the SQL that puts
//                                                      a backup's rows back
//
// Every backup is the whole history. Rows are only ever added, so a new backup
// that lacks a row of the last one is refused, unless --accept-drop says the
// rows were removed on purpose. Zero npm dependencies.
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { gunzipSync, gzipSync } from "node:zlib"

const HISTORY_URL = "https://ntumods.com/api/vacancies/history"
const RELEASE = "backups"
const NOTES =
  "Weekly copies of the vacancy history, made by scripts/vacancy-backup.mjs. Each file holds all of it."
const KEEP = 8
const TRIES = 5

const COLUMNS = "sem,code,index_key,at,vacancies,waitlist"
/** No quotes or commas, so a row is safe in a CSV file and in SQL. */
const ROW = /^[^\s,'"]+,[^\s,'"]+,[^\s,'"]+,\d+,-?\d+,-?\d+$/
const FILE = /^vacancy-history-\d{4}-\d{2}-\d{2}T\d{4}Z\.csv\.gz$/

/** Each row as a line of the file. */
export const pack = (rows) => gzipSync([COLUMNS, ...rows, ""].join("\n"))

export function unpack(file) {
  const [columns, ...rows] = gunzipSync(file).toString().trimEnd().split("\n")
  const wrong = rows.find((row) => !ROW.test(row))
  if (columns !== COLUMNS || wrong !== undefined)
    throw new Error(`Not a vacancy history backup: ${wrong ?? columns}`)
  return rows
}

/** SQL that adds a backup's rows to vacancy_history, and changes no others. */
export function toSql(rows) {
  const statements = []
  for (let i = 0; i < rows.length; i += 500) {
    const values = rows.slice(i, i + 500).map((row) => {
      const [sem, code, index, ...numbers] = row.split(",")
      return `('${sem}','${code}','${index}',${numbers.join(",")})`
    })
    statements.push(
      `INSERT OR IGNORE INTO vacancy_history (${COLUMNS}) VALUES\n${values.join(",\n")};\n`
    )
  }
  return statements.join("")
}

async function readPage(after, get, pauseMs) {
  const url = `${HISTORY_URL}?after=${encodeURIComponent(after)}`
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await get(url, { signal: AbortSignal.timeout(30_000) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return await res.json()
    } catch (error) {
      if (attempt === TRIES)
        throw new Error(`${url} could not be read: ${error.message}`, {
          cause: error
        })
      await new Promise((resolve) => setTimeout(resolve, pauseMs))
    }
  }
}

async function readHistory(get, pauseMs) {
  const all = []
  let after = ""
  do {
    const { rows, next } = await readPage(after, get, pauseMs)
    const wrong = rows.find((row) => !ROW.test(row))
    if (wrong !== undefined) throw new Error(`Unexpected row: ${wrong}`)
    if (next && next === after) throw new Error(`Stuck after ${after}`)
    for (const row of rows) all.push(row)
    after = next
  } while (after)
  if (!all.length) throw new Error("The site returned no history.")
  return all
}

const callGh = (args) =>
  execFileSync("gh", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"]
  })

/** The backups on the release, oldest first. */
const listBackups = (gh) =>
  JSON.parse(gh(["release", "view", RELEASE, "--json", "assets"]))
    .assets.filter(({ name }) => FILE.test(name))
    .sort((a, b) => (a.name < b.name ? -1 : 1))

function openRelease(gh) {
  try {
    return listBackups(gh)
  } catch {
    // The first backup. This fails when the release is there after all.
    gh([
      "release",
      "create",
      RELEASE,
      "--latest=false",
      "--title",
      "Backups",
      "--notes",
      NOTES
    ])
    return []
  }
}

/**
 * @param {object} [deps]
 * @param {boolean} [deps.acceptDrop]
 * @param {(args: string[]) => string} [deps.gh]
 * @param {(url: string, init?: RequestInit) => Promise<Response>} [deps.get]
 * @param {number} [deps.pauseMs] Between tries. Five outlast the site's limit
 *   of 60 requests a minute.
 * @param {number} [deps.now]
 */
export async function backup({
  acceptDrop = false,
  gh = callGh,
  get = fetch,
  pauseMs = 20_000,
  now = Date.now()
} = {}) {
  const rows = await readHistory(get, pauseMs)
  const backups = openRelease(gh)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vacancy-backup-"))
  try {
    const last = backups.at(-1)?.name
    let before = []
    if (last) {
      gh(["release", "download", RELEASE, "--pattern", last, "--dir", dir])
      before = unpack(fs.readFileSync(path.join(dir, last)))
    }
    const kept = new Set(rows)
    const lost = before.filter((row) => !kept.has(row))
    if (lost.length) {
      const message = `${lost.length} of the ${before.length} rows in ${last} are gone or changed, such as ${lost[0]}`
      if (!acceptDrop) throw new Error(`${message}. Nothing was saved.`)
      console.log(`${message}. Accepted.`)
    }

    const time = new Date(now).toISOString()
    const name = `vacancy-history-${time.slice(0, 13)}${time.slice(14, 16)}Z.csv.gz`
    const file = path.join(dir, name)
    const packed = pack(rows)
    fs.writeFileSync(file, packed)
    gh(["release", "upload", RELEASE, file])

    const saved = listBackups(gh)
    if (saved.find((asset) => asset.name === name)?.size !== packed.length)
      throw new Error(`${name} did not arrive whole.`)
    for (const old of saved.slice(0, -KEEP))
      gh(["release", "delete-asset", RELEASE, old.name, "--yes"])
    console.log(
      `Saved ${rows.length} rows as ${name}, ${rows.length - before.length + lost.length} of them new.`
    )
  } finally {
    fs.rmSync(dir, { recursive: true })
  }
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const [flag, file] = process.argv.slice(2)
  if (flag === "--to-sql" && file)
    process.stdout.write(toSql(unpack(fs.readFileSync(file))))
  else if (flag === undefined || flag === "--accept-drop")
    await backup({ acceptDrop: flag === "--accept-drop" })
  else throw new Error(`Unknown argument: ${flag}`)
}
