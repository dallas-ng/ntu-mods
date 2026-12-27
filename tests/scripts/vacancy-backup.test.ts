import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { readHistoryPage } from "@/lib/server/vacancy/feed"

import { backup, pack, toSql, unpack } from "../../scripts/vacancy-backup.mjs"
import { d1 } from "../fixtures/d1"

const NOW = Date.parse("2030-12-08T23:23:00+08:00")
const WEEK = 7 * 24 * 3_600_000
const ROWS = 20_005
const ALL = "SELECT * FROM vacancy_history"

const open = () => {
  const db = new DatabaseSync(":memory:")
  db.exec(readFileSync("db/migrations/0005_vacancies.sql", "utf8"))
  return db
}

let sqlite: DatabaseSync
/** Stands in for the GitHub release: null until it is created. */
let release: Map<string, Buffer> | null

beforeEach(() => {
  release = null
  sqlite = open()
  // More than two pages, split in the middle of an index.
  sqlite.exec(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${ROWS - 1})
    INSERT INTO vacancy_history
    SELECT '2030_' || (1 + i % 2), 'SC' || (1000 + i % 7), '1000' || (i % 3), 1900000000000 + i, i % 50, i % 9 FROM n`)
  vi.spyOn(console, "log").mockImplementation(() => {})
})
afterEach(() => {
  sqlite.close()
  vi.restoreAllMocks()
})

const gh = (args: string[]): string => {
  const [, verb, , target] = args
  if (verb === "create") {
    if (release) throw new Error("already exists")
    release = new Map()
    return ""
  }
  if (!release) throw new Error("release not found")
  if (verb === "view")
    return JSON.stringify({
      assets: [...release].map(([name, file]) => ({ name, size: file.length }))
    })
  if (verb === "upload")
    release.set(path.basename(target), readFileSync(target))
  if (verb === "delete-asset") release.delete(target)
  if (verb === "download") {
    const name = args[args.indexOf("--pattern") + 1]
    const file = release.get(name)
    if (!file) throw new Error(`no ${name}`)
    writeFileSync(path.join(args.at(-1) ?? "", name), file)
  }
  return ""
}
const get = async (url: string) =>
  Response.json(
    await readHistoryPage(
      d1(sqlite),
      new URL(url).searchParams.get("after") ?? ""
    )
  )
const save = (now = NOW, extra = {}) =>
  backup({ gh, get, now, pauseMs: 0, ...extra })
const saved = () => [...(release ?? [])]

describe("the vacancy history backup", () => {
  it("puts every row back after the table is lost", async () => {
    await save()
    const [[name, file]] = saved()
    expect(name).toBe("vacancy-history-2030-12-08T1523Z.csv.gz")

    const restored = open()
    // A row still there keeps its numbers.
    const [first] = unpack(file)
    const [sem, code, index, at] = first.split(",")
    restored
      .prepare("INSERT INTO vacancy_history VALUES (?, ?, ?, ?, 99, 99)")
      .run(sem, code, index, Number(at))
    restored.exec(toSql(unpack(file)))
    const [kept, ...rest] = restored.prepare(ALL).all()
    expect(kept).toMatchObject({ vacancies: 99, waitlist: 99 })
    expect(rest).toEqual(sqlite.prepare(ALL).all().slice(1))
    expect(rest).toHaveLength(ROWS - 1)
    restored.close()
  })

  it("keeps the last eight", async () => {
    for (let week = 0; week < 10; week++) await save(NOW + week * WEEK)
    const names = saved().map(([name]) => name)
    expect(names).toHaveLength(8)
    expect(names[0]).toContain("2030-12-22")
    expect(names.at(-1)).toContain("2031-02-09")
  })

  it("refuses to save when rows are gone, unless told to", async () => {
    await save()
    sqlite.exec("DELETE FROM vacancy_history WHERE code = 'SC1003'")
    await expect(save(NOW + WEEK)).rejects.toThrow(
      /rows in vacancy-history-2030-12-08T1523Z\.csv\.gz are gone or changed, such as 2030_1,SC1003,.* Nothing was saved\./
    )
    expect(saved()).toHaveLength(1)
    await save(NOW + WEEK, { acceptDrop: true })
    expect(saved()).toHaveLength(2)
  })

  it("saves nothing when the site cannot be read, or has no history", async () => {
    const down = vi.fn(async () => new Response("", { status: 429 }))
    await expect(save(NOW, { get: down })).rejects.toThrow(/HTTP 429/)
    expect(down).toHaveBeenCalledTimes(5)
    sqlite.exec("DELETE FROM vacancy_history")
    await expect(save()).rejects.toThrow("The site returned no history.")
    expect(release).toBeNull()
  })

  it("refuses rows that could change the SQL", async () => {
    const row = "2030_1,SC1000',10000,1,2,3"
    const bad = async () => Response.json({ rows: [row], next: null })
    await expect(save(NOW, { get: bad })).rejects.toThrow("Unexpected row")
    expect(() => unpack(pack([row]))).toThrow("Not a vacancy history backup")
  })
})
