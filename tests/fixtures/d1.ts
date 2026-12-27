import type { DatabaseSync } from "node:sqlite"

/** D1's surface over node:sqlite: enough for the code under test. */
export function d1(db: DatabaseSync): D1Database {
  const stmt = (sql: string, args: unknown[] = []): D1PreparedStatement => ({
    bind: (...a: unknown[]) => stmt(sql, a),
    first: async <T>() =>
      (db.prepare(sql).get(...(args as string[])) as T) ?? null,
    all: async <T>() => ({
      results: db.prepare(sql).all(...(args as string[])) as T[]
    }),
    run: async () => ({
      meta: {
        changes: Number(db.prepare(sql).run(...(args as string[])).changes)
      }
    })
  })
  return {
    prepare: (sql) => stmt(sql),
    batch: async (statements) => {
      const results: D1Result<unknown>[] = []
      for (const s of statements) results.push(await s.all())
      return results
    }
  }
}
