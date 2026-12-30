import { env } from "cloudflare:workers"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { POST as logout } from "@/astro/pages/api/swaps/auth/logout"
import { GET } from "@/astro/pages/api/swaps/me"
import { POST as post } from "@/astro/pages/api/swaps/requests/index"
import { POST as finish } from "@/astro/pages/api/swaps/telegram/finish"
import {
  DELETE as remove,
  POST as start
} from "@/astro/pages/api/swaps/telegram/index"
import { signIn } from "@/lib/server/swap/auth"
import { runSwapJob } from "@/lib/server/swap/job"
import { deleteStudents } from "@/lib/server/swap/release"
import { CONSENT_VERSION } from "@/lib/swap/config"

import { ADD_DROP, all, makeDbs, one, PURGE_AT, type Dbs, ASSETS } from "./d1"

const RETURN = "https://ntumods.com/index-swap/telegram"
let dbs: Dbs
let claims: Record<string, unknown>
let tokenRequest: { headers: Headers; body: URLSearchParams } | null

const b64 = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url")

beforeEach(() => {
  dbs = makeDbs()
  Object.assign(env, {
    SWAPS_DB: dbs.db,
    DB: dbs.data,
    ASSETS,
    SWAP_SECRET: "secret",
    TELEGRAM_CLIENT_ID: "777",
    TELEGRAM_CLIENT_SECRET: "shh"
  })
  vi.useFakeTimers({ now: ADD_DROP, toFake: ["Date"] })
  claims = {
    iss: "https://oauth.telegram.org",
    aud: "777",
    exp: ADD_DROP / 1000 + 600,
    sub: "42",
    preferred_username: "sam_ntu"
  }
  tokenRequest = null
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe("https://oauth.telegram.org/token")
    tokenRequest = {
      headers: new Headers(init.headers),
      body: init.body as URLSearchParams
    }
    return Response.json({ id_token: `x.${b64(claims)}.x` })
  })
})
afterEach(() => {
  for (const key of Object.keys(env)) delete (env as never)[key]
  dbs.swaps.close()
  dbs.course.close()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

async function call(
  route: typeof start,
  cookie: string,
  body?: unknown,
  method = "POST"
) {
  const request = new Request("https://ntumods.com/api/swaps/x", {
    method,
    headers: { cookie, "Content-Type": "application/json" },
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined
  })
  const res = (await route({ request, params: {} } as never)) as Response
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}

const signUp = async (name: string) => {
  const { token } = await signIn(
    dbs.db,
    "secret",
    `${name}@e.ntu.edu.sg`,
    PURGE_AT,
    ADD_DROP
  )
  dbs.swaps.exec(`UPDATE students SET consent_version = '${CONSENT_VERSION}'`)
  return `ntumods_swap=${token}`
}

const begin = async (cookie: string) =>
  new URL((await call(start, cookie)).body.url).searchParams

const connect = async (cookie: string) =>
  call(finish, cookie, {
    code: "c",
    state: (await begin(cookie)).get("state")
  })

describe("connecting Telegram", () => {
  it("saves the username Telegram vouches for", async () => {
    const cookie = await signUp("aaa")
    const query = await begin(cookie)
    expect(Object.fromEntries(query)).toMatchObject({
      client_id: "777",
      redirect_uri: RETURN,
      response_type: "code",
      code_challenge_method: "S256"
    })
    const done = await call(finish, cookie, {
      code: "c",
      state: query.get("state")
    })
    expect(done.body.telegram).toBe("sam_ntu")
    expect(tokenRequest!.headers.get("authorization")).toBe(
      `Basic ${btoa("777:shh")}`
    )
    // The verifier is the one the challenge was made from.
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(tokenRequest!.body.get("code_verifier")!)
    )
    expect(Buffer.from(digest).toString("base64url")).toBe(
      query.get("code_challenge")
    )
    expect(
      one<{ telegram_key: string }>(dbs.swaps, "SELECT * FROM students")
        .telegram_key
    ).not.toContain("42")
    expect(
      (await call(remove, cookie, undefined, "DELETE")).body.telegram
    ).toBe(null)
  })

  it("refuses a state made for someone else, changed or run out", async () => {
    const a = await signUp("aaa")
    const b = await signUp("bbb")
    const state = (await begin(a)).get("state")!
    const [until, sign] = state.split(".")
    for (const [cookie, value] of [
      [b, state],
      [a, `${Number(until) + 1}.${sign}`],
      [a, undefined]
    ] as const)
      expect(
        (await call(finish, cookie, { code: "c", state: value })).status
      ).toBe(400)
    vi.setSystemTime(ADD_DROP + 3_600_001)
    expect((await call(finish, a, { code: "c", state })).status).toBe(400)
    expect(tokenRequest).toBeNull()
  })

  it.each([
    ["another issuer", { iss: "https://evil.example" }],
    ["another bot", { aud: "778" }],
    ["an old token", { exp: ADD_DROP / 1000 - 1 }],
    ["no username", { preferred_username: undefined }],
    ["an odd username", { preferred_username: "a/../b" }]
  ])("refuses %s", async (_, patch) => {
    const cookie = await signUp("aaa")
    Object.assign(claims, patch)
    expect((await connect(cookie)).status).toBe(400)
    expect(
      one<{ telegram: null }>(dbs.swaps, "SELECT telegram FROM students")
        .telegram
    ).toBeNull()
  })

  it("lets one Telegram account serve one student", async () => {
    const a = await signUp("aaa")
    const b = await signUp("bbb")
    expect((await connect(a)).status).toBe(200)
    expect((await connect(a)).status).toBe(200)
    expect((await connect(b)).status).toBe(409)
  })

  it("is refused in production until the bot is set up", async () => {
    const cookie = await signUp("aaa")
    delete env.TELEGRAM_CLIENT_SECRET
    vi.stubEnv("DEV", false)
    expect((await call(start, cookie)).status).toBe(503)
  })

  it("gives a match the username and never the email", async () => {
    const a = await signUp("aaa")
    const b = await signUp("bbb")
    await connect(a)
    const ref = (index: string) => ({ code: "SC2001", index })
    await call(post, a, { have: ref("10001"), wants: [ref("10002")] })
    await call(post, b, { have: ref("10002"), wants: [ref("10001")] })
    dbs.swaps.exec("UPDATE students SET auto_accept = 1")
    const sent: { to: string; text: string }[] = []
    await runSwapJob(
      {
        db: dbs.db,
        data: dbs.data,
        send: async (email) => void sent.push(email as never),
        secret: "secret"
      },
      ADD_DROP
    )
    const toB = await call(GET, b, undefined, "GET")
    expect(toB.body.matches[0].contact).toEqual({
      name: null,
      telegram: "sam_ntu",
      email: null
    })
    expect(JSON.stringify(toB.body)).not.toContain("aaa@")
    expect(sent.find((s) => s.to.startsWith("bbb"))!.text).not.toContain("aaa@")
    expect(sent.find((s) => s.to.startsWith("aaa"))!.text).toContain(
      "Emailing them shows it to them"
    )
  })
})

describe("activity log", () => {
  it("keeps what a student did, without who they are, after the account is deleted", async () => {
    const cookie = await signUp("aaa")
    await connect(cookie)
    await call(post, cookie, {
      have: { code: "SC2001", index: "10001", note: "aaa@e.ntu.edu.sg" },
      wants: [{ code: "SC2001", index: "10002" }]
    })
    const again = await signUp("aaa")
    await call(logout, again)
    const { id } = one<{ id: string }>(dbs.swaps, "SELECT id FROM students")
    await deleteStudents(dbs.db, [id], ADD_DROP)
    const rows = all<{ student_id: string; action: string; detail: string }>(
      dbs.swaps,
      "SELECT * FROM activity_log ORDER BY id"
    )
    expect(rows.map((row) => row.action)).toEqual([
      "registered",
      "telegram_started",
      "telegram_connected",
      "request_posted",
      // The clock has not moved since they registered.
      "registered",
      "signed_out",
      "account_expired"
    ])
    expect(new Set(rows.map((row) => row.student_id)).size).toBe(1)
    expect(JSON.parse(rows[3].detail)).toEqual({
      have: { code: "SC2001", index: "10001" },
      wants: [{ code: "SC2001", index: "10002", choice: 1, any: false }],
      replaced: false
    })
    expect(JSON.stringify(rows)).not.toMatch(/@|sam_ntu/)
  })
})
