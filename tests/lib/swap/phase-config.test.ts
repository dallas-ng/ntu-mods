import { describe, expect, it } from "vitest"

import { parseName, parseStudentEmail } from "@/lib/swap/config"
import { swapPhase, swapWindow } from "@/lib/swap/phase"

const at = (date: string) => Date.parse(`${date}+08:00`)

describe("swap phases", () => {
  const window = swapWindow("2026_2")!

  it.each([
    ["2027-01-03T23:59:59", "closed"],
    ["2027-01-04T00:00:00", "posting"],
    ["2027-01-10T23:59:59", "posting"],
    ["2027-01-11T00:00:00", "matching"],
    ["2027-01-24T23:59:59", "matching"],
    ["2027-01-25T00:00:00", "ended"]
  ])("is %s -> %s", (time, phase) => {
    expect(swapPhase(window, at(time))).toBe(phase)
  })

  it("purges 30 days after add/drop", () => {
    expect(window.purgeAt).toBe(at("2027-02-24T00:00:00"))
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
