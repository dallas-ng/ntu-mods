import { spawnSync } from "node:child_process"

import { describe, expect, it } from "vitest"

import {
  parseClock,
  parseTime,
  parseTimeNumber,
  parseTimeRange
} from "@/lib/parse-time"

import TIMES from "../fixtures/times.json"

describe("class times", () => {
  it.each(TIMES.class)("reads '$time'", ({ time, start, end }) => {
    expect(parseTimeRange({ time })).toEqual({
      start: start ?? NaN,
      end: end ?? NaN
    })
  })

  it("reads the hours as numbers", () => {
    expect(parseTimeNumber({ time: "0830-0930" })).toEqual({
      startTime: 830,
      endTime: 930
    })
    expect(parseTimeNumber({ time: "" })).toEqual({
      startTime: NaN,
      endTime: NaN
    })
  })

  it("reads the hours as UTC dates", () => {
    const { startTime, endTime } = parseTime({ time: "0830-0930" })
    expect(startTime.toISOString()).toBe("1970-01-01T08:30:00.000Z")
    expect(endTime.toISOString()).toBe("1970-01-01T09:30:00.000Z")
  })
})

describe("exam times", () => {
  it.each(TIMES.exam)("reads '$time'", ({ time, minutes }) => {
    expect(parseClock(time)).toBe(minutes)
  })

  it("does not guess", () => {
    expect(parseClock("noon")).toBeNaN()
  })
})

it("is the only place that takes a time apart", () => {
  const { status, stdout } = spawnSync(
    "git",
    [
      "grep",
      "-nE",
      String.raw`time\.split\(["']-|slice\(0, ?2\)\) \* 60|\(am\|pm\)`,
      "--",
      "src/*.ts",
      "src/*.tsx",
      "src/*.astro",
      "scripts",
      ":!src/lib/parse-time.ts",
      ":!src/data"
    ],
    { encoding: "utf8" }
  )
  // 1: git searched and found nothing.
  expect({ status, stdout }).toEqual({ status: 1, stdout: "" })
})
