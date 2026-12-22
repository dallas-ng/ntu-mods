import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"

/**
 * D1's surface over node:sqlite for the index swap: a batch is one real
 * transaction and foreign keys are enforced, as in D1.
 */
export function d1(db: DatabaseSync): D1Database {
  type Args = (string | number | null)[]
  const exec = (sql: string, args: Args) => {
    const statement = db.prepare(sql)
    if (/^\s*(SELECT|WITH)\b|\bRETURNING\b/i.test(sql)) {
      const results = statement.all(...args)
      return { results, meta: { changes: results.length } }
    }
    return {
      results: [],
      meta: { changes: Number(statement.run(...args).changes) }
    }
  }
  const stmt = (
    sql: string,
    args: Args = []
  ): D1PreparedStatement & {
    exec: () => ReturnType<typeof exec>
  } => ({
    bind: (...values: unknown[]) => stmt(sql, values as Args),
    first: async <T>() => (exec(sql, args).results[0] as T) ?? null,
    all: async <T>() => ({ results: exec(sql, args).results as T[] }),
    run: async () => exec(sql, args),
    exec: () => exec(sql, args)
  })
  return {
    prepare: (sql) => stmt(sql),
    batch: async (statements) => {
      db.exec("BEGIN")
      try {
        const results = statements.map((s) =>
          (s as ReturnType<typeof stmt>).exec()
        )
        db.exec("COMMIT")
        return results
      } catch (error) {
        db.exec("ROLLBACK")
        throw error
      }
    }
  }
}

const migration = (file: string) =>
  readFileSync(path.join(process.cwd(), "db", file), "utf8")

export const SEM = "2026_2"
/** Registration is open; nothing is matched yet. */
export const POSTING = Date.parse("2027-01-05T10:00:00+08:00")
/** Add/drop, week 1. */
export const MATCHING = Date.parse("2027-01-11T10:00:00+08:00")
export const ENDED = Date.parse("2027-02-10T10:00:00+08:00")
export const PURGE_AT = Date.parse("2027-02-24T00:00:00+08:00")

export function makeDbs() {
  const swaps = new DatabaseSync(":memory:")
  swaps.exec("PRAGMA foreign_keys = ON")
  for (const file of readdirSync(
    path.join(process.cwd(), "db/swaps-migrations")
  ).sort())
    swaps.exec(migration(`swaps-migrations/${file}`))

  const course = new DatabaseSync(":memory:")
  course.exec(`
    CREATE TABLE semesters (sem TEXT PRIMARY KEY, sort_key INTEGER);
    CREATE TABLE offerings (code TEXT, sem TEXT);
    CREATE TABLE class_indexes (code TEXT, sem TEXT, index_key TEXT);
    INSERT INTO semesters VALUES ('${SEM}', 20262);
    INSERT INTO offerings VALUES ('SC2001', '${SEM}');
  `)
  for (const code of Array.from({ length: 9 }, (_, i) => `SC200${i + 1}`))
    for (let i = 1; i <= 12; i++)
      course.exec(
        `INSERT INTO class_indexes VALUES ('${code}', '${SEM}', '${10000 + i}')`
      )
  course.exec(migration("migrations/0005_vacancies.sql"))

  return { swaps, course, db: d1(swaps), data: d1(course) }
}

export type Dbs = ReturnType<typeof makeDbs>

export const all = <T = Record<string, unknown>>(
  db: DatabaseSync,
  sql: string
) => db.prepare(sql).all() as T[]

export const one = <T = Record<string, unknown>>(
  db: DatabaseSync,
  sql: string
) => db.prepare(sql).get() as T

export function addStudent(
  db: DatabaseSync,
  id: string,
  { auto = false, consent = "2026-12-22" as string | null } = {}
) {
  db.prepare(
    `INSERT INTO students (id, email, name, auto_accept, consent_version, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    `${id}@e.ntu.edu.sg`,
    `Name ${id}`,
    auto ? 1 : 0,
    consent,
    POSTING,
    PURGE_AT
  )
}

/** An open request: holds `have` and wants `wants`, of SC2001 by default. */
export function addRequest(
  db: DatabaseSync,
  id: string,
  student: string,
  have: string,
  wants: string[],
  createdAt = POSTING,
  code = "SC2001"
) {
  db.prepare(`INSERT INTO requests VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`).run(
    id,
    student,
    SEM,
    code,
    have,
    createdAt,
    createdAt
  )
  wants.forEach((want, i) =>
    db
      .prepare(
        `INSERT INTO request_wants (request_id, rank, code, index_key) VALUES (?, ?, ?, ?)`
      )
      .run(id, i + 1, code, want)
  )
}

/** Students a and b, each holding what the other wants. */
export function addPair(
  db: DatabaseSync,
  options: { aAuto?: boolean; bAuto?: boolean } = {}
) {
  addStudent(db, "a", { auto: options.aAuto })
  addStudent(db, "b", { auto: options.bAuto })
  addRequest(db, "ra", "a", "10001", ["10002"])
  addRequest(db, "rb", "b", "10002", ["10001"])
}
