import { env } from "cloudflare:workers"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { POST as code } from "@/astro/pages/api/swaps/auth/code"
import { POST as verify } from "@/astro/pages/api/swaps/auth/verify"
import * as answerApi from "@/astro/pages/api/swaps/answer"
import { POST as matchRoute } from "@/astro/pages/api/swaps/matches/[id]"
import { GET, POST as saveMe } from "@/astro/pages/api/swaps/me"
import { POST as change } from "@/astro/pages/api/swaps/requests/[id]"
import { POST as post } from "@/astro/pages/api/swaps/requests/index"
import { GET as getBoard } from "@/astro/pages/api/swaps/board"
import { makeAnswerToken } from "@/lib/server/swap/answer"
import { networkOf, UNUSED_CODES_PER_HOUR } from "@/lib/server/swap/auth"
import {
  addEmails,
  emailsToday,
  SWAP_CODE_DAILY_CAP,
  SWAP_EMAIL_DAILY_CAP
} from "@/lib/server/swap/cap"
import { readBoard } from "@/lib/server/swap/board"
import { runSwapJob } from "@/lib/server/swap/job"
import { deleteStudents } from "@/lib/server/swap/release"
import { DAY_MS } from "@/lib/swap/config"

import {
  all,
  ENDED,
  makeDbs,
  ADD_DROP,
  one,
  EARLY,
  PURGE_AT,
  SEM,
  type Dbs,
  ASSETS
} from "./d1"

const ORIGIN = "https://ntumods.com"
const bindings = env as unknown as WorkerEnv
let dbs: Dbs
let log: string[]

beforeEach(() => {
  dbs = makeDbs()
  Object.assign(bindings, { SWAPS_DB: dbs.db, DB: dbs.data, ASSETS })
  vi.useFakeTimers({ now: EARLY, toFake: ["Date"] })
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
    for (let i = 0; i < 5; i++) {
      const typo = await call(verify, {
        ...challenge,
        code: wrong(challenge.code)
      })
      expect(typo.status).toBe(400)
      expect(typo.body.error).toContain("Check it and try again")
    }
    const spent = await call(verify, challenge)
    expect(spent.status).toBe(400)
    expect(spent.body.error).toContain("Ask for a new one")
  })

  it("expires a code after ten minutes", async () => {
    const challenge = await requestCode("abc123@e.ntu.edu.sg")
    vi.setSystemTime(EARLY + 10 * 60_000)
    expect((await call(verify, challenge)).status).toBe(400)
  })

  it("limits codes per address: one a minute, five an hour", async () => {
    const ask = () => call(code, { email: "abc123@e.ntu.edu.sg" })
    expect((await ask()).status).toBe(200)
    expect((await ask()).status).toBe(429)
    for (let i = 1; i < 5; i++) {
      vi.setSystemTime(EARLY + i * 61_000)
      expect((await ask()).status).toBe(200)
    }
    vi.setSystemTime(EARLY + 6 * 61_000)
    expect((await ask()).status).toBe(429)
  })

  it("counts used codes towards the hour, but not the minute", async () => {
    for (let i = 0; i < 5; i++) await signUp("abc123")
    expect((await call(code, { email: "abc123@e.ntu.edu.sg" })).status).toBe(
      429
    )
  })

  it("closes once accounts have been deleted", async () => {
    vi.setSystemTime(PURGE_AT)
    expect((await call(code, { email: "abc@e.ntu.edu.sg" })).status).toBe(503)
  })

  it("reads the same IPv6 network however it is shortened", async () => {
    const network = (ip: string) =>
      networkOf("s", new Request(ORIGIN, from(ip)))
    expect(await network("2001:db8::1:0:0:0:9")).toBe(
      await network("2001:db8:0:1::9")
    )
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

  it("says to check an address that has bounced before", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const send = vi.fn().mockRejectedValue({ code: "E_RECIPIENT_SUPPRESSED" })
    Object.assign(bindings, { EMAIL: { send } })
    const { status, body } = await call(code, { email: "typo@e.ntu.edu.sg" })
    expect(status).toBe(400)
    expect(body.error).toContain("Check it for typos")
    // A corrected address, or this one, can be tried again at once.
    expect(all(dbs.swaps, "SELECT * FROM login_codes")).toHaveLength(0)
    // Nor does it use up the day's email.
    expect(await emailsToday(dbs.db, EARLY)).toBe(0)
  })

  const from = (ip: string) => ({ headers: { "cf-connecting-ip": ip } })
  const ask = (name: string, ip: string) =>
    call(code, { email: `${name}@e.ntu.edu.sg` }, from(ip))

  it("lets a busy campus network sign in, however many it is", async () => {
    // Everyone asks twice and uses the second code.
    for (let i = 0; i < 2 * UNUSED_CODES_PER_HOUR; i++) {
      vi.setSystemTime(EARLY + i * 1000)
      expect((await ask(`s${i}`, "155.69.1.1")).status).toBe(200)
      dbs.swaps.exec("UPDATE login_codes SET created_at = created_at - 60000")
      const { status, body } = await ask(`s${i}`, "155.69.1.1")
      expect(status).toBe(200)
      const done = await call(verify, {
        challengeId: body.challengeId,
        code: sentCode()
      })
      expect(done.status).toBe(200)
    }
  })

  it("stops a network that leaves codes unused, for an hour", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    for (let i = 0; i < UNUSED_CODES_PER_HOUR; i++)
      // One IPv6 connection, a new address each time.
      expect((await ask(`x${i}`, `2001:db8::${i + 1}`)).status).toBe(200)
    const refused = await ask("real", "2001:0db8:0:0:ffff::1")
    expect(refused.status).toBe(429)
    expect(refused.body.error).toContain("Switch to mobile data")
    expect(warn).toHaveBeenCalledOnce()
    // Other networks carry on, and it does too once an hour has gone.
    expect((await ask("real", "2001:db8:0:1::1")).status).toBe(200)
    expect((await ask("other", "155.69.1.1")).status).toBe(200)
    vi.setSystemTime(EARLY + 3_600_000)
    expect((await ask("later", "2001:db8::1")).status).toBe(200)
    expect(
      JSON.stringify(all(dbs.swaps, "SELECT * FROM login_codes"))
    ).not.toContain("2001:")
  })

  it("keeps the last of the day's email for matches", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    await addEmails(dbs.db, EARLY, SWAP_CODE_DAILY_CAP - 1)
    expect((await ask("last", "1.1.1.1")).status).toBe(200)
    const refused = await ask("next", "1.1.1.1")
    expect(refused.status).toBe(503)
    expect(refused.body.error).toContain("Try again tomorrow")
    expect(await emailsToday(dbs.db, EARLY)).toBe(SWAP_CODE_DAILY_CAP)
    expect(SWAP_CODE_DAILY_CAP).toBeLessThan(SWAP_EMAIL_DAILY_CAP)
  })

  it("refuses a blocked student", async () => {
    const cookie = await signUp("abc")
    dbs.swaps.exec("UPDATE students SET blocked_at = 1")
    expect((await call(post, { have: ref("10001") }, { cookie })).status).toBe(
      403
    )
    const me = await call(GET, undefined, { cookie, method: "GET" })
    expect(me.body.signedIn).toBe(false)
    vi.setSystemTime(EARLY + 61_000)
    const challenge = await requestCode("abc@e.ntu.edu.sg")
    expect((await call(verify, challenge)).status).toBe(403)
  })
})

describe("limits on one account", () => {
  const contacts = (n: number, at: number) => {
    const { id } = one<{ id: string }>(dbs.swaps, "SELECT id FROM students")
    for (let i = 0; i < n; i++)
      dbs.swaps.exec(
        `INSERT INTO contact_log VALUES ('${id}', 'x${i}', 'm${i}-${at}', 'contact', ${at})`
      )
  }

  it("still hold after the account is deleted and they sign up again", async () => {
    await signUp("abc")
    contacts(5, EARLY)
    const { id } = one<{ id: string }>(dbs.swaps, "SELECT id FROM students")
    await deleteStudents(dbs.db, [id], EARLY)
    vi.setSystemTime(EARLY + 61_000)
    const again = await signUp("abc")
    const me = await call(GET, undefined, { cookie: again, method: "GET" })
    expect(me.body.contactLimit).toEqual({ until: EARLY + DAY_MS })
  })

  it("say when there is room again, or that there is none", async () => {
    const cookie = await signUp("abc")
    const limit = async () =>
      (await call(GET, undefined, { cookie, method: "GET" })).body.contactLimit
    contacts(4, EARLY)
    expect(await limit()).toBeNull()
    contacts(5, EARLY - 2 * DAY_MS)
    expect(await limit()).toBeNull()
    contacts(6, EARLY - 3 * DAY_MS)
    expect(await limit()).toEqual({ until: null })
  })

  it("stop endless posting and cancelling", async () => {
    const cookie = await signUp("abc")
    let last = 0
    for (let i = 0; i <= 20; i++) {
      const body = { have: ref("10001"), wants: [ref("10002")] }
      last = (await call(post, body, { cookie })).status
      dbs.swaps.exec("UPDATE requests SET status = 'cancelled'")
    }
    expect(last).toBe(429)
    expect(one(dbs.swaps, "SELECT COUNT(*) AS n FROM requests")).toEqual({
      n: 20
    })
  })
})

describe("route guards", () => {
  const body = { have: ref("10001"), wants: [ref("10002")] }

  it("refuses cross-site, non-JSON and large bodies", async () => {
    const cross = { headers: { origin: "https://evil.example" } }
    expect((await call(post, body, cross)).status).toBe(403)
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
  })

  it("closes posting after add/drop but still allows cancel", async () => {
    const cookie = await signUp("abc")
    const posted = await call(post, body, { cookie })
    const id = posted.body.requests[0].id
    vi.setSystemTime(ENDED)
    // The 30 day session has run out by then.
    dbs.swaps.exec(`UPDATE sessions SET expires_at = ${ENDED * 2}`)
    expect((await call(post, body, { cookie })).status).toBe(409)
    const cancelled = await call(change, { action: "cancel" }, { cookie, id })
    expect(cancelled.body.requests[0].status).toBe("cancelled")
  })
})

describe("requests", () => {
  it("validates, caps and refuses a second request for a module", async () => {
    const cookie = await signUp("abc")
    const ask = (have: unknown, wants: unknown) =>
      call(post, { have, wants }, { cookie })
    expect((await ask(ref("10001"), [ref("10001")])).status).toBe(400)
    expect((await ask(ref("10001"), [ref("99999")])).status).toBe(400)
    expect((await ask(ref("10001"), [])).status).toBe(400)
    expect(
      (await ask(ref("10001"), [ref("10002"), ref("10003", "SC2002")])).body
    ).toEqual({
      error: "You can only swap for another index of the same module."
    })
    expect((await ask(ref("10001"), [ref("10002"), ref("10003")])).status).toBe(
      200
    )
    expect((await ask(ref("10001"), [ref("10002")])).status).toBe(409)
    expect((await ask(ref("10004"), [ref("10002")])).body.error).toBe(
      "You already have a request for SC2001. A module can have one at a time."
    )
    for (let i = 2; i <= 8; i++)
      expect(
        (await ask(ref("10001", `SC200${i}`), [ref("10010", `SC200${i}`)]))
          .status
      ).toBe(200)
    expect(
      (await ask(ref("10001", "SC2009"), [ref("10010", "SC2009")])).status
    ).toBe(409)
    expect(
      one(
        dbs.swaps,
        "SELECT offered, wanted FROM index_stats WHERE index_key = '10002' AND code = 'SC2001'"
      )
    ).toEqual({ offered: 0, wanted: 1 })
  })

  it("replaces a waiting request in one step, or leaves it alone", async () => {
    const cookie = await signUp("abc")
    const ask = (have: string, wants: string[], replace?: string) =>
      call(
        post,
        { have: ref(have), wants: wants.map((w) => ref(w)), replace },
        { cookie }
      )
    await ask("10001", ["10002"])
    const { id } = one<{ id: string }>(dbs.swaps, "SELECT id FROM requests")
    const statuses = () =>
      all(
        dbs.swaps,
        "SELECT have_index, status FROM requests ORDER BY have_index"
      )
    // A refused post keeps the old one.
    expect((await ask("10003", ["99999"], id)).status).toBe(400)
    dbs.swaps.exec("UPDATE requests SET status = 'matched'")
    const late = await ask("10003", ["10002"], id)
    expect(late.status).toBe(409)
    expect(late.body.error).toContain("just been matched")
    expect(statuses()).toEqual([{ have_index: "10001", status: "matched" }])

    dbs.swaps.exec("UPDATE requests SET status = 'stale'")
    expect((await ask("10003", ["10002"], id)).status).toBe(200)
    expect(statuses()).toEqual([
      { have_index: "10001", status: "cancelled" },
      { have_index: "10003", status: "open" }
    ])
  })

  it("posts choices with gaps, stores them and returns them", async () => {
    const cookie = await signUp("abc")
    const posted = await call(
      post,
      {
        have: ref("10001"),
        wants: [
          { ...ref("10002"), choice: 2 },
          { ...ref("10003"), choice: 2, any: true },
          { ...ref("10004"), choice: 7 }
        ]
      },
      { cookie }
    )
    expect(posted.status).toBe(200)
    expect(
      all(
        dbs.swaps,
        "SELECT rank, index_key, choice, any_time FROM request_wants ORDER BY rank"
      )
    ).toEqual([
      { rank: 1, index_key: "10002", choice: 1, any_time: 0 },
      { rank: 2, index_key: "10003", choice: 1, any_time: 1 },
      { rank: 3, index_key: "10004", choice: 2, any_time: 0 }
    ])
    const me = await call(GET, undefined, { cookie, method: "GET" })
    expect(me.body.requests[0].wants).toEqual([
      {
        code: "SC2001",
        index: "10002",
        choice: 1,
        any: false,
        vacancyEmailedAt: null
      },
      {
        code: "SC2001",
        index: "10003",
        choice: 1,
        any: true,
        vacancyEmailedAt: null
      },
      {
        code: "SC2001",
        index: "10004",
        choice: 2,
        any: false,
        vacancyEmailedAt: null
      }
    ])
  })

  it("refuses more than ten choices in one post", async () => {
    const cookie = await signUp("abc")
    const wants = Array.from({ length: 11 }, (_, i) => ({
      ...ref(String(10002 + i)),
      choice: i + 1
    }))
    const posted = await call(post, { have: ref("10001"), wants }, { cookie })
    expect(posted.status).toBe(400)
    expect(posted.body.error).toBe("Pick at most 10 times or indexes.")
  })

  it("refuses the same index twice, in a post or added", async () => {
    const cookie = await signUp("abc")
    const twice = [ref("10003"), ref("10003")]
    const posted = await call(
      post,
      { have: ref("10001"), wants: twice },
      { cookie }
    )
    await call(post, { have: ref("10001"), wants: [ref("10002")] }, { cookie })
    const { id } = one<{ id: string }>(dbs.swaps, "SELECT id FROM requests")
    const added = await call(
      change,
      { action: "add", wants: twice },
      { cookie, id }
    )
    for (const { status, body } of [posted, added])
      expect([status, body.error]).toEqual([
        400,
        "Each index you want must be different."
      ])
  })

  it("adds a time after old rows, and refuses an eleventh choice", async () => {
    const cookie = await signUp("abc")
    await call(post, { have: ref("10001"), wants: [ref("10002")] }, { cookie })
    const { id } = one<{ id: string }>(dbs.swaps, "SELECT id FROM requests")
    dbs.swaps.exec(
      `INSERT INTO request_wants (request_id, rank, code, index_key)
       VALUES ('${id}', 2, 'SC2001', '10003')`
    )
    const added = await call(
      change,
      { action: "add", wants: [{ ...ref("10004"), any: true }] },
      { cookie, id }
    )
    expect(added.status).toBe(200)
    expect(
      all(
        dbs.swaps,
        "SELECT index_key, choice, any_time FROM request_wants ORDER BY rank"
      )
    ).toEqual([
      { index_key: "10002", choice: 1, any_time: 0 },
      { index_key: "10003", choice: null, any_time: 0 },
      { index_key: "10004", choice: 3, any_time: 1 }
    ])
    expect(added.body.requests[0].wants).toEqual([
      {
        code: "SC2001",
        index: "10002",
        choice: 1,
        any: false,
        vacancyEmailedAt: null
      },
      {
        code: "SC2001",
        index: "10003",
        choice: 2,
        any: false,
        vacancyEmailedAt: null
      },
      {
        code: "SC2001",
        index: "10004",
        choice: 3,
        any: true,
        vacancyEmailedAt: null
      }
    ])

    const full = await signUp("def")
    const ten = Array.from({ length: 10 }, (_, i) => ref(String(10002 + i)))
    await call(post, { have: ref("10001"), wants: ten }, { cookie: full })
    const { id: fullId } = one<{ id: string }>(
      dbs.swaps,
      "SELECT r.id FROM requests r JOIN students s ON s.id = r.student_id WHERE s.email LIKE 'def@%'"
    )
    const eleventh = await call(
      change,
      { action: "add", wants: [ref("10012")] },
      { cookie: full, id: fullId }
    )
    expect(eleventh.status).toBe(409)
    expect(eleventh.body.error).toBe(
      "A request can want at most 50 indexes, in 10 choices."
    )
  })

  it("adds a last want to a request, up to fifty indexes, and reopens it", async () => {
    const cookie = await signUp("abc")
    const other = await signUp("def")
    await call(post, { have: ref("10001"), wants: [ref("10002")] }, { cookie })
    const { id } = one<{ id: string }>(dbs.swaps, "SELECT id FROM requests")
    dbs.swaps.exec("UPDATE requests SET status = 'stale'")
    const add = (want: unknown, as = cookie) =>
      call(change, { action: "add", wants: [want] }, { cookie: as, id })

    const added = await add(ref("10003"))
    expect(added.body.requests[0]).toMatchObject({
      status: "open",
      wants: [ref("10002"), ref("10003")]
    })
    expect((await add(ref("10003"))).status).toBe(409)
    expect(
      one(dbs.swaps, "SELECT wanted FROM index_stats WHERE index_key = '10003'")
    ).toEqual({ wanted: 1 })
    expect((await add(ref("10001"))).status).toBe(400)
    expect((await add(ref("99999"))).status).toBe(400)
    expect((await add(ref("10004"), other)).status).toBe(404)

    const old = Array.from(
      { length: 47 },
      (_, i) => `('${id}', ${i + 3}, 'SC2001', 'x${i}', 2)`
    ).join(", ")
    dbs.swaps.exec(
      `INSERT INTO request_wants (request_id, rank, code, index_key, choice) VALUES ${old}`
    )
    const two = [ref("10004"), ref("10005")]
    expect(
      (await call(change, { action: "add", wants: two }, { cookie, id })).status
    ).toBe(409)
    expect((await add(ref("10005"))).status).toBe(200)
    expect((await add(ref("10004"))).status).toBe(409)

    // A matched request keeps its match and takes the index as a next choice.
    dbs.swaps.exec(
      "UPDATE requests SET status = 'matched'; DELETE FROM request_wants WHERE rank > 3"
    )
    expect((await add(ref("10004"))).body.requests[0]).toMatchObject({
      status: "matched"
    })
    dbs.swaps.exec("UPDATE requests SET status = 'cancelled'")
    expect((await add(ref("10005"))).status).toBe(409)
  })

  it("stores the vacancies of wanted indexes, to notice when one opens", async () => {
    dbs.course.exec(
      `INSERT INTO vacancy_latest VALUES ('${SEM}', 'SC2001', 1, '{"10002":[0,3]}')`
    )
    const cookie = await signUp("abc")
    await call(
      post,
      { have: ref("10001"), wants: [ref("10002"), ref("10003")] },
      { cookie }
    )
    expect(
      all(dbs.swaps, "SELECT last_vacancies FROM request_wants ORDER BY rank")
    ).toEqual([{ last_vacancies: 0 }, { last_vacancies: null }])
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

    const board = await readBoard(dbs.db, EARLY)
    expect(board).toMatchObject({ semester: SEM, phase: "early" })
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

    vi.setSystemTime(ADD_DROP)
    dbs.swaps.exec(`UPDATE sessions SET expires_at = ${ADD_DROP * 2}`)
    await runSwapJob(
      { db: dbs.db, data: dbs.data, send: null, secret: null },
      ADD_DROP
    )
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
      telegram: null,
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
    const after = await readBoard(dbs.db, ADD_DROP)
    expect(after.recentlyTaken).toHaveLength(1)
    expect(after.offers).toEqual([])
    // Off season, a new semester with no swaps shows the last one that had any.
    dbs.swaps.exec(`UPDATE index_stats SET sem = '2026_1';
      UPDATE taken_swaps SET sem = '2026_1'`)
    const offSeason = await readBoard(dbs.db, Date.parse("2027-05-01"))
    expect(offSeason).toMatchObject({ semester: "2026_1", phase: "ended" })
  })

  it("gives an empty board without a swap database", async () => {
    expect(await readBoard(undefined, EARLY)).toMatchObject({
      semester: null,
      phase: "early",
      offers: []
    })
  })
})

/** Two students with an accepted match, during add/drop unless told. */
async function accepted(at = ADD_DROP) {
  const a = await signUp("aaa")
  const b = await signUp("bbb")
  for (const [cookie, have, want] of [
    [a, "10001", "10002"],
    [b, "10002", "10001"]
  ])
    await call(post, { have: ref(have), wants: [ref(want)] }, { cookie })
  vi.setSystemTime(at)
  dbs.swaps.exec(`UPDATE sessions SET expires_at = ${ADD_DROP * 2}`)
  await job(at)
  const id = one<{ id: string }>(dbs.swaps, "SELECT id FROM matches").id
  for (const cookie of [a, b])
    await call(matchRoute, { action: "accept" }, { cookie, id })
  const act = (cookie: string, action: string) =>
    call(matchRoute, { action }, { cookie, id })
  return { a, b, id, act }
}

const job = (now: number) =>
  runSwapJob({ db: dbs.db, data: dbs.data, send: null, secret: null }, now)
const me = async (cookie: string) =>
  (await call(GET, undefined, { cookie, method: "GET" })).body

/** Asked, then assumed, leaving the clock at the closing time. */
async function silence() {
  await job(ADD_DROP + DAY_MS)
  dbs.swaps.exec(
    `UPDATE outbox SET sent_at = ${ADD_DROP} WHERE kind = 'match_accepted'`
  )
  await job(ADD_DROP + 2 * DAY_MS)
  vi.setSystemTime(ADD_DROP + 2 * DAY_MS)
}

const taken = () =>
  all(
    dbs.swaps,
    "SELECT taken, taken_at FROM index_stats WHERE code = 'SC2001' ORDER BY index_key"
  )
const swaps = () => all(dbs.swaps, "SELECT * FROM taken_swaps")
const requestStatuses = () =>
  all<{ status: string }>(
    dbs.swaps,
    "SELECT status FROM requests ORDER BY have_index, created_at"
  ).map((r) => r.status)

describe("outcomes", () => {
  it("counts an assumed swap once when confirmed", async () => {
    const { a, b, act } = await accepted()
    await silence()
    expect((await me(a)).matches[0]).toMatchObject({
      status: "completed",
      assumed: true,
      asking: false,
      canUndo: true
    })
    const both = await Promise.all([act(a, "completed"), act(b, "completed")])
    expect(both.map((r) => r.status)).toEqual([200, 200])
    expect(both[0].body.matches[0].assumed).toBe(false)
    expect(swaps()).toHaveLength(1)
    expect(taken()).toMatchObject([{ taken: 1 }, { taken: 1 }])
    expect((await act(b, "completed")).status).toBe(200)
  })

  it("reverses a confirmed swap once, whoever says it did not happen", async () => {
    const { a, b, act } = await accepted()
    dbs.swaps.exec(
      `INSERT INTO taken_swaps (sem, a_code, a_index, b_code, b_index, at)
       VALUES ('${SEM}', 'SC2001', '10001', 'SC2001', '10009', 5);
       UPDATE index_stats SET taken = 1, taken_at = 5 WHERE index_key = '10001'`
    )
    await act(a, "completed")
    const [first, second] = await Promise.all([act(a, "undo"), act(b, "undo")])
    expect([first.status, second.status]).toEqual([200, 200])
    expect(taken()).toEqual([
      { taken: 1, taken_at: 5 },
      { taken: 0, taken_at: null }
    ])
    expect(swaps()).toHaveLength(1)
    expect(requestStatuses()).toEqual(["open", "open"])
    expect((await act(a, "undo")).status).toBe(200)
  })

  it("reopens only my request after silence", async () => {
    const { a, act } = await accepted()
    await silence()
    const undone = await act(a, "undo")
    expect(undone.body.requests[0].status).toBe("open")
    expect(undone.body.matches[0]).toMatchObject({
      status: "failed",
      assumed: false,
      canUndo: false
    })
    expect(requestStatuses()).toEqual(["open", "done"])
    expect(taken()).toMatchObject([{ taken: 0 }, { taken: 0 }])
  })

  it("refuses an undo with a newer request for the module, or too late", async () => {
    const { a, act } = await accepted()
    await silence()
    await call(
      post,
      { have: ref("10002"), wants: [ref("10003")] },
      { cookie: a }
    )
    const clash = await act(a, "undo")
    expect(clash).toMatchObject({
      status: 409,
      body: {
        error:
          "You already have a newer request for this module. Cancel it first, then try again."
      }
    })
    expect(
      one(dbs.swaps, "SELECT status FROM matches WHERE closed_at IS NOT NULL")
    ).toEqual({ status: "completed" })
    vi.setSystemTime(Date.now() + 7 * 86_400_000)
    expect((await act(a, "undo")).status).toBe(409)
    vi.setSystemTime(ENDED)
    dbs.swaps.exec(`UPDATE sessions SET expires_at = ${ENDED * 2}`)
    expect((await act(a, "undo")).status).toBe(409)
  })

  it("takes a swap as done only once add/drop has started", async () => {
    const { a, act } = await accepted(EARLY)
    expect((await me(a)).matches[0].contact).not.toBeNull()
    expect(await act(a, "completed")).toMatchObject({
      status: 409,
      body: {
        error:
          "The add/drop period starts on 11 Jan. Swap from then, and tell us after."
      }
    })
    vi.setSystemTime(ADD_DROP)
    expect((await act(a, "completed")).status).toBe(200)
  })

  it("takes still arranging and it fell through, late clicks included", async () => {
    const { a, b, act } = await accepted()
    await job(ADD_DROP + DAY_MS)
    expect((await me(a)).matches[0].asking).toBe(true)
    for (const _ of [1, 2])
      expect((await act(a, "waiting")).body.matches[0]).toMatchObject({
        status: "accepted",
        asking: false
      })
    vi.setSystemTime(ENDED)
    expect((await act(a, "waiting")).status).toBe(409)
    expect((await act(a, "failed")).status).toBe(200)
    expect((await act(b, "failed")).status).toBe(200)
    expect((await act(b, "waiting")).status).toBe(409)
    expect(requestStatuses()).toEqual(["open", "open"])
  })

  it("holds back new and reopened requests until answered", async () => {
    const { a, act } = await accepted()
    await job(ADD_DROP + DAY_MS)
    const ask = () =>
      call(
        post,
        { have: ref("10003", "SC2002"), wants: [ref("10004", "SC2002")] },
        { cookie: a }
      )
    expect(await ask()).toMatchObject({
      status: 409,
      body: { error: "Tell us how your last match went first." }
    })
    dbs.swaps.exec(
      `INSERT INTO requests SELECT 'old', id, '${SEM}', 'SC2003', '10005', 'stale', 0, 0
       FROM students WHERE email = 'aaa@e.ntu.edu.sg'`
    )
    const reopen = () =>
      call(change, { action: "reopen" }, { cookie: a, id: "old" })
    expect((await reopen()).status).toBe(409)
    await act(a, "waiting")
    expect((await ask()).status).toBe(200)
    expect((await reopen()).status).toBe(200)
  })

  it("holds back a new request while a match waits for my answer", async () => {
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
    vi.setSystemTime(ADD_DROP)
    await job(ADD_DROP)
    const ask = (cookie: string) =>
      call(
        post,
        { have: ref("10003", "SC2002"), wants: [ref("10004", "SC2002")] },
        { cookie }
      )
    expect((await ask(a)).body.error).toBe(
      "You have a match waiting. Accept or decline it first."
    )
    const id = one<{ id: string }>(dbs.swaps, "SELECT id FROM matches").id
    await call(matchRoute, { action: "accept" }, { cookie: a, id })
    expect((await ask(a)).status).toBe(200)
  })
})

describe("board route", () => {
  const callBoard = async (path = "/api/swaps/board") => {
    const url = new URL(`${ORIGIN}${path}`)
    return getBoard({ url, request: new Request(url) } as never) as Response
  }

  it("canonicalises query strings and caches by swap phase", async () => {
    const redirect = await callBoard("/api/swaps/board?utm=1")
    expect(redirect.status).toBe(308)
    expect(redirect.headers.get("location")).toBe("/api/swaps/board")
    expect(redirect.headers.get("cache-control")).toBe("public, max-age=86400")
    expect(redirect.headers.get("cache-tag")).toBe("swap-board")

    const open = await callBoard()
    expect(open.status).toBe(200)
    expect(open.headers.get("cache-control")).toBe("public, max-age=60")
    expect(open.headers.get("cloudflare-cdn-cache-control")).toBe(
      "public, max-age=60, stale-while-revalidate=300, stale-if-error=3600"
    )
    expect(open.headers.get("cache-tag")).toBe("swap-board")

    vi.setSystemTime(ENDED)
    const ended = await callBoard()
    expect(ended.status).toBe(200)
    expect(ended.headers.get("cache-control")).toBe("public, max-age=300")
    expect(ended.headers.get("cloudflare-cdn-cache-control")).toBe(
      "public, max-age=3600, stale-while-revalidate=86400, stale-if-error=86400"
    )
    expect(ended.headers.get("cache-tag")).toBe("swap-board")

    delete (bindings as Partial<WorkerEnv>).SWAPS_DB
    const empty = await callBoard()
    expect(empty.status).toBe(200)
    expect(empty.headers.get("cache-control")).toBe("no-store")
  })

  it("reads the board through a D1 read session", async () => {
    const session = {
      prepare: vi.fn((sql: string) => dbs.db.prepare(sql)),
      batch: vi.fn((statements: D1PreparedStatement[]) =>
        dbs.db.batch(statements)
      )
    }
    const withSession = vi.fn(() => session as unknown as D1Database)
    Object.assign(bindings, {
      SWAPS_DB: { ...dbs.db, withSession } as unknown as D1Database
    })

    const res = await callBoard()
    expect(res.status).toBe(200)
    expect(withSession).toHaveBeenCalledWith("first-unconstrained")
    expect(session.batch).toHaveBeenCalled()
  })
})

describe("answering from an email", () => {
  const SECRET = "dev-only-swap-secret"
  const answer = (token: unknown, action?: string) =>
    call(answerApi.POST, { token, action })

  async function asked() {
    const match = await accepted()
    await job(ADD_DROP + DAY_MS)
    const owner = one<{ email: string }>(
      dbs.swaps,
      `SELECT s.email FROM matches m JOIN requests r ON r.id = m.a_request
       JOIN students s ON s.id = r.student_id`
    ).email
    const side: "a" | "b" = owner.startsWith("aaa") ? "a" : "b"
    return {
      ...match,
      side,
      token: await makeAnswerToken(SECRET, match.id, side)
    }
  }

  it("has no GET, which a mail scanner would follow", () => {
    expect("GET" in answerApi).toBe(false)
  })

  it("shows the match without names, emails or ids", async () => {
    const { token } = await asked()
    const seen = await answer(token)
    expect(seen.body).toEqual({
      give: ref("10001"),
      get: ref("10002"),
      status: "accepted",
      assumed: false,
      canUndo: false
    })
    expect(seen.headers.get("cache-control")).toBe("private, no-store")
  })

  it("refuses a forged or altered token", async () => {
    const { id, side, token } = await asked()
    const other = side === "a" ? "b" : "a"
    const forged = token.replace(`.${side}.`, `.${other}.`)
    for (const bad of [
      forged,
      `${token}x`,
      `${token}.x`,
      id,
      null,
      await makeAnswerToken("another secret", id, side),
      await makeAnswerToken(SECRET, "no-such-match", side)
    ])
      expect(await answer(bad, "completed")).toMatchObject({
        status: 400,
        body: { error: "This link is not valid." }
      })
  })

  it("answers as that side and counts as activity", async () => {
    const { token } = await asked()
    dbs.swaps.exec("UPDATE students SET active_at = 0")
    expect((await answer(token, "accept")).status).toBe(400)
    expect((await answer(token, "completed")).body).toMatchObject({
      status: "completed",
      canUndo: true
    })
    expect(swaps()).toHaveLength(1)
    expect(
      all(dbs.swaps, "SELECT email FROM students WHERE active_at > 0")
    ).toEqual([{ email: "aaa@e.ntu.edu.sg" }])
    expect((await answer(token, "undo")).body.status).toBe("failed")
    expect(swaps()).toEqual([])
  })

  it("refuses a blocked student", async () => {
    const { token } = await asked()
    dbs.swaps.exec("UPDATE students SET blocked_at = 1")
    expect((await answer(token)).status).toBe(403)
  })
})

describe("activity", () => {
  const activeAt = () =>
    one<{ active_at: number | null }>(
      dbs.swaps,
      "SELECT active_at FROM students"
    ).active_at

  it("is set by sign-in and changes, not by reads or failures", async () => {
    const cookie = await signUp("abc")
    expect(activeAt()).toBe(EARLY)
    vi.setSystemTime(EARLY + 1000)
    await me(cookie)
    await call(post, { have: ref("10001"), wants: [] }, { cookie })
    expect(activeAt()).toBe(EARLY)
    await call(post, { have: ref("10001"), wants: [ref("10002")] }, { cookie })
    expect(activeAt()).toBe(EARLY + 1000)
  })

  it("says auto accept is paused until they change something", async () => {
    const cookie = await signUp("abc")
    const save = () =>
      call(saveMe, { name: null, autoAccept: true }, { cookie })
    expect((await save()).body.autoAcceptPaused).toBe(false)
    vi.setSystemTime(ADD_DROP + 86_400_000)
    dbs.swaps.exec(`UPDATE sessions SET expires_at = ${ADD_DROP * 2}`)
    expect((await me(cookie)).autoAcceptPaused).toBe(true)
    expect((await save()).body.autoAcceptPaused).toBe(false)
  })
})
