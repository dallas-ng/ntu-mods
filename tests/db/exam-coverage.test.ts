import { describe, expect, it } from "vitest"

import {
  examsCoverCourses,
  getModuleExamData,
  semestersWithExams
} from "@/lib/server/db/json-source"

describe("examsCoverCourses", () => {
  it("is true when the timetable is for the semester's courses", () => {
    expect(examsCoverCourses("2026_1")).toBe(true)
    expect(examsCoverCourses("2026_2")).toBe(true)
  })

  it("is false with only postgraduate exams, or none", () => {
    expect(examsCoverCourses("2025_2")).toBe(false)
    expect(examsCoverCourses("2025_S")).toBe(false)
  })

  it("holds for every timetable since, so no course is wrongly without an exam", () => {
    const later = semestersWithExams().filter(({ sem }) => sem > "2025_2")
    expect(later.filter(({ sem }) => !examsCoverCourses(sem))).toEqual([])
  })
})

it("finds an exam NTU printed with a footnote mark", () => {
  expect(getModuleExamData("AC1103", "2026", "1")?.key).toBe("AC1103")
})
