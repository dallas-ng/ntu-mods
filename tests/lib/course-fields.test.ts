import { describe, expect, it } from "vitest"

import {
  additionalInfo,
  COURSE_COLUMNS,
  courseFields,
  courseFieldsFromRow,
  toCourseColumns
} from "@/lib/course-fields"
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
  it("come back from the database as NTU wrote them", () => {
    const row = Object.fromEntries(
      toCourseColumns(course).map((value, i) => [COURSE_COLUMNS[i], value])
    )

    expect(courseFieldsFromRow(row)).toEqual(courseFields(course))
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
    expect(new Set(toCourseColumns(bare))).toEqual(new Set([null]))
  })

  it("names every column after its field", () => {
    const record = Object.fromEntries(
      COURSE_COLUMNS.map((column) => [column, column === "extras" ? "{}" : "1"])
    )
    const names = Object.keys(courseFieldsFromRow(record)).map((name) =>
      name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)
    )
    expect(names).toEqual(COURSE_COLUMNS)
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
