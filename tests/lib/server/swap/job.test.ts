import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { EmailMessage } from "@/lib/server/email/send"
import { recordChange } from "@/lib/server/swap/activity"
import { emailCountKey, emailsToday } from "@/lib/server/swap/cap"
import { pickMatches, runSwapJob } from "@/lib/server/swap/job"
import { actOnMatch } from "@/lib/server/swap/matches"
import { deleteStudents } from "@/lib/server/swap/release"
import { DAY_MS } from "@/lib/swap/config"
import { swapWindow } from "@/lib/swap/phase"

import {
  addPair,
  addRequest,
  addStudent,
  all,
  makeDbs,
  ADD_DROP,
  one,
  EARLY,
  ENDED,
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
  now = ADD_DROP,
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
  now = ADD_DROP,
  reason?: string
) =>
  actOnMatch(
    dbs.db,
    student,
    match().id,
    { action, reason },
    swapWindow(SEM),
    now
  )

describe("pickMatches", () => {
  const request = (
    id: string,
    have: string,
    wants: (string | string[])[],
    createdAt = 0,
    student = id
  ) => ({
    id,
    student,
    have,
    wants: wants.map((want) => (typeof want === "string" ? [want] : want)),
    createdAt
  })

  it("takes the best choices first, using each request once", () => {
    expect(
      pickMatches([
        request("1", "A", ["C", "B"]),
        request("2", "B", ["A"], 1),
        request("3", "C", ["A"], 2)
      ])
    ).toEqual([["1", "3"]])
  })

  it("prefers the older request between equal choices", () => {
    expect(
      pickMatches([
        request("new", "A", ["B"], 9),
        request("old", "A", ["B"], 1),
        request("x", "B", ["A"], 5)
      ])
    ).toEqual([["old", "x"]])
  })

  it("ranks the indexes in one choice equally", () => {
    expect(
      pickMatches([
        request("r", "A", [["X1", "X2", "X3", "X4", "X5"], ["B"]], 0),
        request("old", "B", ["A"], 1),
        request("fifth", "X5", ["A"], 2)
      ])
    ).toEqual([["fifth", "r"]])
    expect(
      pickMatches([
        request("r", "A", [["X1", "X5"]], 0),
        request("new", "X5", ["A"], 2),
        request("old", "X1", ["A"], 1)
      ])
    ).toEqual([["old", "r"]])
  })

  it("skips a pair seen before and a student's own requests", () => {
    const pair = [request("1", "A", ["B"]), request("2", "B", ["A"])]
    expect(pickMatches(pair, { seen: new Set(["1 A|2 B"]) })).toEqual([])
    expect(pickMatches(pair, { apart: new Set(["1|2"]) })).toEqual([])
    expect(pickMatches(pair.map((r) => ({ ...r, student: "same" })))).toEqual(
      []
    )
  })
})

describe("matching", () => {
  it("matches mutual requests", async () => {
    addPair(dbs.swaps)
    const result = await run()
    expect(result).toMatchObject({ matched: 1, emails_sent: 2, errors: [] })
    expect(match()).toMatchObject({
      status: "proposed",
      expires_at: ADD_DROP + DAY_MS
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

  it("matches by choice read from the database", async () => {
    for (const id of ["a", "b", "c"]) addStudent(dbs.swaps, id)
    addRequest(
      dbs.swaps,
      "ra",
      "a",
      "10001",
      ["10002", "10003", "10004", "10005"],
      EARLY
    )
    addRequest(dbs.swaps, "rb", "b", "10004", ["10002", "10001"], EARLY + 1)
    addRequest(dbs.swaps, "rc", "c", "10005", ["10001"], EARLY - 1)
    dbs.swaps.exec(`
      UPDATE request_wants SET choice = 1
        WHERE request_id = 'ra' AND index_key IN ('10002','10003','10004');
      UPDATE request_wants SET choice = 2
        WHERE request_id = 'ra' AND index_key = '10005';
      UPDATE request_wants SET choice = 1 WHERE request_id IN ('rb','rc');
    `)
    expect((await run()).matched).toBe(1)
    expect(
      one<{ a_request: string; b_request: string }>(
        dbs.swaps,
        "SELECT a_request, b_request FROM matches"
      )
    ).toEqual({ a_request: "ra", b_request: "rb" })
  })

  it("never proposes the same pair again", async () => {
    addPair(dbs.swaps)
    await run()
    await act("a", "decline")
    expect(statuses()).toEqual(["open", "open"])
    expect((await run(ADD_DROP + MIN)).matched).toBe(0)
  })

  it("does not bring them back after cancelling and posting again", async () => {
    addPair(dbs.swaps)
    await run()
    await act("a", "decline")
    dbs.swaps.exec("UPDATE requests SET status = 'cancelled' WHERE id = 'ra'")
    addRequest(dbs.swaps, "ra2", "a", "10001", ["10002"])
    expect((await run(ADD_DROP + MIN)).matched).toBe(0)
  })

  it("claims nothing for a request that is no longer open", async () => {
    addPair(dbs.swaps)
    dbs.swaps.exec("UPDATE requests SET status = 'cancelled' WHERE id = 'rb'")
    const { claimMatches } = await import("@/lib/server/swap/job")
    const done = await claimMatches(
      dbs.db,
      SEM,
      [["m1", "ra", "rb"]],
      swapWindow(SEM)!,
      ADD_DROP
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
    expect((await run(ADD_DROP, { send: null })).matched).toBe(1000)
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
    expect((await run(ADD_DROP + MIN)).emails_sent).toBe(1)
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

  it("takes a report only once contacts went out", async () => {
    const report = () => act("a", "report", ADD_DROP, "abuse")
    await expect(report()).rejects.toThrow("no longer be reported")
    await act("b", "decline")
    await expect(report()).rejects.toThrow("no longer be reported")
    expect(count("contact_log")).toBe(0)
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
    expect((await run(ADD_DROP + MIN)).emails_sent).toBe(0)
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
    expect(await run(ADD_DROP + MIN)).toMatchObject({
      matched: 1,
      auto_released: 0
    })
    expect(sent.map((m) => m.to)).toEqual(["b@e.ntu.edu.sg"])
    await recordChange(dbs.db, "b", ["signed_in"], ADD_DROP)
    expect(
      one(dbs.swaps, "SELECT auto_hold FROM students WHERE id = 'b'")
    ).toEqual({ auto_hold: 0 })
  })

  it("blocks after three reporters and cancels their requests", async () => {
    await act("a", "accept")
    await act("b", "accept")
    await act("a", "report", ADD_DROP, "not_holding")
    for (const id of ["c", "d"]) {
      addStudent(dbs.swaps, id)
      dbs.swaps.exec(
        `INSERT INTO contact_log VALUES ('b', '${id}', '${match().id}', 'abuse', 0)`
      )
    }
    // Reporting again adds no reporter but applies the threshold.
    await act("a", "report", ADD_DROP, "not_holding")
    expect(
      one(dbs.swaps, "SELECT blocked_at FROM students WHERE id = 'b'")
    ).toEqual({ blocked_at: ADD_DROP })
    expect(statuses()).toEqual(["open", "cancelled"])
  })
})

describe("limits on collecting contacts", () => {
  /** Student a holds an index of `n` modules, each wanted by someone else. */
  const offer = (n: number, from = 1, auto = true) => {
    for (let i = from; i < from + n; i++) {
      const code = `SC200${i}`
      addStudent(dbs.swaps, `p${i}`, { auto })
      addRequest(dbs.swaps, `a${i}`, "a", "10001", ["10002"], EARLY, code)
      addRequest(dbs.swaps, `p${i}`, `p${i}`, "10002", ["10001"], EARLY, code)
    }
  }
  const contacts = () =>
    one<{ n: number }>(
      dbs.swaps,
      "SELECT COUNT(*) AS n FROM contact_log WHERE student_id = 'a'"
    ).n

  it("gives one student five in a day, then more the next", async () => {
    addStudent(dbs.swaps, "a", { auto: true })
    offer(8)
    expect((await run()).matched).toBe(5)
    expect(contacts()).toBe(5)
    // Giving up on them all does not make room for new ones.
    dbs.swaps.exec("UPDATE matches SET status = 'failed'")
    expect((await run(ADD_DROP + MIN)).matched).toBe(0)
    dbs.swaps.exec(`UPDATE students SET active_at = ${ADD_DROP + DAY_MS}`)
    expect((await run(ADD_DROP + DAY_MS + MIN)).matched).toBe(3)
  })

  it("counts matches still waiting for an answer", async () => {
    addStudent(dbs.swaps, "a")
    offer(4, 1, false)
    expect((await run()).matched).toBe(4)
    offer(4, 5, false)
    expect((await run(ADD_DROP + MIN)).matched).toBe(1)
    expect(contacts()).toBe(0)
  })

  it("stops at fifteen a semester", async () => {
    addStudent(dbs.swaps, "a", { auto: true })
    for (let i = 0; i < 14; i++)
      dbs.swaps.exec(
        `INSERT INTO contact_log VALUES ('a', 'x${i}', 'm${i}', 'contact', ${ADD_DROP - 3 * DAY_MS})`
      )
    offer(3)
    expect((await run()).matched).toBe(1)
  })

  it("leaves everyone else to match as usual", async () => {
    addStudent(dbs.swaps, "a", { auto: true })
    offer(6)
    addStudent(dbs.swaps, "z")
    // p6 is the one left over, and z wants the same swap.
    addRequest(dbs.swaps, "z6", "z", "10001", ["10002"], ADD_DROP, "SC2006")
    expect((await run()).matched).toBe(6)
  })

  it("never pairs two students again once one reported the other", async () => {
    addPair(dbs.swaps, { aAuto: true, bAuto: true })
    await run()
    await act("a", "report", ADD_DROP, "abuse")
    addRequest(dbs.swaps, "ra2", "a", "10001", ["10002"], EARLY, "SC2002")
    addRequest(dbs.swaps, "rb2", "b", "10002", ["10001"], EARLY, "SC2002")
    expect((await run(ADD_DROP + MIN)).matched).toBe(0)
  })

  it("outlasts a deleted account, with no address or name, for 30 days", async () => {
    addPair(dbs.swaps, { aAuto: true, bAuto: true })
    await run()
    await act("a", "report", ADD_DROP, "abuse")
    await deleteStudents(dbs.db, ["b"], ADD_DROP)
    const rows = all(dbs.swaps, "SELECT * FROM contact_log")
    expect(rows).toHaveLength(3)
    expect(JSON.stringify(rows)).not.toMatch(/@|Name/)
    await run(ADD_DROP + 31 * DAY_MS)
    expect(count("contact_log")).toBe(0)
  })
})

describe("activity log", () => {
  const log = () =>
    all<{ student_id: string; action: string; detail: string | null }>(
      dbs.swaps,
      "SELECT student_id, action, detail FROM activity_log ORDER BY id"
    )
  const statuses = () =>
    log().map((row) => [
      row.student_id,
      row.detail ? JSON.parse(row.detail).status : row.action
    ])

  it("follows a match for both sides, whoever changes it", async () => {
    addPair(dbs.swaps)
    expect((await run()).matched).toBe(1)
    expect((await run(ADD_DROP + 2 * DAY_MS)).expired).toBe(1)
    expect(statuses()).toEqual([
      ["a", "proposed"],
      ["b", "proposed"],
      ["a", "expired"],
      ["b", "expired"]
    ])
    expect(JSON.parse(log()[0].detail!)).toMatchObject({
      request: "ra",
      code: "SC2001",
      index: "10001"
    })
  })

  it("is kept when accounts are purged, and cannot be deleted", async () => {
    addPair(dbs.swaps, { aAuto: true, bAuto: true })
    dbs.swaps.exec("UPDATE students SET telegram = 'handle_' || id")
    await run()
    const before = log().length
    await deleteStudents(dbs.db, ["a", "b"], ADD_DROP)
    expect(count("students")).toBe(0)
    expect(log().length).toBeGreaterThan(before)
    expect(log().filter((r) => r.action === "account_expired")).toHaveLength(2)
    expect(JSON.stringify(log())).not.toMatch(/@|Name|handle_/)
    expect(() => dbs.swaps.exec("DELETE FROM activity_log")).toThrow(
      "never deleted"
    )
  })
})

describe("expiry", () => {
  it("pauses the side that did not answer and reopens the other", async () => {
    addPair(dbs.swaps)
    await run()
    await act("a", "accept")
    const later = ADD_DROP + DAY_MS
    expect((await run(later)).expired).toBe(1)
    expect(match().status).toBe("expired")
    expect(statuses()).toEqual(["open", "stale"])
    expect((await run(later + MIN)).emails_sent).toBe(0)
  })
})

describe("matches made before add/drop", () => {
  const EARLY_UNTIL = Date.parse("2027-01-13T23:59:00+08:00")

  it("does not match before the marketplace opens", async () => {
    addPair(dbs.swaps)
    expect((await run(swapWindow(SEM)!.opensAt - 1)).matched).toBe(0)
  })

  it("gives two days to accept", async () => {
    addPair(dbs.swaps)
    expect((await run(EARLY)).matched).toBe(1)
    const due = EARLY + 2 * DAY_MS
    expect(match().expires_at).toBe(due)
    expect(sent[0].text).toContain("answer by 7 Jan, 10:00 am")
    expect(sent[0].text).toContain(
      "swap when the add/drop period starts on 11 Jan"
    )
    expect((await run(due - MIN)).expired).toBe(0)
    expect((await run(due)).expired).toBe(1)
  })

  it("asks at the end of 12 Jan, and says so in the contact email", async () => {
    addPair(dbs.swaps, { aAuto: true, bAuto: true })
    expect((await run(EARLY)).auto_released).toBe(1)
    expect(sent[0].text).toContain("From 12 Jan, 11:59 pm, you need to answer")
    expect(sent[0].text).toContain("answers by 13 Jan, 11:59 pm")
    // Still arranging, pressed early, keeps the same time.
    await act("a", "waiting", EARLY + MIN)
    expect((await run(EARLY_UNTIL - DAY_MS - MIN)).asked).toBe(0)
    expect((await run(EARLY_UNTIL - DAY_MS)).asked).toBe(1)
    expect((await run(EARLY_UNTIL)).assumed).toBe(1)
  })

  it("gives one accepted once add/drop has started the usual times", async () => {
    addPair(dbs.swaps, { aAuto: true })
    await run(ADD_DROP - DAY_MS)
    await act("b", "accept", ADD_DROP)
    expect(match()).toMatchObject({
      status: "accepted",
      expires_at: ADD_DROP + DAY_MS
    })
  })
})

describe("asking whether they swapped", () => {
  const ASK = ADD_DROP + DAY_MS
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
      expires_at: ASK + DAY_MS
    })
    expect(statuses()).toEqual(["matched", "matched"])
    const DONE = ASK + DAY_MS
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
    const later = ASK + 10 * DAY_MS
    expect((await run(later)).assumed).toBe(0)
    dbs.swaps.exec(
      `UPDATE outbox SET sent_at = ${later} WHERE student_id = 'a'`
    )
    dbs.swaps.exec(`UPDATE outbox SET sent_at = ${ASK} WHERE student_id = 'b'`)
    expect((await run(later + DAY_MS)).assumed).toBe(0)
    expect((await run(later + 2 * DAY_MS)).assumed).toBe(1)
  })

  it("never asks and assumes in one run, however late", async () => {
    const late = ADD_DROP + 10 * DAY_MS
    expect(await run(late)).toMatchObject({ asked: 1, assumed: 0 })
    expect(rows()).toMatchObject({ status: "accepted", asked_at: late })
  })

  it("asks again, with no email, after still arranging", async () => {
    await run(ASK)
    await act("a", "waiting", ASK + MIN)
    expect(rows()).toMatchObject({
      asked_at: null,
      expires_at: ASK + MIN + DAY_MS
    })
    expect((await run(ASK + MIN + DAY_MS)).asked).toBe(1)
    expect(sent).toEqual([])
  })

  it("does not match a student who owes an answer", async () => {
    await run(ASK)
    addStudent(dbs.swaps, "c")
    addRequest(dbs.swaps, "ra2", "a", "10003", ["10004"], EARLY, "SC2002")
    addRequest(dbs.swaps, "rc", "c", "10004", ["10003"], EARLY, "SC2002")
    expect((await run(ASK + MIN)).matched).toBe(0)
    await act("a", "waiting", ASK + 2 * MIN)
    expect((await run(ASK + 3 * MIN)).matched).toBe(1)
  })
})

describe("auto accept when idle", () => {
  const IDLE = 86_400_000

  it("counts a visit a week early until a day into add/drop", async () => {
    addPair(dbs.swaps, { aAuto: true, bAuto: true })
    dbs.swaps.exec(`UPDATE students SET active_at = ${EARLY}`)
    expect((await run()).auto_released).toBe(1)
  })

  it("pauses for a student who has done nothing for a day", async () => {
    addPair(dbs.swaps, { aAuto: true, bAuto: true })
    const later = ADD_DROP + IDLE
    dbs.swaps.exec(
      `UPDATE students SET active_at = ${later - 60_000} WHERE id = 'b'`
    )
    expect(await run(later)).toMatchObject({ matched: 1, auto_released: 0 })
    expect(
      one(dbs.swaps, "SELECT status, a_accept_at, b_accept_at FROM matches")
    ).toEqual({ status: "proposed", a_accept_at: null, b_accept_at: later })
  })
})

describe("vacancy emails", () => {
  const HOUR = 60 * MIN
  const read = async (vacancies: number, at: number, deps = {}) => {
    dbs.course.exec(
      `INSERT OR REPLACE INTO vacancy_latest VALUES ('${SEM}', 'SC2001', ${at}, '{"10002":[${vacancies},0]}')`
    )
    return run(at, deps)
  }
  const readIndexes = async (
    indexes: Record<string, number>,
    at: number,
    deps = {}
  ) => {
    const data = Object.fromEntries(
      Object.entries(indexes).map(([index, vacancies]) => [
        index,
        [vacancies, 0]
      ])
    )
    dbs.course.exec(
      `INSERT OR REPLACE INTO vacancy_latest VALUES ('${SEM}', 'SC2001', ${at}, '${JSON.stringify(data)}')`
    )
    return run(at, deps)
  }
  /** One request wanting 10002 and 10003, with the choices given. */
  const addTwo = (choices: [number, number]) =>
    dbs.swaps.exec(`
      UPDATE request_wants SET choice = ${choices[0]};
      INSERT INTO request_wants (request_id, rank, code, index_key, choice)
        VALUES ('ra', 2, 'SC2001', '10003', ${choices[1]});
    `)
  beforeEach(() => {
    addStudent(dbs.swaps, "a")
    addRequest(dbs.swaps, "ra", "a", "10001", ["10002"])
  })

  it("goes out when a wanted index opens, at most once a day", async () => {
    expect((await read(3, EARLY)).vacancy_alerts).toBe(0)
    await read(0, EARLY + HOUR)
    expect((await read(2, EARLY + 2 * HOUR)).emails_sent).toBe(1)
    expect(sent[0].text).toContain("SC2001 index 10002 has 2 vacancies")
    await read(0, EARLY + 3 * HOUR)
    expect((await read(1, EARLY + 4 * HOUR)).vacancy_alerts).toBe(0)
    await read(0, EARLY + 27 * HOUR)
    expect((await read(1, EARLY + 28 * HOUR)).vacancy_alerts).toBe(1)
  })

  it("only covers an open request", async () => {
    await read(0, EARLY)
    dbs.swaps.exec("UPDATE requests SET status = 'cancelled'")
    expect((await read(2, EARLY + HOUR)).vacancy_alerts).toBe(0)
    dbs.swaps.exec("UPDATE requests SET status = 'stale'")
    expect((await read(0, EARLY + 2 * HOUR)).vacancy_alerts).toBe(0)
    expect((await read(2, EARLY + 3 * HOUR)).vacancy_alerts).toBe(0)
  })

  it("is dropped if the request is cancelled before it is sent", async () => {
    await read(0, EARLY)
    await read(2, EARLY + MIN, { send: null })
    dbs.swaps.exec("UPDATE requests SET status = 'cancelled'")
    expect((await run(EARLY + 2 * MIN)).emails_sent).toBe(0)
    expect(count("outbox")).toBe(0)
  })

  it("goes stale unsent after two hours, without using up the day", async () => {
    await read(0, EARLY)
    await read(1, EARLY + MIN, { send: null })
    expect(count("outbox")).toBe(1)
    await run(EARLY + 3 * HOUR)
    expect(count("outbox")).toBe(0)
    expect(sent).toHaveLength(0)
    expect(one(dbs.swaps, "SELECT notified_at FROM request_wants")).toEqual({
      notified_at: null
    })
  })

  it("waits 15 minutes after another email and stops at 60% of the cap", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    dbs.swaps.exec(`UPDATE students SET last_emailed_at = ${EARLY}`)
    await read(0, EARLY)
    expect((await read(1, EARLY + MIN)).emails_sent).toBe(0)
    dbs.swaps.exec(
      `INSERT INTO swap_state VALUES ('${emailCountKey(EARLY)}', '600')`
    )
    expect((await run(EARLY + 20 * MIN)).emails_sent).toBe(0)
    dbs.swaps.exec(
      `UPDATE swap_state SET value = '599' WHERE key = '${emailCountKey(EARLY)}'`
    )
    expect((await run(EARLY + 21 * MIN)).emails_sent).toBe(1)
  })

  it("puts every vacancy opening in one email", async () => {
    addTwo([1, 1])
    await readIndexes({ "10002": 0, "10003": 0 }, EARLY)
    expect(
      await readIndexes({ "10002": 2, "10003": 1 }, EARLY + HOUR)
    ).toMatchObject({ vacancy_alerts: 2, emails_sent: 1 })
    expect(sent).toHaveLength(1)
    expect(sent[0].subject).toBe("2 SC2001 indexes you want have vacancies")
    expect(sent[0].text).toContain(
      "These indexes you want have vacancies, so you can take one when the add/drop period starts on 11 Jan, no swap needed."
    )
    expect(sent[0].text).toContain(
      "SC2001: 10002 (2 vacancies), 10003 (1 vacancy)"
    )
    expect(sent[0].text.match(/at most once a day/g)).toHaveLength(1)
  })

  it("sends at most one email an hour for a choice of indexes", async () => {
    addTwo([1, 1])
    await readIndexes({ "10002": 0, "10003": 0 }, EARLY)
    const t1 = EARLY + HOUR
    expect(await readIndexes({ "10002": 2, "10003": 0 }, t1)).toMatchObject({
      vacancy_alerts: 1,
      emails_sent: 1
    })
    const t2 = t1 + 10 * MIN
    expect(await readIndexes({ "10002": 2, "10003": 1 }, t2)).toMatchObject({
      vacancy_alerts: 1,
      emails_sent: 0
    })
    expect(
      one<{ send_after: number }>(
        dbs.swaps,
        "SELECT send_after FROM outbox WHERE sent_at IS NULL"
      )
    ).toEqual({ send_after: t1 + HOUR })
    expect((await run(t1 + HOUR - MIN)).emails_sent).toBe(0)
    expect((await run(t1 + HOUR)).emails_sent).toBe(1)
    expect(sent.at(-1)!.text).toContain("SC2001 index 10003 has 1 vacancy")
  })

  it("sends what opens within the hour together", async () => {
    addTwo([1, 1])
    dbs.swaps.exec(`
      INSERT INTO request_wants (request_id, rank, code, index_key, choice)
        VALUES ('ra', 3, 'SC2001', '10004', 1)`)
    await readIndexes({ "10002": 0, "10003": 0, "10004": 0 }, EARLY)
    const t1 = EARLY + HOUR
    await readIndexes({ "10002": 2, "10003": 0, "10004": 0 }, t1)
    await readIndexes({ "10002": 2, "10003": 1, "10004": 0 }, t1 + 10 * MIN)
    await readIndexes({ "10002": 2, "10003": 1, "10004": 3 }, t1 + 20 * MIN)
    expect((await run(t1 + HOUR)).emails_sent).toBe(1)
    expect(sent.at(-1)!.text).toContain(
      "SC2001: 10003 (1 vacancy), 10004 (3 vacancies)"
    )
    expect(count("outbox")).toBe(3)
    expect((await run(t1 + 3 * HOUR)).emails_sent).toBe(0)
  })

  it("does not hold a single-index choice for an hour", async () => {
    addTwo([1, 2])
    await readIndexes({ "10002": 0, "10003": 0 }, EARLY)
    const t1 = EARLY + HOUR
    expect(await readIndexes({ "10002": 2, "10003": 0 }, t1)).toMatchObject({
      vacancy_alerts: 1,
      emails_sent: 1
    })
    const t2 = t1 + 16 * MIN
    expect(await readIndexes({ "10002": 2, "10003": 1 }, t2)).toMatchObject({
      vacancy_alerts: 1,
      emails_sent: 1
    })
    expect(sent.at(-1)!.text).toContain("SC2001 index 10003 has 1 vacancy")
  })

  it("drops a delayed vacancy email if the index fills again", async () => {
    addTwo([1, 1])
    await readIndexes({ "10002": 0, "10003": 0 }, EARLY)
    const t1 = EARLY + HOUR
    await readIndexes({ "10002": 2, "10003": 0 }, t1)
    const t2 = t1 + 10 * MIN
    expect(await readIndexes({ "10002": 2, "10003": 1 }, t2)).toMatchObject({
      vacancy_alerts: 1,
      emails_sent: 0
    })
    await readIndexes({ "10002": 2, "10003": 0 }, t2 + 10 * MIN)
    expect(
      one(
        dbs.swaps,
        "SELECT last_vacancies FROM request_wants WHERE index_key = '10003'"
      )
    ).toEqual({ last_vacancies: 0 })
    expect((await run(t1 + HOUR)).emails_sent).toBe(0)
    expect(
      one<{ n: number }>(
        dbs.swaps,
        "SELECT COUNT(*) AS n FROM outbox WHERE sent_at IS NULL"
      ).n
    ).toBe(0)
    // Nothing was sent for it, so it is told of the next opening.
    const t3 = t1 + 2 * HOUR
    expect(await readIndexes({ "10002": 2, "10003": 1 }, t3)).toMatchObject({
      vacancy_alerts: 1,
      emails_sent: 1
    })
  })
})

describe("outbox", () => {
  beforeEach(() => {
    for (const id of ["a", "b"]) addStudent(dbs.swaps, id)
    addRequest(dbs.swaps, "ra", "a", "10001", ["10002"])
    addRequest(dbs.swaps, "rb", "b", "10002", ["10001"])
  })

  it("puts everything due for a student in one email", async () => {
    addRequest(dbs.swaps, "ra2", "a", "10003", ["10004"], EARLY, "SC2002")
    addRequest(dbs.swaps, "rb2", "b", "10004", ["10003"], EARLY, "SC2002")
    expect((await run()).emails_sent).toBe(2)
    const toA = sent.filter((m) => m.to === "a@e.ntu.edu.sg")
    expect(toA).toHaveLength(1)
    expect(toA[0].text.match(/We found a student/g)).toHaveLength(2)
    expect((await run(ADD_DROP + MIN)).emails_sent).toBe(0)
  })

  it("retries a failed send, gives up after three and never sends twice", async () => {
    const fail = async () => {
      throw Object.assign(new Error("a@e.ntu.edu.sg bounced"), {
        code: "E_DELIVERY_FAILED"
      })
    }
    const first = await run(ADD_DROP, { send: fail })
    expect(first).toMatchObject({
      emails_failed: 2,
      errors: ["send: E_DELIVERY_FAILED", "send: E_DELIVERY_FAILED"]
    })
    // Claimed: not due again for five minutes.
    expect((await run(ADD_DROP + MIN)).emails_sent).toBe(0)
    await run(ADD_DROP + 6 * MIN, { send: fail })
    await run(ADD_DROP + 12 * MIN, { send: fail })
    expect((await run(ADD_DROP + 20 * MIN)).emails_sent).toBe(0)
  })

  it("does not count what was not sent, or retry it early", async () => {
    const fail = vi.fn(async () => {
      throw new Error("down")
    })
    await run(ADD_DROP, { send: fail })
    expect(await emailsToday(dbs.db, ADD_DROP)).toBe(0)
    // Something new and urgent for them does not bring the failed one along.
    addRequest(dbs.swaps, "ra2", "a", "10003", ["10004"], EARLY, "SC2002")
    addRequest(dbs.swaps, "rb2", "b", "10004", ["10003"], EARLY, "SC2002")
    expect((await run(ADD_DROP + MIN)).emails_sent).toBe(2)
    expect(sent[0].text.match(/We found a student/g)).toHaveLength(1)
    expect(await emailsToday(dbs.db, ADD_DROP)).toBe(2)
  })

  it("sends nothing to a blocked student", async () => {
    await run(ADD_DROP, { send: null })
    dbs.swaps.exec("UPDATE students SET blocked_at = 1 WHERE id = 'a'")
    expect((await run(ADD_DROP + MIN)).emails_sent).toBe(1)
    expect(sent[0].to).toBe("b@e.ntu.edu.sg")
  })

  it("leaves items unsent with no sender", async () => {
    expect((await run(ADD_DROP, { send: null })).errors).toEqual([])
    expect(all(dbs.swaps, "SELECT attempts, sent_at FROM outbox")).toEqual([
      { attempts: 0, sent_at: null },
      { attempts: 0, sent_at: null }
    ])
  })

  it("holds email at the daily cap and says so once", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    dbs.swaps.exec(
      `INSERT INTO swap_state VALUES ('${emailCountKey(ADD_DROP)}', '1000')`
    )
    expect((await run()).emails_sent).toBe(0)
    expect((await run(ADD_DROP + MIN)).emails_sent).toBe(0)
    expect(console.warn).toHaveBeenCalledTimes(1)
  })

  it("drops a match item that is no longer true", async () => {
    await run(ADD_DROP, { send: null })
    await act("a", "decline")
    await run(ADD_DROP + MIN)
    expect(sent.some((m) => m.text.includes("We found"))).toBe(false)
  })
})

describe("purge", () => {
  it("releases the partner and leaves no personal data", async () => {
    addPair(dbs.swaps, { aAuto: true, bAuto: true })
    await run()
    dbs.swaps.exec(
      `UPDATE students SET expires_at = ${ADD_DROP} WHERE id = 'a';
       INSERT INTO login_codes VALUES ('c', 'a@e.ntu.edu.sg', 'h', 0, ${ADD_DROP}, ${ADD_DROP * 2}, 'n');
       INSERT INTO sessions VALUES ('t', 'a', ${ADD_DROP * 2});`
    )
    await run(ADD_DROP + 61 * MIN, { send: null })
    for (const table of ["login_codes", "sessions", "matches"])
      expect(count(table)).toBe(0)
    expect(all(dbs.swaps, "SELECT id FROM students")).toEqual([{ id: "b" }])
    expect(statuses()).toEqual(["open"])
    const left = all(dbs.swaps, "SELECT * FROM outbox")
    expect(left.every((row) => row.student_id === "b")).toBe(true)
  })

  it("removes accounts that never opted in after a day", async () => {
    addStudent(dbs.swaps, "a", { consent: null })
    await run(EARLY + 25 * 3_600_000)
    expect(count("students")).toBe(0)
  })

  it("can delete a student with no match", async () => {
    addPair(dbs.swaps)
    await deleteStudents(dbs.db, ["a"], EARLY)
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
    dbs.swaps.exec(`INSERT INTO swap_state VALUES ('lease', '${ADD_DROP * 2}')`)
    expect((await run()).status).toBe("busy")
  })

  it("carries on after a step fails", async () => {
    addPair(dbs.swaps)
    dbs.swaps.exec("DROP TABLE login_codes")
    const result = await run()
    expect(result.errors).toEqual([expect.stringContaining("purge:")])
    expect(result).toMatchObject({ matched: 1, emails_sent: 2 })
  })

  it("uses a single read and no writes on an idle run", async () => {
    addStudent(dbs.swaps, "a")
    addRequest(dbs.swaps, "ra", "a", "10001", ["10002"])
    await run(ADD_DROP)

    let swapsQueries = 0
    let dataQueries = 0
    const countQueries = (db: D1Database, inc: () => void): D1Database => ({
      prepare: (sql) => {
        inc()
        return db.prepare(sql)
      },
      batch: (statements) => db.batch(statements)
    })

    const result = await runSwapJob(
      {
        db: countQueries(dbs.db, () => swapsQueries++),
        data: countQueries(dbs.data, () => dataQueries++),
        send,
        secret: "s",
        checkVacancies: false
      },
      ADD_DROP + MIN
    )
    expect(result).toMatchObject({ status: "done", matched: 0, errors: [] })
    expect(swapsQueries).toBe(1)
    expect(dataQueries).toBe(0)
  })

  it("re-runs matching when a daily contact cap rolls off", async () => {
    addPair(dbs.swaps)
    for (let i = 0; i < 5; i++) {
      dbs.swaps
        .prepare("INSERT INTO contact_log VALUES ('a', ?, ?, 'contact', ?)")
        .run(`other${i}`, `m${i}`, ADD_DROP - 2 * 3_600_000 + i * MIN)
    }
    expect((await run(ADD_DROP)).matched).toBe(0)
    // Still capped 1 minute later: stays skipped.
    expect((await run(ADD_DROP + MIN)).matched).toBe(0)
    // Once the oldest 24h contact rolls off, matching wakes up without a write.
    expect((await run(ADD_DROP + 22 * 3_600_000 + MIN)).matched).toBe(1)
  })

  it("wakes up when capped by daily contacts plus waiting proposed matches", async () => {
    addPair(dbs.swaps)
    // Student a has 3 daily contacts and 2 proposed matches waiting (= 5 total).
    for (let i = 0; i < 3; i++) {
      dbs.swaps
        .prepare("INSERT INTO contact_log VALUES ('a', ?, ?, 'contact', ?)")
        .run(`other${i}`, `m${i}`, ADD_DROP - 2 * 3_600_000 + i * MIN)
    }
    for (let i = 0; i < 2; i++) {
      addStudent(dbs.swaps, `w${i}`)
      addRequest(
        dbs.swaps,
        `ra_w${i}`,
        "a",
        "10001",
        ["10002"],
        EARLY,
        `SC200${i + 2}`
      )
      addRequest(
        dbs.swaps,
        `rw${i}`,
        `w${i}`,
        "10002",
        ["10001"],
        EARLY,
        `SC200${i + 2}`
      )
      dbs.swaps.exec(
        `UPDATE requests SET status = 'matched' WHERE id IN ('ra_w${i}', 'rw${i}');
         INSERT INTO matches (id, sem, a_request, b_request, status, created_at, expires_at)
         VALUES ('mw${i}', '${SEM}', 'ra_w${i}', 'rw${i}', 'proposed', ${ADD_DROP}, ${ADD_DROP + 10 * DAY_MS})`
      )
    }
    expect((await run(ADD_DROP)).matched).toBe(0)
    // Once the oldest daily contact rolls off, day drops to 2 (2 + 2 waiting < 5).
    expect((await run(ADD_DROP + 22 * 3_600_000 + MIN)).matched).toBe(1)
  })

  it("keeps matching if migration 0003 has not seeded match_version yet", async () => {
    dbs.swaps.exec("DELETE FROM swap_state WHERE key = 'match_version'")
    await run(ADD_DROP)
    addPair(dbs.swaps)
    dbs.swaps.exec("DELETE FROM swap_state WHERE key = 'match_version'")
    expect((await run(ADD_DROP + MIN)).matched).toBe(1)
  })

  it("stays idle when outbox only has permanently failed or future rows", async () => {
    addStudent(dbs.swaps, "a")
    dbs.swaps
      .prepare(
        `INSERT INTO outbox (student_id, kind, dedupe_key, payload, send_after, attempts)
         VALUES ('a', 'match_accepted', 'k1', '{}', ?1, 3),
                ('a', 'vacancy_open', 'k2', ?2, ?3, 0)`
      )
      .run(
        ADD_DROP,
        JSON.stringify({ queuedAt: ADD_DROP }),
        ADD_DROP + 3_600_000
      )
    await run(ADD_DROP)

    let swapsQueries = 0
    const countingDb: D1Database = {
      prepare: (sql) => {
        swapsQueries++
        return dbs.db.prepare(sql)
      },
      batch: (statements) => dbs.db.batch(statements)
    }
    await runSwapJob(
      {
        db: countingDb,
        data: dbs.data,
        send,
        secret: "s",
        checkVacancies: false
      },
      ADD_DROP + MIN
    )
    expect(swapsQueries).toBe(1)
  })

  it("only runs preflight hourly while swaps are closed", async () => {
    // Before swaps open for the semester: minute 1 is skipped, minute 0 runs.
    const closed = Date.parse("2026-12-29T10:01:00+08:00")
    dbs.swaps.exec(`INSERT INTO swap_state VALUES ('purged_at', '${closed}')`)
    let swapsQueries = 0
    const countingDb: D1Database = {
      prepare: (sql) => {
        swapsQueries++
        return dbs.db.prepare(sql)
      },
      batch: (statements) => dbs.db.batch(statements)
    }
    const deps = { db: countingDb, data: dbs.data, send, secret: "s" }
    await runSwapJob(deps, closed)
    expect(swapsQueries).toBe(0)
    await runSwapJob(deps, closed - MIN)
    expect(swapsQueries).toBe(1)
  })

  it("runs every minute once swaps have ended", async () => {
    dbs.swaps.exec(
      `INSERT INTO swap_state VALUES ('purged_at', '${ENDED + MIN}')`
    )
    let swapsQueries = 0
    const countingDb: D1Database = {
      prepare: (sql) => {
        swapsQueries++
        return dbs.db.prepare(sql)
      },
      batch: (statements) => dbs.db.batch(statements)
    }
    await runSwapJob(
      { db: countingDb, data: dbs.data, send, secret: "s" },
      ENDED + MIN
    )
    expect(swapsQueries).toBe(1)
  })

  it("advances vacancy_cursor when only unrequested modules updated", async () => {
    addStudent(dbs.swaps, "a")
    addRequest(dbs.swaps, "ra", "a", "10001", ["10002"], EARLY, "SC2001")
    dbs.course.exec(
      `INSERT INTO vacancy_latest VALUES ('${SEM}', 'SC2009', ${ADD_DROP}, '{"10002":[1,0]}')`
    )
    await run(ADD_DROP)

    let swapsQueries = 0
    const countingDb: D1Database = {
      prepare: (sql) => {
        swapsQueries++
        return dbs.db.prepare(sql)
      },
      batch: (statements) => dbs.db.batch(statements)
    }
    await runSwapJob(
      { db: countingDb, data: dbs.data, send, secret: "s" },
      ADD_DROP + MIN
    )
    expect(swapsQueries).toBe(1)
  })
})
