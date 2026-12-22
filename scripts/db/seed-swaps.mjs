// Fake index swaps for the local board: `pnpm db:seed-swaps`. Always local.
// Rerunning replaces the fake rows; `pnpm db:seed-local` removes them.
// The fake students accept every match, so one person can test a whole swap.
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"

const [newest] = JSON.parse(readFileSync("src/data/api/semesters.json", "utf8"))
const sem = process.argv[2] ?? newest.code.replace(";", "_")
const indexes = JSON.parse(
  readFileSync(`src/data/api/indexes/${sem}.json`, "utf8")
)

const MODULES = ["SC1006", "SC1007", "SC1008", "SC2001", "SC2005", "MH1810"]
const MIN = 60_000
const now = Date.now()
const q = (value) => `'${String(value).replaceAll("'", "''")}'`
const sql = [
  "DELETE FROM students WHERE id LIKE 'fake-%';",
  "DELETE FROM taken_swaps WHERE id >= 900000;"
]
const lists = MODULES.filter(
  (code) => Object.keys(indexes[code] ?? {}).length >= 4
).map((code) => [code, Object.keys(indexes[code]).sort()])
if (lists.length < 2)
  throw new Error(`Not enough modules with indexes in ${sem}`)

// One module per code prefix in turn, so the board spans levels and schools.
const prefixes = Object.groupBy(
  Object.keys(indexes)
    .filter(
      (code) =>
        !MODULES.includes(code) && Object.keys(indexes[code]).length >= 4
    )
    .sort(),
  (code) => code.slice(0, 2)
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

let n = 0
const post = (code, index, wants, minutesAgo) => {
  const id = `fake-${++n}`
  const at = now - minutesAgo * MIN
  sql.push(
    `INSERT INTO students (id, email, name, auto_accept, consent_version, consent_at, created_at, expires_at, active_at)
     VALUES (${q(id)}, ${q(`${id}@e.ntu.edu.sg`)}, ${q(`Fake ${n}`)}, 1, 'fake', ${at}, ${at}, ${now + 90 * 1440 * MIN}, ${now});`,
    `INSERT INTO requests (id, student_id, sem, have_code, have_index, status, created_at, updated_at)
     VALUES (${q(id)}, ${q(id)}, ${q(sem)}, ${q(code)}, ${q(index)}, 'open', ${at}, ${at});`,
    ...wants.map(
      ([wantCode, want], i) =>
        `INSERT INTO request_wants VALUES (${q(id)}, ${i + 1}, ${q(wantCode)}, ${q(want)});`
    )
  )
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
  // Another module, as with BDEs.
  const [otherCode, [other]] = lists[(i + 1) % lists.length]
  if (i % 2 === 0) post(code, d, [[otherCode, other]], 1500 + i * 300)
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

mkdirSync("db/out", { recursive: true })
writeFileSync("db/out/fake-swaps.sql", sql.join("\n"))
execFileSync(
  "pnpm",
  [
    "exec",
    "wrangler",
    "d1",
    "execute",
    "SWAPS_DB",
    "--local",
    "--yes",
    "--file",
    "db/out/fake-swaps.sql"
  ],
  { stdio: ["ignore", "ignore", "inherit"] }
)
console.log(
  `Posted ${n} fake requests for ${sem}. The board is cached for a minute.`
)
