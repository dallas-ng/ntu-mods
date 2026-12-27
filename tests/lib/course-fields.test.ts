import { describe, expect, it } from "vitest"

import { additionalInfo, courseFields } from "@/lib/course-fields"
import type { CourseRecord } from "@/lib/server/db/types"

const course: CourseRecord = {
  code: "XX1000",
  title: "Example",
  au: "3.0",
  searchKeys: [],
  description: "About the course",
  gradeType: "Pass/Fail",
  notAvailableToProgramme: "ACC",
  mutuallyExclusiveWith: ["XX1001", "XX1002"],
  notOfferedAsBde: "true",
  extras: { "Not available as BDE/UE to Race": "None listed" }
}

describe("course fields", () => {
  it("keep every field NTU gives", () => {
    const { code, title, au, searchKeys } = course
    expect({ code, title, au, searchKeys, ...courseFields(course) }).toEqual(
      course
    )
  })

  it("leaves out what NTU does not give", () => {
    const bare: CourseRecord = {
      code: "XX1000",
      title: "Example",
      au: "3.0",
      searchKeys: []
    }
    expect(courseFields(bare)).toEqual({})
  })
})

describe("additionalInfo", () => {
  it("writes each value as text and keeps the rows NTU leaves empty", () => {
    const rows = additionalInfo(course)
    expect(rows).toContainEqual({
      label: "Mutually Exclusive With",
      value: "XX1001, XX1002"
    })
    expect(rows).toContainEqual({ label: "Not Offered As BDE", value: "Yes" })
    expect(rows).toContainEqual({
      label: "Not Offered As Unrestricted Elective",
      value: undefined
    })
    expect(rows.at(-1)).toEqual({
      label: "Not available as BDE/UE to Race",
      value: "None listed"
    })
  })
})
