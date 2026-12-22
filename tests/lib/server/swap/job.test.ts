import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { EmailMessage } from "@/lib/server/email/send"
import { markActive } from "@/lib/server/swap/auth"
import { emailCountKey } from "@/lib/server/swap/cap"
import { pickMatches, runSwapJob } from "@/lib/server/swap/job"
import { actOnMatch } from "@/lib/server/swap/matches"
import { deleteStudents } from "@/lib/server/swap/release"
import { MATCH_TTL_MS } from "@/lib/swap/config"

import {
  addPair,
  addRequest,
  addStudent,
  all,
  makeDbs,
  MATCHING,
  one,
  POSTING,
  PURGE_AT,
  SEM,
  type Dbs
} from "./d1"

const MIN = 60_000
let dbs: Dbs
let sent: EmailMessage[]
const send = async (message: (typeof sent)[number]) => {
  sent.push(message)
}

beforeEach(() => {
  dbs = makeDbs()
  sent = []
})
afterEach(() => {
  dbs.swaps.close()
  dbs.course.close()
  vi.restoreAllMocks()
})

const run = (
  now = MATCHING,
  deps: Partial<{ send: typeof send | null; secret: string | null }> = {}
) => runSwapJob({ db: dbs.db, data: dbs.data, send, secret: "s", ...deps }, now)
const match = () =>
  one<{ id: string; status: string; expires_at: number }>(
    dbs.swaps,
    "SELECT * FROM matches"
  )
const statuses = () =>
  all<{ id: string; status: string }>(
    dbs.swaps,
    "SELECT id, status FROM requests ORDER BY id"
  ).map((r) => r.status)
const count = (table: string) =>
  one<{ n: number }>(dbs.swaps, `SELECT COUNT(*) AS n FROM ${table}`).n
const act = (
  student: string,
  action: string,
  now = MATCHING,
  reason?: string
) => actOnMatch(dbs.db, student, match().id, { action, reason }, now)

describe("pickMatches", () => {
  const request = (
    id: string,
    have: string,
    wants: string[],
    createdAt = 0,
    student = id
  ) => ({ id, student, have, wants, createdAt })

  it("takes the best ranks first, using each request once", () => {
    expect(
      pickMatches([
        request("1", "A", ["C", "B"]),
        request("2", "B", ["A"], 1),
        request("3", "C", ["A"], 2)
      ])
    ).toEqual([["1", "3"]])
  })

  it("prefers the older request between equal ranks", () => {
    expect(
      pickMatches([
        request("new", "A", ["B"], 9),
        request("old", "A", ["B"], 1),
        request("x", "B", ["A"], 5)
      ])
    ).toEqual([["old", "x"]])
  })

  it("skips a pair seen before and a student's own requests", () => {
    const pair = [request("1", "A", ["B"]), request("2", "B", ["A"])]
    expect(pickMatches(pair, new Set(["1|2"]))).toEqual([])
    expect(pickMatches(pair.map((r) => ({ ...r, student: "same" })))).toEqual(
      []
    )
  })
})

describe("matching", () => {
  it("matches mutual requests only during add/drop", async () => {
    addPair(dbs.swaps)
    expect((await run(POSTING)).matched).toBe(0)
    const result = await run()
    expect(result).toMatchObject({ matched: 1, emails_sent: 2, errors: [] })
    expect(match()).toMatchObject({
      status: "proposed",
      expires_at: MATCHING + MATCH_TTL_MS
    })
    expect(statuses()).toEqual(["matched", "matched"])
    expect(sent.map((m) => m.to).sort()).toEqual([
      "a@e.ntu.edu.sg",
      "b@e.ntu.edu.sg"
    ])
    // No contact before both accept.
    expect(sent[0].text).not.toMatch(/@e\.ntu|Name /)
  })

  it("accepts for the side with auto accept on", async () => {
    addPair(dbs.swaps, { aAuto: true })
    expect(await run()).toMatchObject({ matched: 1, auto_released: 0 })
    expect(match().status).toBe("proposed")
    expect(sent.map((m) => m.to)).toEqual(["b@e.ntu.edu.sg"])
  })

  it("releases contacts at once when both have auto accept on", async () => {
    addPair(dbs.swaps, { aAuto: true, bAuto: true })
    expect(await run()).toMatchObject({ matched: 1, auto_released: 1 })
    expect(match().status).toBe("accepted")
    const toA = sent.find((m) => m.to === "a@e.ntu.edu.sg")!
    expect(toA.text).toContain("Name b, b@e.ntu.edu.sg")
    expect(toA.text).not.toContain("different modules")
  })

  it("skips blocked and unconsented students", async () => {
    addPair(dbs.swaps)
    dbs.swaps.exec("UPDATE students SET consent_version = NULL WHERE id = 'a'")
    expect((await run()).matched).toBe(0)
  })

  it("never proposes the same pair again", async () => {
    addPair(dbs.swaps)
    await run()
    await act("a", "decline")
    expect(statuses()).toEqual(["open", "open"])
    expect((await run(MATCHING + MIN)).matched).toBe(0)
  })

  it("claims nothing for a request that is no longer open", async () => {
    addPair(dbs.swaps)
    dbs.swaps.exec("UPDATE requests SET status = 'cancelled' WHERE id = 'rb'")
    const { claimMatches } = await import("@/lib/server/swap/job")
    const done = await claimMatches(
      dbs.db,
      SEM,
      [["m1", "ra", "rb"]],
      { matchingOpensAt: MATCHING, closesAt: PURGE_AT },
      MATCHING
    )
    expect(done.matched).toBe(0)
    expect(statuses()).toEqual(["open", "cancelled"])
    expect(count("outbox")).toBe(0)
  })

  it("copes with 2,000 open requests in one run", async () => {
    dbs.swaps.exec("BEGIN")
    for (let i = 0; i < 1000; i++) {
      addStudent(dbs.swaps, `x${i}`)
      addStudent(dbs.swaps, `y${i}`)
      addRequest(dbs.swaps, `rx${i}`, `x${i}`, "10001", ["10002"])
      addRequest(dbs.swaps, `ry${i}`, `y${i}`, "10002", ["10001"])
    }
    dbs.swaps.exec("COMMIT")
    expect((await run(MATCHING, { send: null })).matched).toBe(1000)
    expect(
      one<{ n: number }>(
        dbs.swaps,
        "SELECT COUNT(*) AS n FROM requests WHERE status = 'matched'"
      ).n
    ).toBe(2000)
  })
})

describe("match actions", () => {
  beforeEach(async () => {
    addPair(dbs.swaps)
    await run()
    sent = []
  })

  it("releases contacts when both accept at the same moment", async () => {
    await Promise.all([act("a", "accept"), act("b", "accept")])
    expect(match().status).toBe("accepted")
    // Whoever was last saw the contact on the page.
    expect((await run(MATCHING + MIN)).emails_sent).toBe(1)
  })

  it("lets only one of accept and decline win", async () => {
    await act("a", "accept")
    const results = await Promise.allSettled([
      act("b", "accept"),
      act("a", "decline")
    ])
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1)
    expect(["accepted", "declined"]).toContain(match().status)
    expect(statuses()).toEqual(
      match().status === "accepted" ? ["matched", "matched"] : ["open", "open"]
    )
  })

  it("answers 404 to a student who is not in the match", async () => {
    addStudent(dbs.swaps, "c")
    await expect(act("c", "accept")).rejects.toMatchObject({ status: 404 })
  })

  it("counts a completed swap once", async () => {
    dbs.swaps.exec(
      `INSERT INTO index_stats (sem, code, index_key, updated_at) VALUES
       ('${SEM}', 'SC2001', '10001', 0), ('${SEM}', 'SC2001', '10002', 0)`
    )
    await expect(act("a", "completed")).rejects.toMatchObject({ status: 409 })
    await act("a", "accept")
    await act("b", "accept")
    await Promise.all([act("a", "completed"), act("b", "completed")])
    expect(count("taken_swaps")).toBe(1)
    expect(all(dbs.swaps, "SELECT taken FROM index_stats")).toEqual([
      { taken: 1 },
      { taken: 1 }
    ])
    expect(statuses()).toEqual(["done", "done"])
  })

  it("reopens both, with no email, when a swap fails", async () => {
    await act("a", "accept")
    await act("b", "accept")
    await act("a", "failed")
    expect(match().status).toBe("failed")
    expect(statuses()).toEqual(["open", "open"])
    expect((await run(MATCHING + MIN)).emails_sent).toBe(0)
  })

  it("holds auto accept for a student who never replied, until they act", async () => {
    dbs.swaps.exec("UPDATE students SET auto_accept = 1")
    await act("a", "accept")
    await act("b", "accept")
    await act("a", "no_reply")
    expect(statuses()).toEqual(["open", "open"])
    addStudent(dbs.swaps, "c")
    dbs.swaps.exec("UPDATE students SET auto_accept = 1")
    addRequest(dbs.swaps, "rc", "c", "10001", ["10002"])
    dbs.swaps.exec("UPDATE requests SET status = 'cancelled' WHERE id = 'ra'")
    expect(await run(MATCHING + MIN)).toMatchObject({
      matched: 1,
      auto_released: 0
    })
    expect(sent.map((m) => m.to)).toEqual(["b@e.ntu.edu.sg"])
    await markActive(dbs.db, "b", MATCHING)
    expect(
      one(dbs.swaps, "SELECT auto_hold FROM students WHERE id = 'b'")
    ).toEqual({ auto_hold: 0 })
  })

  it("blocks after three reporters and cancels their requests", async () => {
    await act("a", "accept")
    await act("b", "accept")
    await act("a", "report", MATCHING, "not_holding")
    for (const id of ["c", "d"]) {
      addStudent(dbs.swaps, id)
      dbs.swaps.exec(
        `INSERT INTO reports VALUES ('${match().id}', '${id}', 'b', 'abuse', 0)`
      )
    }
    // Reporting again adds no reporter but applies the threshold.
    await act("a", "report", MATCHING, "not_holding")
    expect(
      one(dbs.swaps, "SELECT blocked_at FROM students WHERE id = 'b'")
    ).toEqual({ blocked_at: MATCHING })
    expect(statuses()).toEqual(["open", "cancelled"])
  })
})

describe("expiry", () => {
  it("pauses the side that did not answer and reopens the other", async () => {
    addPair(dbs.swaps)
    await run()
    await act("a", "accept")
    const later = MATCHING + MATCH_TTL_MS
    expect((await run(later)).expired).toBe(1)
    expect(match().status).toBe("expired")
    expect(statuses()).toEqual(["open", "stale"])
    expect((await run(later + MIN)).emails_sent).toBe(0)
  })
})

describe("asking whether they swapped", () => {
  const ASK = MATCHING + MATCH_TTL_MS
  const rows = () =>
    one<Record<string, number | string | null>>(
      dbs.swaps,
      "SELECT status, assumed, asked_at, expires_at, closed_at FROM matches"
    )
  beforeEach(async () => {
    addPair(dbs.swaps, { aAuto: true, bAuto: true })
    dbs.swaps.exec(
      `INSERT INTO index_stats (sem, code, index_key, updated_at) VALUES
       ('${SEM}', 'SC2001', '10001', 0), ('${SEM}', 'SC2001', '10002', 0)`
    )
    await run()
    sent = []
  })

  it("asks first, then takes silence as swapped without counting it", async () => {
    expect(await run(ASK)).toMatchObject({ asked: 1, assumed: 0, expired: 0 })
    expect(rows()).toMatchObject({
      status: "accepted",
      asked_at: ASK,
      expires_at: ASK + MATCH_TTL_MS
    })
    expect(statuses()).toEqual(["matched", "matched"])
    const DONE = ASK + MATCH_TTL_MS
    expect((await run(DONE - MIN)).assumed).toBe(0)
    expect(await run(DONE)).toMatchObject({ asked: 0, assumed: 1 })
    expect(rows()).toMatchObject({
      status: "completed",
      assumed: 1,
      closed_at: DONE
    })
    expect(statuses()).toEqual(["done", "done"])
    expect(count("taken_swaps")).toBe(0)
    expect(all(dbs.swaps, "SELECT taken FROM index_stats")).toEqual([
      { taken: 0 },
      { taken: 0 }
    ])
    await run(DONE + 20 * MIN)
    expect(sent).toEqual([])
  })

  it("assumes nothing until the contact email is 48 hours old", async () => {
    dbs.swaps.exec("UPDATE outbox SET sent_at = NULL, attempts = 3")
    await run(ASK)
    const later = ASK + 10 * MATCH_TTL_MS
    expect((await run(later)).assumed).toBe(0)
    dbs.swaps.exec(
      `UPDATE outbox SET sent_at = ${later} WHERE student_id = 'a'`
    )
    dbs.swaps.exec(`UPDATE outbox SET sent_at = ${ASK} WHERE student_id = 'b'`)
    expect((await run(later + MATCH_TTL_MS)).assumed).toBe(0)
    expect((await run(later + 2 * MATCH_TTL_MS)).assumed).toBe(1)
  })

  it("never asks and assumes in one run, however late", async () => {
    const late = MATCHING + 10 * MATCH_TTL_MS
    expect(await run(late)).toMatchObject({ asked: 1, assumed: 0 })
    expect(rows()).toMatchObject({ status: "accepted", asked_at: late })
  })

  it("asks again, with no email, after still arranging", async () => {
    await run(ASK)
    await act("a", "waiting", ASK + MIN)
    expect(rows()).toMatchObject({
      asked_at: null,
      expires_at: ASK + MIN + MATCH_TTL_MS
    })
    expect((await run(ASK + MIN + MATCH_TTL_MS)).asked).toBe(1)
    expect(sent).toEqual([])
  })

  it("does not match a student who owes an answer", async () => {
    await run(ASK)
    addStudent(dbs.swaps, "c")
    addRequest(dbs.swaps, "ra2", "a", "10003", ["10004"])
    addRequest(dbs.swaps, "rc", "c", "10004", ["10003"])
    expect((await run(ASK + MIN)).matched).toBe(0)
    await act("a", "waiting", ASK + 2 * MIN)
    expect((await run(ASK + 3 * MIN)).matched).toBe(1)
  })
})

describe("auto accept when idle", () => {
  const IDLE = 3 * 86_400_000

  it("counts posting weeks early until three days into matching", async () => {
    addPair(dbs.swaps, { aAuto: true, bAuto: true })
    dbs.swaps.exec(`UPDATE students SET active_at = ${POSTING}`)
    expect((await run()).auto_released).toBe(1)
  })

  it("pauses for a student who has done nothing for three days", async () => {
    addPair(dbs.swaps, { aAuto: true, bAuto: true })
    const later = MATCHING + IDLE
    dbs.swaps.exec(
      `UPDATE students SET active_at = ${later - 60_000} WHERE id = 'b'`
    )
    expect(await run(later)).toMatchObject({ matched: 1, auto_released: 0 })
    expect(
      one(dbs.swaps, "SELECT status, a_accept_at, b_accept_at FROM matches")
    ).toEqual({ status: "proposed", a_accept_at: null, b_accept_at: later })
  })
})

describe("vacancy alerts", () => {
  const read = (vacancies: number, at: number) =>
    dbs.course.exec(
      `INSERT OR REPLACE INTO vacancy_latest VALUES ('${SEM}', 'SC2001', ${at}, '{"10001":[${vacancies},0]}')`
    )
  beforeEach(() => {
    addStudent(dbs.swaps, "a")
    dbs.swaps.exec(
      `INSERT INTO watches (student_id, sem, code, index_key, created_at)
       VALUES ('a', '${SEM}', 'SC2001', '10001', 0)`
    )
  })

  it("alerts once when an index opens, then is off", async () => {
    read(3, POSTING)
    expect((await run(POSTING)).vacancy_alerts).toBe(0)
    read(0, POSTING + 10 * MIN)
    await run(POSTING + 10 * MIN)
    read(2, POSTING + 20 * MIN)
    expect((await run(POSTING + 20 * MIN)).vacancy_alerts).toBe(1)
    expect(sent.at(-1)!.text).toContain("SC2001 index 10001 has 2 vacancies")
    read(0, POSTING + 300 * MIN)
    await run(POSTING + 300 * MIN)
    read(1, POSTING + 310 * MIN)
    expect((await run(POSTING + 310 * MIN)).vacancy_alerts).toBe(0)
  })

  it("drops an alert that has gone stale unsent, and stays on", async () => {
    read(0, POSTING)
    await run(POSTING, { send: null })
    read(1, POSTING + MIN)
    await run(POSTING + MIN, { send: null })
    expect(count("outbox")).toBe(1)
    await run(POSTING + 3 * 3_600_000)
    expect(count("outbox")).toBe(0)
    expect(sent).toHaveLength(0)
    expect(one(dbs.swaps, "SELECT notified_at FROM watches")).toEqual({
      notified_at: null
    })
  })
})

describe("outbox", () => {
  const queue = (student: string, sendAfter: number, key: string) =>
    dbs.swaps.exec(
      `INSERT OR IGNORE INTO watches (student_id, sem, code, index_key, created_at)
       VALUES ('${student}', '${SEM}', 'SC2001', '10001', 0);
       INSERT INTO outbox (student_id, kind, dedupe_key, payload, send_after)
       VALUES ('${student}', 'vacancy_open', '${key}',
         '{"code":"SC2001","index":"10001","vacancies":2,"queuedAt":${sendAfter}}', ${sendAfter})`
    )
  const emailed = (at: number) =>
    dbs.swaps.exec(`UPDATE students SET last_emailed_at = ${at}`)
  beforeEach(() => addStudent(dbs.swaps, "a"))

  it("folds a student's due news into one email, 15 minutes apart", async () => {
    queue("a", POSTING, "one")
    queue("a", POSTING, "two")
    emailed(POSTING - 5 * MIN)
    expect((await run(POSTING)).emails_sent).toBe(0)
    expect((await run(POSTING + 10 * MIN)).emails_sent).toBe(1)
    expect((await run(POSTING + 11 * MIN)).emails_sent).toBe(0)
  })

  it("lets an urgent item take everything pending with it", async () => {
    addPair_()
    queue("a", MATCHING + 10 * MIN, "later")
    emailed(MATCHING - MIN)
    await run()
    const toA = sent.filter((m) => m.to === "a@e.ntu.edu.sg")
    expect(toA).toHaveLength(1)
    expect(toA[0].text).toContain("We found a swap")
    expect(toA[0].text).toContain("has 2 vacancies")
    function addPair_() {
      addStudent(dbs.swaps, "b")
      addRequest(dbs.swaps, "ra", "a", "10001", ["10002"])
      addRequest(dbs.swaps, "rb", "b", "10002", ["10001"])
    }
  })

  it("retries a failed send, gives up after three and never sends twice", async () => {
    queue("a", POSTING, "one")
    const fail = async () => {
      throw Object.assign(new Error("a@e.ntu.edu.sg bounced"), {
        code: "E_DELIVERY_FAILED"
      })
    }
    const first = await run(POSTING, { send: fail })
    expect(first).toMatchObject({
      emails_failed: 1,
      errors: ["send: E_DELIVERY_FAILED"]
    })
    // Claimed: not due again for five minutes.
    expect((await run(POSTING + MIN)).emails_sent).toBe(0)
    await run(POSTING + 6 * MIN, { send: fail })
    await run(POSTING + 12 * MIN, { send: fail })
    expect((await run(POSTING + 20 * MIN)).emails_sent).toBe(0)
  })

  it("leaves items unsent with no sender", async () => {
    queue("a", POSTING, "one")
    expect((await run(POSTING, { send: null })).errors).toEqual([])
    expect(one(dbs.swaps, "SELECT attempts, sent_at FROM outbox")).toEqual({
      attempts: 0,
      sent_at: null
    })
  })

  it("holds vacancy email at 60% of the daily cap but not match emails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    dbs.swaps.exec(
      `INSERT INTO swap_state VALUES ('${emailCountKey(MATCHING)}', '600')`
    )
    queue("a", MATCHING, "one")
    expect((await run()).emails_sent).toBe(0)
    addStudent(dbs.swaps, "b")
    addRequest(dbs.swaps, "ra", "a", "10001", ["10002"])
    addRequest(dbs.swaps, "rb", "b", "10002", ["10001"])
    expect((await run(MATCHING + MIN)).emails_sent).toBe(2)
    expect(console.warn).toHaveBeenCalledTimes(1)
  })

  it("drops a match item that is no longer true", async () => {
    addStudent(dbs.swaps, "b")
    addRequest(dbs.swaps, "ra", "a", "10001", ["10002"])
    addRequest(dbs.swaps, "rb", "b", "10002", ["10001"])
    await run(MATCHING, { send: null })
    await act("a", "decline")
    await run(MATCHING + MIN)
    expect(sent.some((m) => m.text.includes("We found"))).toBe(false)
  })
})

describe("purge", () => {
  it("releases the partner and leaves no personal data", async () => {
    addPair(dbs.swaps, { aAuto: true, bAuto: true })
    await run()
    dbs.swaps.exec(
      `UPDATE students SET expires_at = ${MATCHING} WHERE id = 'a';
       INSERT INTO login_codes VALUES ('c', 'a@e.ntu.edu.sg', 'h', 0, ${MATCHING}, ${MATCHING * 2});
       INSERT INTO sessions VALUES ('t', 'a', ${MATCHING * 2});
       INSERT INTO watches (student_id, sem, code, index_key, created_at) VALUES ('a', '${SEM}', 'SC2001', '10001', 0);`
    )
    await run(MATCHING + 61 * MIN, { send: null })
    for (const table of ["login_codes", "sessions", "watches", "matches"])
      expect(count(table)).toBe(0)
    expect(all(dbs.swaps, "SELECT id FROM students")).toEqual([{ id: "b" }])
    expect(statuses()).toEqual(["open"])
    const left = all(dbs.swaps, "SELECT * FROM outbox")
    expect(left.every((row) => row.student_id === "b")).toBe(true)
  })

  it("removes accounts that never opted in after a day", async () => {
    addStudent(dbs.swaps, "a", { consent: null })
    await run(POSTING + 25 * 3_600_000)
    expect(count("students")).toBe(0)
  })

  it("can delete a student with no match", async () => {
    addPair(dbs.swaps)
    await deleteStudents(dbs.db, ["a"], POSTING)
    expect(statuses()).toEqual(["open"])
    expect(count("outbox")).toBe(0)
  })
})

describe("runSwapJob", () => {
  it("is quiet before the tables exist", async () => {
    dbs.swaps.exec("DROP TABLE swap_state")
    expect(await run()).toMatchObject({ status: "unavailable", errors: [] })
  })

  it("does not run twice at once", async () => {
    dbs.swaps.exec(`INSERT INTO swap_state VALUES ('lease', '${MATCHING * 2}')`)
    expect((await run()).status).toBe("busy")
  })

  it("carries on after a step fails", async () => {
    addPair(dbs.swaps)
    dbs.course.exec("DROP TABLE vacancy_latest")
    dbs.swaps.exec(
      `INSERT INTO watches (student_id, sem, code, index_key, created_at)
       VALUES ('a', '${SEM}', 'SC2001', '10001', 0)`
    )
    const result = await run()
    expect(result.errors).toEqual([expect.stringContaining("vacancy:")])
    expect(result).toMatchObject({ matched: 1, emails_sent: 2 })
  })
})
