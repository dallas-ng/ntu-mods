import { readFileSync } from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { gzipSync } from "node:zlib"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { CURRENT_SEM } from "@/lib/semester-terms"
import { backUpHistory } from "@/lib/server/vacancy/backup"
import { COLUMNS, packer, unpack } from "@/lib/vacancy/backup-file"

import { toSql } from "../../../../scripts/vacancy-restore.mts"
import { d1 } from "../../../fixtures/d1"

const NOW = Date.parse("2030-12-08T23:23:00+08:00")
const WEEK = 7 * 24 * 3_600_000
const ROWS = 20_005
const ALL = "SELECT * FROM vacancy_history"
const PAST = "2020_1"

const nameAt = (sem: string, at: number) => {
  const time = new Date(at).toISOString()
  return `vacancy-history-${sem}-${time.slice(0, 13)}${time.slice(14, 16)}Z.csv.gz`
}

async function collect(rows: AsyncIterable<string>): Promise<string[]> {
  const result: string[] = []
  for await (const row of rows) result.push(row)
  return result
}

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
    SELECT '${CURRENT_SEM}', 'SC' || (1000 + i % 7), '1000' || (i % 3), 1900000000000 + i, i % 50, i % 9 FROM n`)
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
    expect(name).toBe(nameAt(CURRENT_SEM, NOW))
    const file = backups.get(name)!

    const restored = open()
    // A row still there keeps its numbers.
    const rows = await collect(unpack(file))
    const [first] = rows
    const [sem, code, index, at] = first.split(",")
    restored
      .prepare("INSERT INTO vacancy_history VALUES (?, ?, ?, ?, 99, 99)")
      .run(sem, code, index, Number(at))
    restored.exec(toSql(rows))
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
    expect(
      names.every((name) => name.startsWith(`vacancy-history-${CURRENT_SEM}-`))
    ).toBe(true)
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
      `Rows in ${nameAt(CURRENT_SEM, NOW)} are gone or changed, starting with ${CURRENT_SEM},SC1003,`
    )
    expect(saved()).toHaveLength(1)
  })

  it("refuses to save when an old row's number changed", async () => {
    await save()
    sqlite.exec(
      "UPDATE vacancy_history SET vacancies = vacancies + 1 WHERE code = 'SC1000'"
    )
    await expect(save(NOW + WEEK)).rejects.toThrow(
      `Rows in ${nameAt(CURRENT_SEM, NOW)} are gone or changed, starting with ${CURRENT_SEM},SC1000,`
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
    await expect(collect(unpack(packed))).rejects.toThrow(
      "Not a vacancy history backup"
    )
  })

  it("refuses a last backup without rows", async () => {
    const name = nameAt(CURRENT_SEM, Date.parse("2030-12-01T00:30:00Z"))
    backups.set(name, gzipSync(`${COLUMNS}\n`))
    await expect(save()).rejects.toThrow("it has no rows")
    expect(saved()).toEqual([name])
  })

  it("saves new rows that sort between the old ones", async () => {
    await save()
    sqlite.exec(`INSERT INTO vacancy_history
      SELECT sem, code, index_key, at + 100000, 1, 1 FROM vacancy_history WHERE at % 5 = 0`)
    await save(NOW + WEEK)
    const [old, latest] = await Promise.all(
      saved().map(async (name) => collect(unpack(backups.get(name)!)))
    )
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

  it("leaves legacy whole-history backups in R2 untouched", async () => {
    const legacy = "vacancy-history-2030-12-08T1523Z.csv.gz"
    const bytes = new Uint8Array(
      gzipSync(`${COLUMNS}\n${CURRENT_SEM},SC1000,10000,1900000000000,0,0\n`)
    )
    backups.set(legacy, bytes)
    await save()
    expect(backups.get(legacy)).toEqual(bytes)
    expect(saved()).toEqual(
      expect.arrayContaining([legacy, nameAt(CURRENT_SEM, NOW)])
    )
    expect(saved()).toHaveLength(2)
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

  it("unpacks a backup from a stream split between chunks", async () => {
    const file = packer()
    await file.add([
      `${CURRENT_SEM},SC1000,10000,1,2,3`,
      `${CURRENT_SEM},SC1001,10001,4,5,6`
    ])
    const packed = await file.finish()
    const chunks = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < packed.length; i += 2)
          controller.enqueue(packed.slice(i, i + 2))
        controller.close()
      }
    })
    expect(await collect(unpack(chunks))).toEqual([
      `${CURRENT_SEM},SC1000,10000,1,2,3`,
      `${CURRENT_SEM},SC1001,10001,4,5,6`
    ])
  })

  it("streams the last backup from R2", async () => {
    await save()
    const first = nameAt(CURRENT_SEM, NOW)
    const file = backups.get(first)!
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < file.length; i += 3)
          controller.enqueue(file.slice(i, i + 3))
        controller.close()
      }
    })
    const streaming = {
      ...bucket,
      get: async (key: string) => {
        gets++
        if (key !== first) return null
        return {
          body: stream,
          arrayBuffer: async () => {
            throw new Error("Should stream the backup.")
          }
        }
      }
    } as unknown as BackupBucket
    await backUpHistory(d1(sqlite), streaming, NOW + WEEK, NOW + WEEK)
    expect(saved()).toEqual([first, nameAt(CURRENT_SEM, NOW + WEEK)])
  })

  it("backs up each semester separately and prunes finished semesters", async () => {
    sqlite.exec("DELETE FROM vacancy_history")
    const add = sqlite.prepare(
      "INSERT INTO vacancy_history VALUES (?, ?, ?, ?, ?, ?)"
    )
    add.run(PAST, "SC1000", "10000", 100, 1, 2)
    add.run(PAST, "SC1001", "10001", 200, 3, 4)
    add.run(CURRENT_SEM, "SC2002", "10204", 300, 5, 6)

    await save()

    const past = nameAt(PAST, NOW)
    const current = nameAt(CURRENT_SEM, NOW)
    expect(saved()).toEqual([past, current].sort())
    expect(await collect(unpack(backups.get(past)!))).toEqual([
      `${PAST},SC1000,10000,100,1,2`,
      `${PAST},SC1001,10001,200,3,4`
    ])
    expect(await collect(unpack(backups.get(current)!))).toEqual([
      `${CURRENT_SEM},SC2002,10204,300,5,6`
    ])
    expect(sqlite.prepare("SELECT sem FROM vacancy_history").all()).toEqual([
      { sem: CURRENT_SEM }
    ])

    // Next week only the current semester is backed up again.
    await save(NOW + WEEK)
    expect(saved()).toHaveLength(3)
    expect(saved().filter((name) => name.includes(`-${PAST}-`))).toEqual([past])
  })

  it("keeps the last eight backups for each semester", async () => {
    sqlite.exec("DELETE FROM vacancy_history")
    const pastRow = `${PAST},SC1000,10000,100,1,0`
    for (let week = 9; week >= 1; week--)
      backups.set(
        nameAt(PAST, NOW - week * WEEK),
        gzipSync(`${COLUMNS}\n${pastRow}\n`)
      )
    sqlite
      .prepare("INSERT INTO vacancy_history VALUES (?, ?, ?, ?, ?, ?)")
      .run(PAST, "SC1000", "10000", 100, 1, 0)
    sqlite
      .prepare("INSERT INTO vacancy_history VALUES (?, ?, ?, ?, ?, ?)")
      .run(CURRENT_SEM, "SC2002", "10204", 300, 5, 6)

    await save()

    const past = saved().filter((name) =>
      name.startsWith(`vacancy-history-${PAST}-`)
    )
    expect(past).toHaveLength(8)
    expect(past[0]).toBe(nameAt(PAST, NOW - 7 * WEEK))
    expect(past.at(-1)).toBe(nameAt(PAST, NOW))
    expect(
      saved().filter((name) =>
        name.startsWith(`vacancy-history-${CURRENT_SEM}-`)
      )
    ).toEqual([nameAt(CURRENT_SEM, NOW)])
  })

  it("keeps the last semester in D1 until CURRENT_SEM has rows", async () => {
    sqlite.exec("DELETE FROM vacancy_history")
    sqlite
      .prepare("INSERT INTO vacancy_history VALUES (?, ?, ?, ?, ?, ?)")
      .run(PAST, "SC1000", "10000", 100, 1, 0)

    await save()
    expect(saved()).toEqual([nameAt(PAST, NOW)])
    expect(sqlite.prepare("SELECT sem FROM vacancy_history").all()).toEqual([
      { sem: PAST }
    ])

    // Next week off-season still succeeds instead of throwing on an empty table.
    await save(NOW + WEEK)
    expect(saved()).toEqual([nameAt(PAST, NOW), nameAt(PAST, NOW + WEEK)])
  })

  it("prunes a finished semester whose backup is already up to date", async () => {
    sqlite.exec("DELETE FROM vacancy_history")
    const row = `${PAST},SC1000,10000,100,1,0`
    const currentRow = `${CURRENT_SEM},SC2002,10204,200,5,0`
    backups.set(nameAt(PAST, NOW), gzipSync(`${COLUMNS}\n${row}\n`))
    backups.set(
      nameAt(CURRENT_SEM, NOW),
      gzipSync(`${COLUMNS}\n${currentRow}\n`)
    )
    const add = sqlite.prepare(
      "INSERT INTO vacancy_history VALUES (?, ?, ?, ?, ?, ?)"
    )
    add.run(PAST, "SC1000", "10000", 100, 1, 0)
    add.run(CURRENT_SEM, "SC2002", "10204", 200, 5, 0)

    expect(await save(NOW, NOW)).toBe(NOW)
    expect(saved()).toEqual(
      [nameAt(PAST, NOW), nameAt(CURRENT_SEM, NOW)].sort()
    )
    expect(
      sqlite.prepare("SELECT * FROM vacancy_history WHERE sem = ?").all(PAST)
    ).toEqual([])
  })

  it("does not prune a finished semester whose backup lost rows", async () => {
    sqlite.exec("DELETE FROM vacancy_history")
    const lost = `${PAST},SC1000,10000,100,1,0`
    backups.set(nameAt(PAST, NOW), gzipSync(`${COLUMNS}\n${lost}\n`))
    const add = sqlite.prepare(
      "INSERT INTO vacancy_history VALUES (?, ?, ?, ?, ?, ?)"
    )
    add.run(PAST, "SC1001", "10001", 200, 2, 0)
    add.run(CURRENT_SEM, "SC2002", "10204", 300, 5, 0)

    await expect(save(NOW, NOW)).rejects.toThrow(
      `Rows in ${nameAt(PAST, NOW)} are gone or changed, starting with ${lost}. Nothing was saved.`
    )
    // Current semester was still backed up even though the old semester failed.
    expect(saved()).toEqual(
      [nameAt(PAST, NOW), nameAt(CURRENT_SEM, NOW)].sort()
    )
    expect(
      sqlite.prepare("SELECT * FROM vacancy_history WHERE sem = ?").all(PAST)
    ).toHaveLength(1)
  })

  it("checks the newest legacy backup on a semester's first per-semester run", async () => {
    sqlite.exec("DELETE FROM vacancy_history")
    const legacyKey = "vacancy-history-2026-08-10T0115Z.csv.gz"
    const lost = `${PAST},SC1000,10000,100,1,0`
    const currentRow = `${CURRENT_SEM},SC2002,10204,300,5,0`
    backups.set(legacyKey, gzipSync(`${COLUMNS}\n${lost}\n${currentRow}\n`))
    const add = sqlite.prepare(
      "INSERT INTO vacancy_history VALUES (?, ?, ?, ?, ?, ?)"
    )
    add.run(PAST, "SC1001", "10001", 200, 2, 0)
    add.run(CURRENT_SEM, "SC2002", "10204", 300, 5, 0)

    await expect(save(NOW, NOW)).rejects.toThrow(
      `Rows in ${legacyKey} are gone or changed, starting with ${lost}. Nothing was saved.`
    )
    // Current semester still saved, legacy file kept, and PAST was not pruned.
    expect(saved()).toEqual([legacyKey, nameAt(CURRENT_SEM, NOW)].sort())
    expect(
      sqlite.prepare("SELECT * FROM vacancy_history WHERE sem = ?").all(PAST)
    ).toHaveLength(1)
  })

  it("archives new rows of a finished semester before pruning even when a backup is fresh", async () => {
    sqlite.exec("DELETE FROM vacancy_history")
    const before = NOW - 60_000
    const first = `${PAST},SC1000,10000,100,1,0`
    const second = `${PAST},SC1001,10001,200,2,0`
    const currentRow = `${CURRENT_SEM},SC2002,10204,300,5,0`
    backups.set(nameAt(PAST, before), gzipSync(`${COLUMNS}\n${first}\n`))
    backups.set(
      nameAt(CURRENT_SEM, before),
      gzipSync(`${COLUMNS}\n${currentRow}\n`)
    )
    const add = sqlite.prepare(
      "INSERT INTO vacancy_history VALUES (?, ?, ?, ?, ?, ?)"
    )
    add.run(PAST, "SC1000", "10000", 100, 1, 0)
    add.run(PAST, "SC1001", "10001", 200, 2, 0)
    add.run(CURRENT_SEM, "SC2002", "10204", 300, 5, 0)

    await save(NOW, before)

    const latest = nameAt(PAST, NOW)
    expect(saved()).toEqual(
      [nameAt(PAST, before), latest, nameAt(CURRENT_SEM, before)].sort()
    )
    expect(await collect(unpack(backups.get(latest)!))).toEqual([first, second])
    expect(
      sqlite.prepare("SELECT * FROM vacancy_history WHERE sem = ?").all(PAST)
    ).toEqual([])
  })
})
