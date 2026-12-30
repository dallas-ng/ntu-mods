import { readFileSync } from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { gzipSync } from "node:zlib"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { backUpHistory } from "@/lib/server/vacancy/backup"
import { COLUMNS, packer, unpack } from "@/lib/vacancy/backup-file"

import { toSql } from "../../../../scripts/vacancy-restore.mts"
import { d1 } from "../../../fixtures/d1"

const NOW = Date.parse("2030-12-08T23:23:00+08:00")
const WEEK = 7 * 24 * 3_600_000
const ROWS = 20_005
const ALL = "SELECT * FROM vacancy_history"

const open = () => {
  const db = new DatabaseSync(":memory:")
  db.exec(
    readFileSync(
      path.join(__dirname, "../../../../db/migrations/0005_vacancies.sql"),
      "utf8"
    )
  )
  return db
}

let sqlite: DatabaseSync
let backups: Map<string, Uint8Array>
let gets: number
let bucket: BackupBucket

function fakeBucket(): BackupBucket {
  return {
    list: async ({ prefix }) => ({
      objects: [...backups]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key]) => ({ key }))
    }),
    get: async (key) => {
      gets++
      const file = backups.get(key)
      return file
        ? { arrayBuffer: async () => new Uint8Array(file).buffer }
        : null
    },
    head: async (key) => (backups.has(key) ? { key } : null),
    put: async (key, value) => {
      backups.set(key, value)
    },
    delete: async (key) => {
      backups.delete(key)
    }
  }
}

beforeEach(() => {
  backups = new Map()
  gets = 0
  sqlite = open()
  // More than two pages, split in the middle of an index.
  sqlite.exec(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${ROWS - 1})
    INSERT INTO vacancy_history
    SELECT '2030_' || (1 + i % 2), 'SC' || (1000 + i % 7), '1000' || (i % 3), 1900000000000 + i, i % 50, i % 9 FROM n`)
  bucket = fakeBucket()
  vi.spyOn(console, "log").mockImplementation(() => {})
})
afterEach(() => {
  sqlite.close()
  vi.restoreAllMocks()
})

const save = (now = NOW, due = now) =>
  backUpHistory(d1(sqlite), bucket, due, now)
const saved = () => [...backups.keys()].sort()

describe("the vacancy history backup", () => {
  it("puts every row back after the table is lost", async () => {
    await save()
    const [name] = saved()
    expect(name).toBe("vacancy-history-2030-12-08T1523Z.csv.gz")
    const file = backups.get(name)!

    const restored = open()
    // A row still there keeps its numbers.
    const [first] = [...unpack(file)]
    const [sem, code, index, at] = first.split(",")
    restored
      .prepare("INSERT INTO vacancy_history VALUES (?, ?, ?, ?, 99, 99)")
      .run(sem, code, index, Number(at))
    restored.exec(toSql([...unpack(file)]))
    const [kept, ...rest] = restored.prepare(ALL).all()
    expect(kept).toMatchObject({ vacancies: 99, waitlist: 99 })
    expect(rest).toEqual(sqlite.prepare(ALL).all().slice(1))
    expect(rest).toHaveLength(ROWS - 1)
    restored.close()
  })

  it("keeps the last eight", async () => {
    for (let week = 0; week < 10; week++) await save(NOW + week * WEEK)
    const names = saved()
    expect(names).toHaveLength(8)
    expect(names[0]).toContain("2030-12-22")
    expect(names.at(-1)).toContain("2031-02-09")
  })

  it("saves nothing when it is not due", async () => {
    const at = await save()
    gets = 0
    sqlite.exec("DELETE FROM vacancy_history")
    expect(await save(NOW + WEEK, at)).toBe(at)
    expect(gets).toBe(0)
    expect(saved()).toHaveLength(1)
  })

  it("refuses to save when rows are gone", async () => {
    await save()
    sqlite.exec("DELETE FROM vacancy_history WHERE code = 'SC1003'")
    await expect(save(NOW + WEEK)).rejects.toThrow(
      /Rows in vacancy-history-2030-12-08T1523Z\.csv\.gz are gone or changed, starting with 2030_\d+,SC1003,.* Nothing was saved\./
    )
    expect(saved()).toHaveLength(1)
  })

  it("refuses to save when an old row's number changed", async () => {
    await save()
    sqlite.exec(
      "UPDATE vacancy_history SET vacancies = vacancies + 1 WHERE code = 'SC1000'"
    )
    await expect(save(NOW + WEEK)).rejects.toThrow(
      /Rows in vacancy-history-2030-12-08T1523Z\.csv\.gz are gone or changed, starting with 2030_\d+,SC1000,.* Nothing was saved\./
    )
    expect(saved()).toHaveLength(1)
  })

  it("accepts a drop once when told to, then removes the marker", async () => {
    await save()
    sqlite.exec("DELETE FROM vacancy_history WHERE code = 'SC1003'")
    backups.set("accept-drop", new Uint8Array())
    expect(await save(NOW + WEEK)).toBe(NOW + WEEK)
    expect(backups.has("accept-drop")).toBe(false)
    expect(saved()).toHaveLength(2)

    sqlite.exec("DELETE FROM vacancy_history WHERE code = 'SC1004'")
    await expect(save(NOW + 2 * WEEK)).rejects.toThrow(/Nothing was saved\./)
    expect(saved()).toHaveLength(2)
  })

  it("throws when the bucket is not bound", async () => {
    await expect(backUpHistory(d1(sqlite), undefined, 0, NOW)).rejects.toThrow(
      "The BACKUPS bucket is not bound."
    )
  })

  it("throws when the last backup cannot be read", async () => {
    await save()
    const broken: BackupBucket = { ...bucket, get: async () => null }
    await expect(
      backUpHistory(d1(sqlite), broken, NOW + WEEK, NOW + WEEK)
    ).rejects.toThrow(/could not be read/)
    expect(saved()).toHaveLength(1)
  })

  it("saves nothing when the database has no history", async () => {
    sqlite.exec("DELETE FROM vacancy_history")
    await expect(save()).rejects.toThrow("The database has no vacancy history.")
    expect(saved()).toHaveLength(0)
  })

  it("refuses rows that could change the SQL", async () => {
    sqlite.exec("DELETE FROM vacancy_history")
    const row = "2030_1,SC1000',10000,1,2,3"
    sqlite.exec(
      "INSERT INTO vacancy_history VALUES ('2030_1', 'SC1000''', '10000', 1, 2, 3)"
    )
    await expect(save()).rejects.toThrow("Unexpected row")
    expect(saved()).toHaveLength(0)
    const file = packer()
    await file.add([row])
    const packed = await file.finish()
    expect(() => [...unpack(packed)]).toThrow("Not a vacancy history backup")
  })

  it("refuses a last backup without rows", async () => {
    const name = "vacancy-history-2030-12-01T0030Z.csv.gz"
    backups.set(name, gzipSync(`${COLUMNS}\n`))
    await expect(save()).rejects.toThrow("it has no rows")
    expect(saved()).toEqual([name])
  })

  it("saves new rows that sort between the old ones", async () => {
    await save()
    sqlite.exec(`INSERT INTO vacancy_history
      SELECT sem, code, index_key, at + 100000, 1, 1 FROM vacancy_history WHERE at % 5 = 0`)
    await save(NOW + WEEK)
    const [old, latest] = saved().map((name) => [...unpack(backups.get(name)!)])
    expect(old).toHaveLength(ROWS)
    expect(latest).toHaveLength(ROWS + ROWS / 5)
  })

  it("leaves other files alone, and is not confused by them", async () => {
    const other = ["vacancy-history-00.csv.gz", "vacancy-history-manual.csv.gz"]
    for (const name of other) backups.set(name, new Uint8Array())
    for (let week = 0; week < 10; week++) {
      const now = NOW + week * WEEK
      await save(now)
      // Later checks that week save nothing more.
      expect(await save(now + 3_600_000, now - 60_000)).toBeLessThanOrEqual(now)
    }
    expect(saved()).toEqual(expect.arrayContaining(other))
    expect(saved()).toHaveLength(8 + other.length)
  })

  it("uses the accept-drop marker up even when nothing was lost", async () => {
    await save()
    backups.set("accept-drop", new Uint8Array())
    await save(NOW + WEEK)
    expect(backups.has("accept-drop")).toBe(false)
  })

  it.each(["put", "delete"] as const)(
    "never leaves the marker behind a save when %s fails",
    async (method) => {
      await save()
      sqlite.exec("DELETE FROM vacancy_history WHERE code = 'SC1003'")
      backups.set("accept-drop", new Uint8Array())
      vi.spyOn(bucket, method).mockRejectedValueOnce(new Error("R2 is down"))
      await expect(save(NOW + WEEK)).rejects.toThrow("R2 is down")
      // Nothing was saved, so either the marker is used up or still needed.
      expect(saved().filter((name) => name !== "accept-drop")).toHaveLength(1)
    }
  )

  it("reads every page from the primary, not from replicas", async () => {
    const withSession = vi.fn()
    const db = Object.assign(d1(sqlite), { withSession })
    await backUpHistory(db, bucket, NOW, NOW)
    expect(withSession).not.toHaveBeenCalled()
  })
})
