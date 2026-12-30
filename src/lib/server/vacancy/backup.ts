import { readHistoryPage } from "@/lib/server/vacancy/feed"
import { pack, ROW, unpack } from "@/lib/vacancy/backup-file"

const PREFIX = "vacancy-history-"
const ACCEPT_DROP = "accept-drop"
const KEEP = 8

const byKey = (a: { key: string }, b: { key: string }) =>
  a.key < b.key ? -1 : a.key > b.key ? 1 : 0

/** The backups in the bucket, oldest first. */
async function listBackups(bucket: BackupBucket) {
  const { objects } = await bucket.list({ prefix: PREFIX })
  return [...objects].sort(byKey)
}

async function readHistory(db: D1Database): Promise<string[]> {
  const all: string[] = []
  let after = ""
  do {
    const { rows, next } = await readHistoryPage(db, after)
    const wrong = rows.find((row) => !ROW.test(row))
    if (wrong !== undefined) throw new Error(`Unexpected row: ${wrong}`)
    if (next && next === after) throw new Error(`Stuck after ${after}`)
    for (const row of rows) all.push(row)
    after = next ?? ""
  } while (after)
  if (!all.length) throw new Error("The database has no vacancy history.")
  return all
}

/**
 * Saves the whole vacancy history to the private bucket when the newest copy is
 * older than `due`, returning when the newest backup was saved.
 */
export async function backUpHistory(
  db: D1Database,
  bucket: BackupBucket | undefined,
  due: number,
  now: number
): Promise<number> {
  if (!bucket) throw new Error("The BACKUPS bucket is not bound.")
  const backups = await listBackups(bucket)
  const newest = backups.at(-1)
  if (newest && newest.uploaded.getTime() >= due)
    return newest.uploaded.getTime()

  const rows = await readHistory(db)

  let acceptedDrop = false
  if (newest) {
    const object = await bucket.get(newest.key)
    if (!object)
      throw new Error(`The last backup ${newest.key} could not be read.`)
    const before = unpack(new Uint8Array(await object.arrayBuffer()))
    // Rows are only added, so the old list must be a subsequence of this one.
    let at = 0
    let lost: string | undefined
    for (const row of before) {
      while (at < rows.length && rows[at] !== row) at++
      if (at === rows.length) {
        lost = row
        break
      }
      at++
    }
    if (lost !== undefined) {
      const message = `Rows in ${newest.key} are gone or changed, starting with ${lost}`
      if (!(await bucket.head(ACCEPT_DROP)))
        throw new Error(`${message}. Nothing was saved.`)
      acceptedDrop = true
    }
  }

  const time = new Date(now).toISOString()
  const name = `${PREFIX}${time.slice(0, 13)}${time.slice(14, 16)}Z.csv.gz`
  const saved = await bucket.put(name, pack(rows))
  const kept = await listBackups(bucket)
  for (const old of kept.slice(0, -KEEP)) await bucket.delete(old.key)
  if (acceptedDrop) await bucket.delete(ACCEPT_DROP)
  console.log(
    JSON.stringify({ vacancyBackup: { file: name, rows: rows.length } })
  )
  return saved.uploaded.getTime()
}
