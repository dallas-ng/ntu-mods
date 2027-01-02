import { CURRENT_SEM } from "@/lib/semester-terms"
import { readSemesterHistoryPage } from "@/lib/server/vacancy/feed"
import { packer, ROW, unpack } from "@/lib/vacancy/backup-file"

const PREFIX = "vacancy-history-"
/** A semester's own backup, named with the semester then the time. */
const FILE =
  /^vacancy-history-([^/-]+)-(\d{4}-\d{2}-\d{2}T\d{2})(\d{2})Z\.csv\.gz$/
/** Backups from before they were per semester: never parsed or deleted. */
const LEGACY = /^vacancy-history-(\d{4}-\d{2}-\d{2}T\d{2})(\d{2})Z\.csv\.gz$/
const ACCEPT_DROP = "accept-drop"
const KEEP = 8
const PRUNE_SQL = "DELETE FROM vacancy_history WHERE sem = ?1"

interface Backup {
  key: string
  /** Null for a legacy backup of every semester at once. */
  sem: string | null
  savedAt: number
}

const parseKey = (key: string): Backup | null => {
  const legacy = LEGACY.exec(key)
  if (legacy)
    return {
      key,
      sem: null,
      savedAt: Date.parse(`${legacy[1]}:${legacy[2]}Z`)
    }
  const file = FILE.exec(key)
  if (!file) return null
  return {
    key,
    sem: file[1],
    savedAt: Date.parse(`${file[2]}:${file[3]}Z`)
  }
}

const nameAt = (sem: string, now: number) => {
  const time = new Date(now).toISOString()
  return `${PREFIX}${sem}-${time.slice(0, 13)}${time.slice(14, 16)}Z.csv.gz`
}

const savedAt = (key: string) => {
  const backup = parseKey(key)
  if (!backup) throw new Error(`Not a vacancy history backup: ${key}`)
  return backup.savedAt
}

interface BackupObject {
  body?: ReadableStream<Uint8Array> | null
  arrayBuffer(): Promise<ArrayBuffer>
}

/** Streams the last backup, falling back to its bytes only for a simple mock. */
async function openBackup(
  bucket: BackupBucket,
  key: string
): Promise<ReadableStream<Uint8Array> | Uint8Array> {
  const object = (await bucket.get(key)) as BackupObject | null
  if (!object) throw new Error(`The last backup ${key} could not be read.`)
  return object.body ?? new Uint8Array(await object.arrayBuffer())
}

/** The backups in the bucket, oldest first. */
async function listBackups(bucket: BackupBucket): Promise<Backup[]> {
  const { objects } = await bucket.list({ prefix: PREFIX })
  return objects
    .map(({ key }) => parseKey(key))
    .filter((backup): backup is Backup => backup !== null)
    .sort((a, b) => a.savedAt - b.savedAt || a.key.localeCompare(b.key))
}

async function* readHistory(
  db: D1Database,
  sem: string
): AsyncGenerator<string[]> {
  let after = ""
  do {
    const { rows, next } = await readSemesterHistoryPage(db, sem, after)
    const wrong = rows.find((row) => !ROW.test(row))
    if (wrong !== undefined) throw new Error(`Unexpected row: ${wrong}`)
    if (next && next === after) throw new Error(`Stuck after ${after}`)
    if (rows.length) yield rows
    after = next ?? ""
  } while (after)
}

/** Whether a semester's rows in D1 are exactly the rows of its last backup. */
async function sameHistory(
  db: D1Database,
  sem: string,
  input: ReadableStream<Uint8Array> | Uint8Array
): Promise<boolean> {
  const before = unpack(input)
  try {
    let expected = (await before.next()).value
    let count = 0
    for await (const rows of readHistory(db, sem)) {
      for (const row of rows) {
        count++
        if (row !== expected) return false
        expected = (await before.next()).value
      }
    }
    return count > 0 && expected === undefined
  } finally {
    await before.return(undefined)
  }
}

async function* unpackSemester(
  input: ReadableStream<Uint8Array> | Uint8Array,
  sem: string,
  filterSem: boolean
): AsyncGenerator<string, undefined> {
  const prefix = `${sem},`
  for await (const row of unpack(input)) {
    if (!filterSem || row.startsWith(prefix)) yield row
  }
}

/**
 * Saves each semester's vacancy history to the private bucket when its newest
 * copy is older than `due`, returning when the newest backup was saved.
 * Finished semesters are pruned from D1 once their backup is written and
 * `CURRENT_SEM` has rows of its own (so off-season runs never empty the
 * table).
 */
export async function backUpHistory(
  db: D1Database,
  bucket: BackupBucket | undefined,
  due: number,
  now: number
): Promise<number> {
  if (!bucket) throw new Error("The BACKUPS bucket is not bound.")
  const { results: sems = [] } = await db
    .prepare("SELECT DISTINCT sem FROM vacancy_history ORDER BY sem")
    .all<{ sem: string }>()
  const backups = await listBackups(bucket)
  if (!sems.length) {
    const newest = backups.at(-1)
    if (newest && newest.savedAt >= due) return newest.savedAt
    throw new Error("The database has no vacancy history.")
  }
  const canPruneFinished = sems.some(({ sem }) => sem === CURRENT_SEM)
  const newestLegacy = backups.filter((backup) => backup.sem === null).at(-1)
  // Back up the active semester first so a failure on an older semester never
  // blocks saving current data.
  const ordered = [
    ...sems.filter(({ sem }) => sem === CURRENT_SEM),
    ...sems.filter(({ sem }) => sem !== CURRENT_SEM)
  ]

  let dropChecked = false
  let accepted = false
  const isDropAccepted = async () => {
    if (!dropChecked) {
      accepted = (await bucket.head(ACCEPT_DROP)) !== null
      if (accepted) await bucket.delete(ACCEPT_DROP)
      dropChecked = true
    }
    return accepted
  }

  let saved = 0
  const errors: string[] = []
  for (const { sem } of ordered) {
    try {
      const mine = backups
        .filter((backup) => backup.sem === sem)
        .sort((a, b) => a.savedAt - b.savedAt || a.key.localeCompare(b.key))
      const newest = mine.at(-1)
      if (newest && newest.savedAt >= due) {
        if (canPruneFinished && sem !== CURRENT_SEM) {
          const input = await openBackup(bucket, newest.key)
          if (await sameHistory(db, sem, input)) {
            await db.prepare(PRUNE_SQL).bind(sem).run()
            saved = Math.max(saved, newest.savedAt)
            continue
          }
        } else {
          saved = Math.max(saved, newest.savedAt)
          continue
        }
      }

      const baseline = newest ?? newestLegacy
      const last = baseline ? await openBackup(bucket, baseline.key) : undefined
      const before = last
        ? unpackSemester(last, sem, baseline?.sem === null)
        : undefined
      let expected: string | undefined
      let count = 0
      const file = packer()
      let finished = false
      try {
        try {
          if (before) expected = (await before.next()).value
          for await (const rows of readHistory(db, sem)) {
            for (const row of rows)
              if (row === expected) expected = (await before!.next()).value
            count += rows.length
            await file.add(rows)
          }
        } finally {
          await before?.return(undefined)
        }
        if (!count) throw new Error("The database has no vacancy history.")

        // Used up before saving, needed or not: one left behind would let a later
        // loss through without a word.
        const acceptedNow = await isDropAccepted()
        if (expected !== undefined && !acceptedNow)
          throw new Error(
            `Rows in ${baseline?.key} are gone or changed, starting with ${expected}. Nothing was saved.`
          )

        const name = nameAt(sem, now)
        finished = true
        await bucket.put(name, await file.finish())
        const after = await listBackups(bucket)
        for (const old of after
          .filter((backup) => backup.sem === sem)
          .slice(0, -KEEP))
          await bucket.delete(old.key)
        if (canPruneFinished && sem !== CURRENT_SEM)
          await db.prepare(PRUNE_SQL).bind(sem).run()
        console.log(
          JSON.stringify({ vacancyBackup: { file: name, rows: count } })
        )
        saved = Math.max(saved, savedAt(name))
      } finally {
        if (!finished) await file.abort()
      }
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }
  if (errors.length) throw new Error(errors.join(" "))
  return saved
}
