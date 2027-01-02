import { env } from "cloudflare:workers"
import { readFileSync } from "node:fs"
import path from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { GET } from "@/astro/pages/api/vacancies/[code]"
import { handleMcpRequest } from "@/lib/server/mcp/runtime"
import {
  cachedCourseVacancies,
  freshCourseVacancies,
  readCourseVacancies,
  readCoursesVacancies,
  readSemesterHistoryPage,
  readVacancyFeed,
  readVacancyFeedResponse
} from "@/lib/server/vacancy/feed"

import { d1 } from "../../../fixtures/d1"

const waitUntil = vi.hoisted(() => vi.fn())
vi.mock("cloudflare:workers", async (original) => ({
  ...(await original<typeof import("cloudflare:workers")>()),
  waitUntil
}))

const NOW = Date.parse("2026-12-20T10:00:00+08:00")
const TERM_NOW = Date.parse("2027-02-15T10:00:00+08:00")
const EMPTY = { semester: null, mode: "off", intervalMinutes: 0, courses: {} }

let sqlite: DatabaseSync
let db: D1Database

beforeEach(() => {
  waitUntil.mockClear()
  sqlite = new DatabaseSync(":memory:")
  sqlite.exec(
    readFileSync(
      path.join(__dirname, "../../../../db/migrations/0005_vacancies.sql"),
      "utf8"
    )
  )
  db = d1(sqlite)
})

afterEach(() => sqlite.close())

const latest = (sem: string, code: string, at: number, data: string) =>
  sqlite
    .prepare("INSERT INTO vacancy_latest VALUES (?, ?, ?, ?)")
    .run(sem, code, at, data)

const history = (
  sem: string,
  code: string,
  index: string,
  at: number,
  vacancies: number
) =>
  sqlite
    .prepare("INSERT INTO vacancy_history VALUES (?, ?, ?, ?, ?, 0)")
    .run(sem, code, index, at, vacancies)

describe("readCourseVacancies", () => {
  it("returns this course's newest reading and how long each index took to fill", async () => {
    latest("2026_1", "SC2002", 100, '{"10204":[9,0]}')
    latest("2026_2", "SC2002", 300, '{"10204":[0,7]}')
    latest("2026_2", "XX1000", 310, '{"20000":[1,0]}')
    history("2026_2", "SC2002", "10204", 300, 0)
    history("2026_2", "SC2002", "10204", 200, 5)
    // Another semester's and another course's rows must not count.
    history("2026_1", "SC2002", "10204", 100, 3)
    history("2026_2", "XX1000", "10204", 250, 0)

    const feed = await readCourseVacancies(db, "SC2002", NOW)
    expect(feed.semester).toBe("2026_2")
    expect(feed.courses).toEqual({
      SC2002: {
        at: 300,
        indexes: { "10204": [0, 7] },
        timeToFull: { "10204": 100 }
      }
    })
  })

  it("says the same as the whole feed about a course", async () => {
    latest("2026_2", "SC2002", 300, '{"10204":[0,7]}')
    latest("2026_2", "XX1000", 310, '{"20000":[1,0]}')

    const whole = await readVacancyFeed(db, NOW)
    const one = await readCourseVacancies(db, "SC2002", NOW)
    expect(Object.keys(whole.courses)).toEqual(["SC2002", "XX1000"])
    expect(one).toMatchObject({
      ...whole,
      courses: { SC2002: whole.courses.SC2002 }
    })
  })

  it("names the semester for a course NTU does not list", async () => {
    latest("2026_2", "SC2002", 200, "{}")
    const feed = await readCourseVacancies(db, "ZZ9999", NOW)
    expect(feed.semester).toBe("2026_2")
    expect(feed.courses).toEqual({})
  })

  it("is empty before the first sweep, without a database, and without the tables", async () => {
    const bare = d1(new DatabaseSync(":memory:"))
    expect(await readCourseVacancies(db, "SC2002", NOW)).toEqual(EMPTY)
    expect(await readCourseVacancies(undefined, "SC2002", NOW)).toEqual(EMPTY)
    expect(await readCourseVacancies(bare, "SC2002", NOW)).toEqual(EMPTY)
  })
})

describe("readCoursesVacancies", () => {
  it("reads only the requested codes in one statement, without history", async () => {
    latest("2026_1", "SC2002", 100, '{"10204":[9,0]}')
    latest("2026_2", "SC2002", 300, '{"10204":[0,7]}')
    latest("2026_2", "SC1003", 310, '{"10300":[52,8]}')
    latest("2026_2", "XX1000", 320, '{"20000":[1,0]}')
    const prepare = vi.spyOn(db, "prepare")
    const feed = await readCoursesVacancies(db, ["SC2002", "SC1003"], NOW)
    expect(prepare).toHaveBeenCalledTimes(1)
    expect(feed).toMatchObject({
      semester: "2026_2",
      courses: {
        SC2002: { at: 300, indexes: { "10204": [0, 7] } },
        SC1003: { at: 310, indexes: { "10300": [52, 8] } }
      }
    })
    expect(Object.keys(feed.courses).sort()).toEqual(["SC1003", "SC2002"])
    expect(feed.courses.SC2002).not.toHaveProperty("timeToFull")
  })

  it("names the semester when none of the codes are listed", async () => {
    latest("2026_2", "SC2002", 200, "{}")
    const feed = await readCoursesVacancies(db, ["ZZ9999", "YY1000"], NOW)
    expect(feed.semester).toBe("2026_2")
    expect(feed.courses).toEqual({})
  })

  it("is empty before the first sweep, without a database, without tables, or with no codes", async () => {
    const bare = d1(new DatabaseSync(":memory:"))
    expect(await readCoursesVacancies(db, ["SC2002"], NOW)).toEqual(EMPTY)
    expect(await readCoursesVacancies(undefined, ["SC2002"], NOW)).toEqual(
      EMPTY
    )
    expect(await readCoursesVacancies(bare, ["SC2002"], NOW)).toEqual(EMPTY)
    latest("2026_2", "SC2002", 300, '{"10204":[0,7]}')
    expect(await readCoursesVacancies(db, [], NOW)).toEqual(EMPTY)
  })
})

describe("readSemesterHistoryPage", () => {
  it("reads one semester in order, after a cursor", async () => {
    history("2026_1", "SC1000", "1", 100, 1)
    history("2026_2", "SC2002", "10204", 300, 0)
    history("2026_2", "SC1000", "10000", 200, 2)
    history("2026_2", "SC1000", "10000", 100, 1)
    history("2026_2", "SC2002", "10204", 200, 5)
    expect(await readSemesterHistoryPage(db, "2026_2", "")).toEqual({
      rows: [
        "2026_2,SC1000,10000,100,1,0",
        "2026_2,SC1000,10000,200,2,0",
        "2026_2,SC2002,10204,200,5,0",
        "2026_2,SC2002,10204,300,0,0"
      ],
      next: null
    })
    expect(
      await readSemesterHistoryPage(db, "2026_2", "SC1000,10000,100")
    ).toEqual({
      rows: [
        "2026_2,SC1000,10000,200,2,0",
        "2026_2,SC2002,10204,200,5,0",
        "2026_2,SC2002,10204,300,0,0"
      ],
      next: null
    })
  })

  it("follows the cursor past more than one page", async () => {
    sqlite.exec(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 10004)
      INSERT INTO vacancy_history
      SELECT '2026_2', 'SC' || (1000 + i % 5), '1000' || (i % 3), 1900000000000 + i, i, 0 FROM n`)
    history("2026_1", "SC1000", "10000", 1, 0)
    let after = ""
    let pages = 0
    const rows: string[] = []
    do {
      const page = await readSemesterHistoryPage(db, "2026_2", after)
      if (pages === 0) expect(page.next).not.toBeNull()
      rows.push(...page.rows)
      after = page.next ?? ""
      pages++
    } while (after)
    expect(pages).toBe(2)
    expect(rows).toHaveLength(10005)
    expect(new Set(rows).size).toBe(10005)
    expect(rows.every((row) => row.startsWith("2026_2,"))).toBe(true)
  })
})

describe("readVacancyFeedResponse", () => {
  it("matches readVacancyFeed and skips malformed rows", async () => {
    latest("2026_2", "SC2002", 300, '{"10204":[0,7]}')
    latest("2026_2", "XX1000", 310, "not-json")
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const expected = await readVacancyFeed(db, NOW)
      const { semester, response } = await readVacancyFeedResponse(db, NOW)
      expect(semester).toBe("2026_2")
      expect(await response.json()).toEqual(expected)
    } finally {
      errSpy.mockRestore()
    }
  })
})

describe("one course's edge copy", () => {
  const ORIGIN = "https://ntumods.com"

  const page = async (code: string) => {
    const url = new URL(`${ORIGIN}/api/vacancies/${code}`)
    const response = await GET({
      params: { code },
      url,
      request: new Request(url)
    } as unknown as Parameters<typeof GET>[0])
    return response.json()
  }

  const tool = async (code: string) => {
    const response = await handleMcpRequest(
      new Request(`${ORIGIN}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream"
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "get_vacancies", arguments: { code } }
        })
      }),
      ORIGIN
    )
    return response.text()
  }

  it("is shared by the module page and the MCP tool", async () => {
    const copies = new Map<string, Response>()
    vi.stubGlobal("caches", {
      default: {
        match: async (key: Request) => copies.get(key.url)?.clone(),
        put: async (key: Request, copy: Response) =>
          void copies.set(key.url, copy)
      }
    })
    latest("2026_2", "SC2002", 300, '{"10204":[41,7]}')
    latest("2026_2", "SC1003", 300, '{"10300":[52,8]}')
    const batch = vi.spyOn(db, "batch")
    env.DB = db
    try {
      expect(await tool("sc2002")).toContain("41")
      expect(await tool("SC2002")).toContain("41")
      expect(await page("SC2002")).toMatchObject({
        courses: { SC2002: { indexes: { "10204": [41, 7] } } }
      })
      expect(batch).toHaveBeenCalledTimes(1)
      await page("SC1003")
      expect(await tool("SC1003")).toContain("52")
      expect(batch).toHaveBeenCalledTimes(2)
    } finally {
      delete env.DB
      vi.unstubAllGlobals()
    }
  })

  it("reads cached courses and one D1 query for batch misses without writing cache", async () => {
    const copies = new Map<string, Response>()
    const put = vi.fn(async (key: Request, copy: Response) => {
      copies.set(key.url, copy)
    })
    vi.stubGlobal("caches", {
      default: {
        match: async (key: Request) => copies.get(key.url)?.clone(),
        put
      }
    })
    latest("2026_2", "SC2002", 300, '{"10204":[41,7]}')
    latest("2026_2", "SC1003", 310, '{"10300":[52,8]}')
    const prepare = vi.spyOn(db, "prepare")
    env.DB = db
    try {
      const response = await handleMcpRequest(
        new Request(`${ORIGIN}/mcp`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream"
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "get_vacancies",
              arguments: { codes: ["SC2002", "SC1003"] }
            }
          })
        }),
        ORIGIN
      )
      const body = await response.text()
      expect(body).toContain("41")
      expect(body).toContain("52")
      expect(prepare).toHaveBeenCalledTimes(1)
      expect(put).not.toHaveBeenCalled()
    } finally {
      delete env.DB
      vi.unstubAllGlobals()
    }
  })

  const stubCache = () => {
    const copies = new Map<string, Response>()
    const newest = () => [...copies.values()].at(-1)
    vi.stubGlobal("caches", {
      default: {
        match: async (key: Request) =>
          (copies.get(key.url) ?? newest())?.clone(),
        put: async (key: Request, copy: Response) => {
          copies.set(key.url, copy)
        }
      }
    })
    return copies
  }

  const cachedFeed = (freshUntil: number | null) =>
    new Response(
      JSON.stringify({
        semester: "2026_2",
        mode: "registration",
        intervalMinutes: 10,
        courses: { SC2002: { at: 300, indexes: { "10204": [41, 7] } } }
      }),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "X-Robots-Tag": "noindex",
          "Cache-Control": "public, max-age=900",
          ...(freshUntil === null
            ? {}
            : { "X-Vacancy-Fresh-Until": String(freshUntil) })
        }
      }
    )

  it("serves max-age=60 to callers while caching sweep-aligned TTLs with a fresh marker", async () => {
    const copies = stubCache()
    latest("2026_2", "SC2002", 300, '{"10204":[41,7]}')
    try {
      const registration = await freshCourseVacancies(db, ORIGIN, "SC2002", NOW)
      expect(registration.headers.get("cache-control")).toBe(
        "public, max-age=60"
      )
      expect(registration.headers.get("x-vacancy-fresh-until")).toBeNull()
      expect(await registration.json()).toMatchObject({
        mode: "registration",
        courses: { SC2002: { indexes: { "10204": [41, 7] } } }
      })
      await Promise.all(waitUntil.mock.calls.map((call) => call[0]))
      const registrationCache = [...copies.values()][0]
      expect(registrationCache.headers.get("cache-control")).toBe(
        "public, max-age=900"
      )
      expect(registrationCache.headers.get("x-vacancy-fresh-until")).toBe(
        String(NOW + 300_000)
      )

      copies.clear()
      waitUntil.mockClear()
      const term = await freshCourseVacancies(db, ORIGIN, "SC2002", TERM_NOW)
      expect(term.headers.get("cache-control")).toBe("public, max-age=60")
      await Promise.all(waitUntil.mock.calls.map((call) => call[0]))
      const termCache = [...copies.values()][0]
      expect(termCache.headers.get("cache-control")).toBe(
        "public, max-age=3600"
      )
      expect(termCache.headers.get("x-vacancy-fresh-until")).toBe(
        String(TERM_NOW + 1_800_000)
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("returns a fresh cached hit without D1 or waitUntil", async () => {
    const copies = stubCache()
    copies.set(
      "https://ntumods.com/api/vacancies/SC2002",
      cachedFeed(NOW + 100_000)
    )
    const batch = vi.spyOn(db, "batch")
    try {
      const hit = await cachedCourseVacancies(ORIGIN, "SC2002", {
        db,
        now: NOW
      })
      expect(hit).toBeInstanceOf(Response)
      expect(hit?.headers.get("cache-control")).toBe("public, max-age=60")
      expect(hit?.headers.get("x-vacancy-fresh-until")).toBeNull()
      expect(hit?.headers.get("x-robots-tag")).toBe("noindex")
      expect(await hit?.json()).toMatchObject({
        courses: { SC2002: { indexes: { "10204": [41, 7] } } }
      })
      expect(batch).not.toHaveBeenCalled()
      expect(waitUntil).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("serves a stale cached hit immediately and refreshes it in the background", async () => {
    const copies = stubCache()
    copies.set(
      "https://ntumods.com/api/vacancies/SC2002",
      cachedFeed(NOW - 1_000)
    )
    latest("2026_2", "SC2002", 300, '{"10204":[12,0]}')
    try {
      const stale = await cachedCourseVacancies(ORIGIN, "SC2002", {
        db,
        now: NOW
      })
      expect(await stale?.json()).toMatchObject({
        courses: { SC2002: { indexes: { "10204": [41, 7] } } }
      })
      expect(waitUntil).toHaveBeenCalled()
      await Promise.all(waitUntil.mock.calls.map((call) => call[0]))
      const callsAfterRefresh = waitUntil.mock.calls.length
      const refreshed = await cachedCourseVacancies(ORIGIN, "SC2002", {
        db,
        now: NOW
      })
      expect(await refreshed?.json()).toMatchObject({
        courses: { SC2002: { indexes: { "10204": [12, 0] } } }
      })
      expect(waitUntil.mock.calls.length).toBe(callsAfterRefresh)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
