// Fake index swaps for the local board: `pnpm db:seed-swaps`. Always local.
// Rerunning replaces the fake rows.
// The fake students accept every match, so one person can test a whole swap.
// `--mine` also clears and refills My swaps for the last real account that
// signed in here, and `--all` with it adds one of every other state.
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"

import { getModulePrefix } from "../../src/lib/module-code.ts"
import { CURRENT_SEM } from "../../src/lib/semester-terms.ts"
import { indexTimes, sameTime } from "../../src/lib/swap/choices.ts"

const mine = process.argv.includes("--mine")
const all = process.argv.includes("--all")
const sem =
  process.argv.slice(2).find((arg) => !arg.startsWith("--")) ?? CURRENT_SEM
const indexes = JSON.parse(
  readFileSync(`src/data/api/indexes/${sem}.json`, "utf8")
)

const MODULES = ["SC1006", "SC1007", "SC1008", "SC2001", "SC2005", "MH1810"]
const MIN = 60_000
const now = Date.now()
const q = (value) => `'${String(value).replaceAll("'", "''")}'`
const sql = [
  "DELETE FROM students WHERE id LIKE 'fake-%';",
  "DELETE FROM requests WHERE id LIKE 'demo-%';",
  // So testing many swaps in a day does not run into the contact limits.
  "DELETE FROM contact_log;",
  "DELETE FROM taken_swaps WHERE id >= 900000;"
]
const lists = MODULES.filter(
  (code) => Object.keys(indexes[code] ?? {}).length >= 4
).map((code) => [code, Object.keys(indexes[code]).sort()])
if (!lists.length) throw new Error(`Not enough modules with indexes in ${sem}`)

// One module per code prefix in turn, so the board spans levels and schools.
const prefixes = Object.groupBy(
  Object.keys(indexes)
    .filter(
      (code) =>
        !MODULES.includes(code) && Object.keys(indexes[code]).length >= 4
    )
    .sort(),
  getModulePrefix
)
const extra = []
for (let round = 0; extra.length < 35; round++) {
  const codes = Object.values(prefixes).flatMap((all) => all[round] ?? [])
  if (!codes.length) break
  extra.push(...codes.slice(0, 35 - extra.length))
}

const stat = (code, index, at, takenAt) =>
  sql.push(
    `INSERT INTO index_stats (sem, code, index_key, offered, wanted, taken, updated_at, taken_at)
     VALUES (${q(sem)}, ${q(code)}, ${q(index)}, 1, 0, ${takenAt ? 1 : 0}, ${at}, ${takenAt ?? "NULL"})
     ON CONFLICT DO UPDATE SET updated_at = excluded.updated_at,
       taken_at = COALESCE(excluded.taken_at, taken_at);`
  )

/** Every other index at one time, in the first module time that has several. */
const wholeTime = (code, not) => {
  const times = indexTimes(indexes[code])
  for (const index of [...times.keys()].sort()) {
    const all = sameTime(times, index).filter((i) => !not.includes(i))
    if (all.length > 1) return all
  }
}

/** Best first. A list of indexes is one choice: any index at that time. */
const insertWants = (id, wants, emailedAt = null) => {
  let rank = 0
  wants.forEach(([code, want], i) => {
    for (const index of [want].flat())
      sql.push(
        `INSERT INTO request_wants (request_id, rank, code, index_key, choice, any_time, notified_at)
         VALUES (${q(id)}, ${++rank}, ${q(code)}, ${q(index)}, ${i + 1}, ${Array.isArray(want) ? 1 : 0}, ${rank === 1 && emailedAt ? emailedAt : "NULL"});`
      )
  })
}

let n = 0
const post = (code, index, wants, minutesAgo) => {
  const id = `fake-${++n}`
  const at = now - minutesAgo * MIN
  sql.push(
    `INSERT INTO students (id, email, name, auto_accept, consent_version, consent_at, created_at, expires_at, active_at)
     VALUES (${q(id)}, ${q(`${id}@e.ntu.edu.sg`)}, ${q(`Fake ${n}`)}, 1, 'fake', ${at}, ${at}, ${now + 90 * 1440 * MIN}, ${now});`,
    `INSERT INTO requests (id, student_id, sem, have_code, have_index, status, created_at, updated_at)
     VALUES (${q(id)}, ${q(id)}, ${q(sem)}, ${q(code)}, ${q(index)}, 'open', ${at}, ${at});`
  )
  insertWants(id, wants)
  stat(code, index, at)
}

lists.forEach(([code, [a, b, c, d]], i) => {
  post(code, b, [[code, a]], 3 + i * 11)
  post(
    code,
    b,
    [
      [code, a],
      [code, c]
    ],
    40 + i * 25
  )
  post(
    code,
    c,
    [
      [code, d],
      [code, a],
      [code, b]
    ],
    150 + i * 60
  )
  if (i % 2 === 0) post(code, d, [[code, b]], 1500 + i * 300)
  const time = wholeTime(code, [a])
  if (time) post(code, a, [[code, time]], 70 + i * 30)
  const takenAt = now - (8 + i * 95) * MIN
  sql.push(
    `INSERT INTO taken_swaps VALUES (${900000 + i}, ${q(sem)}, ${q(code)}, ${q(a)}, ${q(code)}, ${q(c)}, ${takenAt});`
  )
  stat(code, a, takenAt, takenAt)
  stat(code, c, takenAt, takenAt)
})

extra.forEach((code, i) => {
  const list = Object.keys(indexes[code]).sort()
  for (let j = 0; j <= i % 3; j++)
    post(code, list[j + 1], [[code, list[0]]], 20 + i * 37 + j * 90)
})

// A high demand module: many offered indexes, one of them many times over.
const busy = lists.find(([code]) => code === "SC2001")
if (busy) {
  const [code, list] = busy
  const hot = list[4] ?? list[0]
  const others = list.filter((index) => index !== hot)
  for (let j = 0; j < 6; j++) {
    const wants = [0, 1, 2].map((k) => others[(j * 2 + k) % others.length])
    post(
      code,
      hot,
      [...new Set(wants)].map((want) => [code, want]),
      2 + j * 7
    )
  }
  list.slice(5, 11).forEach((index, j) => {
    post(code, index, [[code, list[0]]], 30 + j * 45)
  })
}

const d1 = (args, stdout) =>
  execFileSync(
    "pnpm",
    ["exec", "wrangler", "d1", "execute", "SWAPS_DB", "--local", ...args],
    { stdio: ["ignore", stdout, "inherit"], encoding: "utf8" }
  )

if (mine) {
  const [{ results }] = JSON.parse(
    d1(
      [
        "--json",
        "--command",
        `SELECT id FROM students WHERE id NOT LIKE 'fake-%'
         AND consent_version IS NOT NULL ORDER BY created_at DESC LIMIT 1`
      ],
      "pipe"
    )
  )
  if (!results.length)
    throw new Error("Sign in on /index-marketplace first, then run this again.")
  const me = results[0].id
  // Matches go with their requests. The account and its session stay.
  sql.push(
    `DELETE FROM requests WHERE student_id = ${q(me)};`,
    `DELETE FROM outbox WHERE student_id = ${q(me)};`,
    `UPDATE students SET auto_hold = 0, active_at = ${now} WHERE id = ${q(me)};`
  )
  const HOUR = 60 * MIN
  let d = 0
  /** One request of mine for a module, wanting its next indexes. */
  const ask = (code, status, wanted, emailedAt = null) => {
    const list = Object.keys(indexes[code]).sort()
    const id = `demo-${++d}`
    const at = now - d * HOUR
    const have = list.at(-1)
    const wants = list.slice(0, wanted)
    const time = wanted > 1 && wholeTime(code, [have, ...wants])
    sql.push(
      `INSERT INTO requests (id, student_id, sem, have_code, have_index, status, created_at, updated_at)
       VALUES (${q(id)}, ${q(me)}, ${q(sem)}, ${q(code)}, ${q(have)}, ${q(status)}, ${at}, ${at});`
    )
    insertWants(
      id,
      [...wants, ...(time ? [time] : [])].map((want) => [code, want]),
      emailedAt
    )
    return { id, code, have, want: wants[0] }
  }
  /** A fake partner for it, and their match. */
  const pair = (request, status, partnerStatus, fields) => {
    const { id, code, have, want } = request
    const other = `fake-${id}`
    const row = {
      id: `demo-match-${id}`,
      sem,
      a_request: id,
      b_request: other,
      b_accept_at: now - HOUR,
      status,
      created_at: now - 2 * HOUR,
      expires_at: now + 20 * HOUR,
      ...fields
    }
    sql.push(
      `INSERT INTO students (id, email, name, telegram, telegram_key, auto_accept, consent_version, consent_at, created_at, expires_at, active_at)
       VALUES (${q(other)}, ${q(`${other}@e.ntu.edu.sg`)}, 'Sam', 'sam_demo', ${q(other)}, 1, 'fake', ${now}, ${now}, ${now + 90 * 1440 * MIN}, ${now});`,
      `INSERT INTO requests (id, student_id, sem, have_code, have_index, status, created_at, updated_at)
       VALUES (${q(other)}, ${q(other)}, ${q(sem)}, ${q(code)}, ${q(want)}, ${q(partnerStatus)}, ${now}, ${now});`,
      `INSERT INTO request_wants (request_id, rank, code, index_key)
       VALUES (${q(other)}, 1, ${q(code)}, ${q(have)});`,
      `INSERT INTO matches (${Object.keys(row).join(", ")})
       VALUES (${Object.values(row)
         .map((v) => (typeof v === "number" ? v : q(v)))
         .join(", ")});`
    )
  }
  pair(ask("SC2001", "matched", 2), "proposed", "matched", {})
  ask("SC1006", "open", 3, now - 2 * HOUR)
  pair(ask("SC1008", "done", 1), "completed", "done", {
    a_accept_at: now - HOUR,
    assumed: 1,
    closed_at: now - HOUR
  })
  if (all) {
    pair(ask("SC2005", "matched", 1), "accepted", "matched", {
      a_accept_at: now - HOUR
    })
    ask("MH1810", "stale", 1)
    pair(ask("SC1007", "cancelled", 1), "declined", "open", {
      closed_at: now - 3 * HOUR
    })
  }
}

mkdirSync("db/out", { recursive: true })
writeFileSync("db/out/fake-swaps.sql", sql.join("\n"))
d1(["--yes", "--file", "db/out/fake-swaps.sql"], "ignore")
