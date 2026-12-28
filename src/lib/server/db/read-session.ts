/** Route read-only D1 queries to local read replicas when supported. */
export function readSession(db: D1Database): D1Database {
  const candidate = db as D1Database & {
    withSession?: (constraint: string) => D1Database
  }
  return typeof candidate.withSession === "function"
    ? candidate.withSession("first-unconstrained")
    : db
}
