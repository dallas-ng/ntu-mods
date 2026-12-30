import { describe, expect, it } from "vitest"

import { parseName, parseStudentEmail, SWAP_DATES } from "@/lib/swap/config"
import {
  acceptBy,
  swapPhase,
  swapPromoClosesAt,
  swapWindow
} from "@/lib/swap/phase"

const at = (date: string) => Date.parse(`${date}+08:00`)

describe("swap phases", () => {
  const window = swapWindow("2026_2")!

  it.each([
    ["2026-12-29T23:59:59", "closed"],
    ["2026-12-30T00:00:00", "early"],
    ["2027-01-10T23:59:59", "early"],
    ["2027-01-11T00:00:00", "add_drop"],
    ["2027-01-24T23:59:59", "add_drop"],
    ["2027-01-25T00:00:00", "ended"]
  ])("is %s -> %s", (time, phase) => {
    expect(swapPhase(window, at(time))).toBe(phase)
  })

  it("takes a semester with no dates of its own from the calendar", () => {
    const listed = SWAP_DATES["2026_2"]
    delete SWAP_DATES["2026_2"]
    try {
      expect(swapWindow("2026_2")).toEqual({
        ...window,
        // This semester opens early.
        opensAt: at("2027-01-04T00:00:00")
      })
    } finally {
      SWAP_DATES["2026_2"] = listed
    }
  })

  it.each(Object.entries(SWAP_DATES))("has dates in order for %s", (sem) => {
    const { opensAt, addDropAt, earlyUntil, closesAt } = swapWindow(sem)!
    const order = [opensAt, addDropAt, earlyUntil, closesAt]
    expect(order.every(Number.isFinite)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it("gives two days to accept before add/drop and one from then on, never past its end", () => {
    const start = at("2027-01-11T00:00:00")
    expect(acceptBy(window, start - 1)).toBe(at("2027-01-13T00:00:00") - 1)
    expect(acceptBy(window, start)).toBe(at("2027-01-12T00:00:00"))
    expect(acceptBy(window, at("2027-01-24T12:00:00"))).toBe(window.closesAt)
  })

  it("is closed with no calendar", () => {
    expect(swapWindow("1999_1")).toBeNull()
    expect(swapPhase(null, Date.now())).toBe("closed")
  })
})

describe("parseStudentEmail", () => {
  it("lowercases a student address", () => {
    expect(parseStudentEmail("  ABC123@E.NTU.EDU.SG ")).toBe(
      "abc123@e.ntu.edu.sg"
    )
  })

  it.each([
    "abc@ntu.edu.sg",
    "abc+1@e.ntu.edu.sg",
    "abc@e.ntu.edu.sg.evil.com",
    "a b@e.ntu.edu.sg",
    "abc@e.ntu.edu.sg\nbcc: x@y.z",
    "@e.ntu.edu.sg",
    42,
    null
  ])("rejects %j", (value) => {
    expect(parseStudentEmail(value)).toBeNull()
  })
})

it("stops promoting the marketplace once swaps close", () => {
  const { closesAt } = swapWindow("2026_2")!
  expect(swapPromoClosesAt("2026_2", closesAt - 1)).toBe(closesAt)
  expect(swapPromoClosesAt("2026_2", closesAt)).toBeNull()
})

describe("parseName", () => {
  it("tidies a name and treats blank as none", () => {
    expect(parseName("  Tan  Wei-Ming ")).toBe("Tan Wei-Ming")
    expect(parseName("   ")).toBeNull()
    expect(parseName(null)).toBeNull()
  })

  it.each([
    "http://x.com",
    "evil.com/a",
    "<b>x</b>",
    "Abc123",
    "x".repeat(41),
    7
  ])("rejects %j", (value) => {
    expect(parseName(value)).toBeUndefined()
  })
})
