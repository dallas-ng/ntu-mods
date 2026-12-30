import { readHistoryPage } from "@/lib/server/vacancy/feed"
import { packer, ROW, unpack } from "@/lib/vacancy/backup-file"

const PREFIX = "vacancy-history-"
/** Anything else in the bucket is neither compared with nor deleted. */
const FILE = /^vacancy-history-(\d{4}-\d{2}-\d{2}T\d{2})(\d{2})Z\.csv\.gz$/
const ACCEPT_DROP = "accept-drop"
const KEEP = 8

const nameAt = (now: number) => {
  const time = new Date(now).toISOString()
  return `${PREFIX}${time.slice(0, 13)}${time.slice(14, 16)}Z.csv.gz`
}
const savedAt = (name: string) => Date.parse(name.replace(FILE, "$1:$2Z"))

/** The backups in the bucket, oldest first. */
async function listBackups(bucket: BackupBucket): Promise<string[]> {
  const { objects } = await bucket.list({ prefix: PREFIX })
  return objects
    .map(({ key }) => key)
    .filter((key) => FILE.test(key))
    .sort()
}

async function* readHistory(db: D1Database): AsyncGenerator<string[]> {
  let after = ""
  do {
    const { rows, next } = await readHistoryPage(db, after)
    const wrong = rows.find((row) => !ROW.test(row))
    if (wrong !== undefined) throw new Error(`Unexpected row: ${wrong}`)
    if (next && next === after) throw new Error(`Stuck after ${after}`)
    if (rows.length) yield rows
    after = next ?? ""
  } while (after)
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
  const newest = (await listBackups(bucket)).at(-1)
  if (newest && savedAt(newest) >= due) return savedAt(newest)

  const last = newest ? await bucket.get(newest) : null
  if (newest && !last)
    throw new Error(`The last backup ${newest} could not be read.`)
  // Both are in the order of the primary key and rows are only ever added, so
  // the last backup's rows must all come by in turn.
  const before = last && unpack(new Uint8Array(await last.arrayBuffer()))
  let expected = before?.next().value
  let count = 0
  const file = packer()
  for await (const rows of readHistory(db)) {
    for (const row of rows)
      if (row === expected) expected = before?.next().value
    count += rows.length
    await file.add(rows)
  }
  if (!count) throw new Error("The database has no vacancy history.")

  // Used up before saving, needed or not: one left behind would let a later
  // loss through without a word.
  const accepted = (await bucket.head(ACCEPT_DROP)) !== null
  if (accepted) await bucket.delete(ACCEPT_DROP)
  if (expected !== undefined && !accepted)
    throw new Error(
      `Rows in ${newest} are gone or changed, starting with ${expected}. Nothing was saved.`
    )

  const name = nameAt(now)
  await bucket.put(name, await file.finish())
  for (const old of (await listBackups(bucket)).slice(0, -KEEP))
    await bucket.delete(old)
  console.log(JSON.stringify({ vacancyBackup: { file: name, rows: count } }))
  return savedAt(name)
}
