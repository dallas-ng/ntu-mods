import { env } from "cloudflare:workers"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { POST as code } from "@/astro/pages/api/swaps/auth/code"
import { POST as verify } from "@/astro/pages/api/swaps/auth/verify"
import { POST as matchRoute } from "@/astro/pages/api/swaps/matches/[id]"
import { DELETE, GET, POST as saveMe } from "@/astro/pages/api/swaps/me"
import { POST as change } from "@/astro/pages/api/swaps/requests/[id]"
import { POST as post } from "@/astro/pages/api/swaps/requests/index"
import { POST as watch } from "@/astro/pages/api/swaps/watches"
import { readBoard } from "@/lib/server/swap/board"
import { runSwapJob } from "@/lib/server/swap/job"

import {
  all,
  ENDED,
  makeDbs,
  MATCHING,
  one,
  POSTING,
  SEM,
  type Dbs
} from "./d1"

const ORIGIN = "https://ntumods.com"
const bindings = env as unknown as WorkerEnv
let dbs: Dbs
let log: string[]

beforeEach(() => {
  dbs = makeDbs()
  Object.assign(bindings, { SWAPS_DB: dbs.db, DB: dbs.data })
  vi.useFakeTimers({ now: POSTING, toFake: ["Date"] })
  log = []
  vi.spyOn(console, "log").mockImplementation((line) => log.push(String(line)))
})
afterEach(() => {
  for (const key of Object.keys(env)) delete (env as never)[key]
  dbs.swaps.close()
  dbs.course.close()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

type Route = typeof post
async function call(
  route: Route,
  body?: unknown,
  {
    cookie = "",
    headers = {} as Record<string, string>,
    method = "POST",
    id = ""
  } = {}
) {
  const request = new Request(`${ORIGIN}/api/swaps/x`, {
    method,
    headers: {
      ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
      cookie,
      ...headers
    },
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined
  })
  const response = (await route({
    request,
    params: { id }
  } as never)) as Response
  return {
    status: response.status,
    headers: response.headers,
    body: (await response.json()) as Record<string, any>
  }
}

const sentCode = () => log.at(-1)!.match(/code is (\d{6})/)![1]

async function requestCode(email: string) {
  const { body } = await call(code, { email, turnstileToken: null })
  return { challengeId: body.challengeId as string, code: sentCode() }
}

async function signUp(name: string) {
  const challenge = await requestCode(`${name}@e.ntu.edu.sg`)
  const done = await call(verify, challenge)
  expect(done.status).toBe(200)
  const cookie = done.headers.get("set-cookie")!.split(";")[0]
  await call(
    saveMe,
    { name: null, autoAccept: false, consent: true },
    { cookie }
  )
  return cookie
}

const ref = (index: string, mod = "SC2001") => ({ code: mod, index })
const wrong = (right: string) => (right === "000000" ? "000001" : "000000")

describe("sign-in", () => {
  it("signs in with the code once, and sets a strict cookie", async () => {
    const challenge = await requestCode("abc123@e.ntu.edu.sg")
    const done = await call(verify, challenge)
    expect(done.body).toMatchObject({
      signedIn: true,
      onboarded: false,
      email: "abc123@e.ntu.edu.sg"
    })
    expect(done.headers.get("set-cookie")).toMatch(
      /^ntumods_swap=[\w-]{43}; Path=\/api\/swaps; HttpOnly; SameSite=Strict; Max-Age=2592000; Secure$/
    )
    expect(done.headers.get("cache-control")).toBe("private, no-store")
    expect((await call(verify, challenge)).status).toBe(400)
    // Only hashes are stored.
    const row = one<{ token_hash: string }>(dbs.swaps, "SELECT * FROM sessions")
    expect(done.headers.get("set-cookie")).not.toContain(row.token_hash)
  })

  it("stops after five wrong codes", async () => {
    const challenge = await requestCode("abc123@e.ntu.edu.sg")
    for (let i = 0; i < 5; i++)
      expect(
        (await call(verify, { ...challenge, code: wrong(challenge.code) }))
          .status
      ).toBe(400)
    expect((await call(verify, challenge)).status).toBe(400)
  })

  it("expires a code after ten minutes", async () => {
    const challenge = await requestCode("abc123@e.ntu.edu.sg")
    vi.setSystemTime(POSTING + 10 * 60_000)
    expect((await call(verify, challenge)).status).toBe(400)
  })

  it("limits codes per address: one a minute, five an hour", async () => {
    const ask = () => call(code, { email: "abc123@e.ntu.edu.sg" })
    expect((await ask()).status).toBe(200)
    expect((await ask()).status).toBe(429)
    for (let i = 1; i < 5; i++) {
      vi.setSystemTime(POSTING + i * 61_000)
      expect((await ask()).status).toBe(200)
    }
    vi.setSystemTime(POSTING + 6 * 61_000)
    expect((await ask()).status).toBe(429)
  })

  it("is not ready in production without email", async () => {
    vi.stubEnv("DEV", false)
    bindings.SWAP_SECRET = "s"
    expect((await call(GET, undefined, { method: "GET" })).body).toEqual({
      signedIn: false,
      signInReady: false,
      turnstileSiteKey: null
    })
    expect((await call(code, { email: "abc@e.ntu.edu.sg" })).status).toBe(503)
  })

  it("refuses other addresses", async () => {
    expect((await call(code, { email: "abc@gmail.com" })).status).toBe(400)
  })

  it("refuses a blocked student", async () => {
    const cookie = await signUp("abc")
    dbs.swaps.exec("UPDATE students SET blocked_at = 1")
    expect((await call(post, { have: ref("10001") }, { cookie })).status).toBe(
      403
    )
    vi.setSystemTime(POSTING + 61_000)
    const challenge = await requestCode("abc@e.ntu.edu.sg")
    expect((await call(verify, challenge)).status).toBe(403)
  })
})

describe("a blocked student", () => {
  it("can delete their data without lifting the block", async () => {
    const cookie = await signUp("abc")
    await call(post, { have: ref("10001"), wants: [ref("10002")] }, { cookie })
    dbs.swaps.exec("UPDATE students SET blocked_at = 1, name = 'Abc'")
    const gone = await call(DELETE, undefined, { cookie, method: "DELETE" })
    expect(gone.body.signedIn).toBe(false)
    expect(all(dbs.swaps, "SELECT * FROM requests")).toEqual([])
    expect(all(dbs.swaps, "SELECT * FROM sessions")).toEqual([])
    expect(one(dbs.swaps, "SELECT * FROM students")).toMatchObject({
      email: "abc@e.ntu.edu.sg",
      name: null,
      consent_version: null,
      blocked_at: 1
    })
    // The unconsented-account purge leaves it until the usual date.
    await runSwapJob(
      { db: dbs.db, data: dbs.data, send: null },
      POSTING + 2 * 86_400_000
    )
    vi.setSystemTime(POSTING + 61_000)
    const again = await requestCode("abc@e.ntu.edu.sg")
    expect((await call(verify, again)).status).toBe(403)
  })
})

describe("route guards", () => {
  const body = { have: ref("10001"), wants: [ref("10002")] }

  it("refuses cross-site, non-JSON and large bodies", async () => {
    const cross = { headers: { origin: "https://evil.example" } }
    expect((await call(post, body, cross)).status).toBe(403)
    expect(
      (await call(DELETE, undefined, { ...cross, method: "DELETE" })).status
    ).toBe(403)
    const form = { headers: { "Content-Type": "text/plain" } }
    expect((await call(post, body, form)).status).toBe(415)
    expect((await call(post, { big: "x".repeat(5000) })).status).toBe(413)
  })

  it("needs a session and consent", async () => {
    expect((await call(post, body)).status).toBe(401)
    const challenge = await requestCode("abc@e.ntu.edu.sg")
    const done = await call(verify, challenge)
    const cookie = done.headers.get("set-cookie")!.split(";")[0]
    expect((await call(post, body, { cookie })).status).toBe(403)
    expect(
      (await call(saveMe, { name: null, autoAccept: false }, { cookie })).status
    ).toBe(400)
    expect(
      (
        await call(
          saveMe,
          { name: "http://x", autoAccept: false, consent: true },
          { cookie }
        )
      ).status
    ).toBe(400)
  })

  it("answers 503 to every change when switched off", async () => {
    const cookie = await signUp("abc")
    bindings.INDEX_SWAP_DISABLED = "1"
    expect((await call(post, body, { cookie })).status).toBe(503)
    expect((await call(code, { email: "x@e.ntu.edu.sg" })).status).toBe(503)
    expect(
      (await call(DELETE, undefined, { cookie, method: "DELETE" })).status
    ).toBe(503)
  })

  it("closes posting after add/drop but still allows cancel and delete", async () => {
    const cookie = await signUp("abc")
    const posted = await call(post, body, { cookie })
    const id = posted.body.requests[0].id
    vi.setSystemTime(ENDED)
    // The 30 day session has run out by then.
    dbs.swaps.exec(`UPDATE sessions SET expires_at = ${ENDED * 2}`)
    expect((await call(post, body, { cookie })).status).toBe(409)
    expect(
      (await call(watch, { ...ref("10003"), on: true }, { cookie })).status
    ).toBe(409)
    const cancelled = await call(change, { action: "cancel" }, { cookie, id })
    expect(cancelled.body.requests[0].status).toBe("cancelled")
    const gone = await call(DELETE, undefined, { cookie, method: "DELETE" })
    expect(gone.body.signedIn).toBe(false)
    expect(gone.headers.get("set-cookie")).toContain("Max-Age=0")
    expect(all(dbs.swaps, "SELECT * FROM students")).toEqual([])
  })
})

describe("requests and watches", () => {
  it("validates, caps and refuses a second request for one index", async () => {
    const cookie = await signUp("abc")
    const ask = (have: unknown, wants: unknown) =>
      call(post, { have, wants }, { cookie })
    expect((await ask(ref("10001"), [ref("10001")])).status).toBe(400)
    expect((await ask(ref("10001"), [ref("99999")])).status).toBe(400)
    expect((await ask(ref("10001"), [])).status).toBe(400)
    expect(
      (await ask(ref("10001"), [ref("10002"), ref("10003", "SC2002")])).status
    ).toBe(200)
    expect((await ask(ref("10001"), [ref("10002")])).status).toBe(409)
    for (let i = 2; i <= 8; i++)
      expect((await ask(ref(`1000${i}`), [ref("10010")])).status).toBe(200)
    expect((await ask(ref("10009"), [ref("10010")])).status).toBe(409)
    expect(
      one(
        dbs.swaps,
        "SELECT offered, wanted FROM index_stats WHERE index_key = '10002' AND code = 'SC2001'"
      )
    ).toEqual({ offered: 1, wanted: 1 })
  })

  it("stores the current vacancy count with a new watch", async () => {
    dbs.course.exec(
      `INSERT INTO vacancy_latest VALUES ('${SEM}', 'SC2001', 1, '{"10001":[0,3]}')`
    )
    const cookie = await signUp("abc")
    const on = await call(watch, { ...ref("10001"), on: true }, { cookie })
    expect(on.body.watches).toHaveLength(1)
    expect(one(dbs.swaps, "SELECT last_vacancies FROM watches")).toEqual({
      last_vacancies: 0
    })
    const off = await call(watch, { ...ref("10001"), on: false }, { cookie })
    expect(off.body.watches).toEqual([])
  })
})

describe("a swap from start to finish", () => {
  it("hides the contact until both accept, and again after close", async () => {
    const a = await signUp("aaa")
    const b = await signUp("bbb")
    await call(
      post,
      { have: ref("10001"), wants: [ref("10002")] },
      { cookie: a }
    )
    await call(
      post,
      { have: ref("10002"), wants: [ref("10001")] },
      { cookie: b }
    )

    const board = await readBoard({ db: dbs.db, data: dbs.data }, POSTING)
    expect(board).toMatchObject({ semester: SEM, phase: "posting" })
    expect(board.offers[0]).toMatchObject({
      code: "SC2001",
      index: "10001",
      count: 1,
      wants: [["SC2001", "10002", 1]]
    })
    expect(board.stats.SC2001["10001"].slice(0, 3)).toEqual([1, 1, 0])
    const ids = all<{ id: string }>(
      dbs.swaps,
      "SELECT id FROM students UNION SELECT id FROM requests"
    )
    for (const secret of ["@", "aaa", "bbb", ...ids.map((r) => r.id)])
      expect(JSON.stringify(board)).not.toContain(secret)

    vi.setSystemTime(MATCHING)
    dbs.swaps.exec(`UPDATE sessions SET expires_at = ${MATCHING * 2}`)
    await runSwapJob({ db: dbs.db, data: dbs.data, send: null }, MATCHING)
    const me = async (cookie: string) =>
      (await call(GET, undefined, { cookie, method: "GET" })).body
    const id = (await me(a)).matches[0].id
    const first = await call(
      matchRoute,
      { action: "accept" },
      { cookie: a, id }
    )
    expect(first.body.matches[0]).toMatchObject({
      iAccepted: true,
      theyAccepted: false,
      contact: null
    })
    const second = await call(
      matchRoute,
      { action: "accept" },
      { cookie: b, id }
    )
    expect(second.body.matches[0].contact).toEqual({
      email: "aaa@e.ntu.edu.sg",
      name: null
    })
    const done = await call(
      matchRoute,
      { action: "completed" },
      { cookie: a, id }
    )
    expect(done.body.matches[0]).toMatchObject({
      status: "completed",
      contact: null
    })
    const after = await readBoard({ db: dbs.db, data: dbs.data }, MATCHING)
    expect(after.recentlyTaken).toHaveLength(1)
    expect(after.offers).toEqual([])
    // Off season, a new semester with no swaps shows the last one that had any.
    dbs.course.exec(`INSERT INTO semesters VALUES ('2027_1', 20271);
      INSERT INTO offerings VALUES ('SC2001', '2027_1')`)
    const offSeason = await readBoard(
      { db: dbs.db, data: dbs.data },
      Date.parse("2027-05-01")
    )
    expect(offSeason).toMatchObject({ semester: SEM, phase: "ended" })
  })

  it("gives an empty board without a swap database", async () => {
    expect(await readBoard({ data: dbs.data }, POSTING)).toMatchObject({
      semester: null,
      phase: "posting",
      offers: []
    })
  })
})
