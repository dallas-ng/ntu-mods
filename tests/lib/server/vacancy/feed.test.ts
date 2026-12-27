import { readFileSync } from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { readCourseVacancies, readVacancyFeed } from "@/lib/server/vacancy/feed"

import { d1 } from "../../../fixtures/d1"

const NOW = Date.parse("2026-12-20T10:00:00+08:00")
const EMPTY = { semester: null, mode: "off", intervalMinutes: 0, courses: {} }

let sqlite: DatabaseSync
let db: D1Database

beforeEach(() => {
  sqlite = new DatabaseSync(":memory:")
  sqlite.exec(
    readFileSync(
      path.join(__dirname, "../../../../db/migrations/0005_vacancies.sql"),
      "utf8"
    )
  )
  db = d1(sqlite)
})

afterEach(() => sqlite.close())

const latest = (sem: string, code: string, at: number, data: string) =>
  sqlite
    .prepare("INSERT INTO vacancy_latest VALUES (?, ?, ?, ?)")
    .run(sem, code, at, data)

const history = (
  sem: string,
  code: string,
  index: string,
  at: number,
  vacancies: number
) =>
  sqlite
    .prepare("INSERT INTO vacancy_history VALUES (?, ?, ?, ?, ?, 0)")
    .run(sem, code, index, at, vacancies)

describe("readCourseVacancies", () => {
  it("returns this course's newest reading and how long each index took to fill", async () => {
    latest("2026_1", "SC2002", 100, '{"10204":[9,0]}')
    latest("2026_2", "SC2002", 300, '{"10204":[0,7]}')
    latest("2026_2", "XX1000", 310, '{"20000":[1,0]}')
    history("2026_2", "SC2002", "10204", 300, 0)
    history("2026_2", "SC2002", "10204", 200, 5)
    // Another semester's and another course's rows must not count.
    history("2026_1", "SC2002", "10204", 100, 3)
    history("2026_2", "XX1000", "10204", 250, 0)

    const feed = await readCourseVacancies(db, "SC2002", NOW)
    expect(feed.semester).toBe("2026_2")
    expect(feed.courses).toEqual({
      SC2002: {
        at: 300,
        indexes: { "10204": [0, 7] },
        timeToFull: { "10204": 100 }
      }
    })
  })

  it("says the same as the whole feed about a course", async () => {
    latest("2026_2", "SC2002", 300, '{"10204":[0,7]}')
    latest("2026_2", "XX1000", 310, '{"20000":[1,0]}')

    const whole = await readVacancyFeed(db, NOW)
    const one = await readCourseVacancies(db, "SC2002", NOW)
    expect(Object.keys(whole.courses)).toEqual(["SC2002", "XX1000"])
    expect(one).toMatchObject({
      ...whole,
      courses: { SC2002: whole.courses.SC2002 }
    })
  })

  it("names the semester for a course NTU does not list", async () => {
    latest("2026_2", "SC2002", 200, "{}")
    const feed = await readCourseVacancies(db, "ZZ9999", NOW)
    expect(feed.semester).toBe("2026_2")
    expect(feed.courses).toEqual({})
  })

  it("is empty before the first sweep, without a database, and without the tables", async () => {
    const bare = d1(new DatabaseSync(":memory:"))
    expect(await readCourseVacancies(db, "SC2002", NOW)).toEqual(EMPTY)
    expect(await readCourseVacancies(undefined, "SC2002", NOW)).toEqual(EMPTY)
    expect(await readCourseVacancies(bare, "SC2002", NOW)).toEqual(EMPTY)
  })
})
