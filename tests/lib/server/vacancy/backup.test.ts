import { readFileSync } from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { backUpHistory } from "@/lib/server/vacancy/backup"
import { pack, unpack } from "@/lib/vacancy/backup-file"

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
let backups: Map<string, { file: Uint8Array; uploaded: Date }>
let clock: number
let gets: number
let bucket: BackupBucket

function fakeBucket(): BackupBucket {
  return {
    list: async ({ prefix }) => ({
      objects: [...backups]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, saved]) => ({ key, uploaded: saved.uploaded }))
    }),
    get: async (key) => {
      gets++
      const saved = backups.get(key)
      if (!saved) return null
      return {
        arrayBuffer: async () =>
          saved.file.buffer.slice(
            saved.file.byteOffset,
            saved.file.byteOffset + saved.file.byteLength
          ) as ArrayBuffer
      }
    },
    head: async (key) => (backups.has(key) ? { key } : null),
    put: async (key, value) => {
      const uploaded = new Date(clock)
      backups.set(key, { file: value, uploaded })
      return { uploaded }
    },
    delete: async (key) => {
      backups.delete(key)
    }
  }
}

beforeEach(() => {
  backups = new Map()
  clock = NOW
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

const save = (now = NOW, due = now) => {
  clock = now
  return backUpHistory(d1(sqlite), bucket, due, now)
}
const saved = () => [...backups.keys()].sort()

describe("the vacancy history backup", () => {
  it("puts every row back after the table is lost", async () => {
    await save()
    const [name] = saved()
    expect(name).toBe("vacancy-history-2030-12-08T1523Z.csv.gz")
    const file = backups.get(name)!.file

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
    backups.set("accept-drop", {
      file: new Uint8Array(),
      uploaded: new Date(NOW)
    })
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
    clock = NOW + WEEK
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
    expect(() => unpack(pack([row]))).toThrow("Not a vacancy history backup")
  })
})
