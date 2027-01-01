import { describe, expect, it } from "vitest"

import { alreadyRan, lastDue, nextDue, PIPELINES } from "@/lib/pipelines"

const at = (time: string) => Date.parse(`${time}:00+08:00`)

describe("when a pipeline was last due", () => {
  // 8 am in Singapore each day, and 8:30 am on Mondays.
  it.each([
    ["0 0 * * *", "2030-12-04T08:00", "2030-12-04T08:00"],
    ["0 0 * * *", "2030-12-04T07:59", "2030-12-03T08:00"],
    ["30 0 * * 1", "2030-12-04T12:00", "2030-12-02T08:30"],
    ["30 0 * * 1", "2030-12-02T08:29", "2030-11-25T08:30"]
  ])("%s at %s was due at %s", (schedule, now, due) => {
    expect(lastDue(schedule, at(now))).toBe(at(due))
  })

  it.each([
    ["30 0 * * *", "2030-12-04T08:29", "2030-12-04T08:30"],
    ["30 0 * * *", "2030-12-04T08:30", "2030-12-05T08:30"],
    ["30 0 * * 1", "2030-12-04T12:00", "2030-12-09T08:30"],
    ["30 0 * * 1", "2030-12-02T08:30", "2030-12-09T08:30"]
  ])("%s at %s is next due at %s", (schedule, now, due) => {
    expect(nextDue(schedule, at(now))).toBe(at(due))
  })

  it("is not known without one fixed time", () => {
    expect(lastDue("* 1-13 * * *", at("2030-12-04T12:00"))).toBeNull()
    expect(lastDue(null, at("2030-12-04T12:00"))).toBeNull()
  })
})

it("counts a good run only since the last due time, and only for refreshes", () => {
  const find = (id: string) => {
    const pipeline = PIPELINES.find((p) => p.id === id)
    if (!pipeline) throw new Error(`no ${id}`)
    return pipeline
  }
  const now = at("2030-12-04T12:00")
  const courses = find("courses")
  expect(alreadyRan(courses, at("2030-12-04T09:30"), now)).toBe(true)
  expect(alreadyRan(courses, at("2030-12-03T09:30"), now)).toBe(false)
  expect(alreadyRan(courses, null, now)).toBe(false)
  // GitHub starts this one, and its late run must not be skipped.
  expect(alreadyRan(find("live-check"), now, now)).toBe(false)
})
