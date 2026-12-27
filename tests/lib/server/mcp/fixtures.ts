import { vi } from "vitest"

import { currentSemester, currentYear } from "@/lib/semesters"
import { createMcpHandlers, type McpDeps } from "@/lib/server/mcp/handlers"
import type { VacancyFeed } from "@/lib/vacancy/feed"
import type { CourseFile } from "@/types/data"

import { testCourse, testOffering } from "../../../fixtures/course-file"
import { testModule } from "../../../fixtures/module"

export const LATEST = `${currentYear}_${currentSemester}`

export const slot = (over: Partial<Index> = {}): Index => ({
  key: "1",
  type: "LEC",
  group: "LE",
  day: 2,
  time: "0830-0920",
  venue: "LT1",
  remarks: "",
  duration: 2,
  ...over
})

export const modules = Array.from({ length: 150 }, (_, i) =>
  testModule({
    code: `AB${String(1000 + i)}`,
    title: `Algebra ${i}`,
    au: i === 0 ? "4.0" : "3.0"
  })
)

export const exam = (key: string, date: string): Exam => ({
  date,
  day: 1,
  start_time: "9.00 am",
  end_time: "11.30 am",
  key,
  name: `EXAM ${key}`,
  duration: 5
})

/** The same shape `/api/vacancies` serves. */
export const vacancyFeed: VacancyFeed = {
  semester: LATEST,
  mode: "registration",
  intervalMinutes: 10,
  courses: {
    AB1000: { at: 1_790_000_000_000, indexes: { "10001": [22, 0] } }
  }
}

const assets: Record<string, unknown> = {
  "/data/api/modules.json": { modules },
  [`/data/api/exams/${LATEST}.json`]: {
    AB1000: exam("AB1000", "23 November 2026"),
    AB1001: exam("AB1001", "24 November 2026")
  },
  [`/data/api/search/${LATEST}.json`]: {
    semester: LATEST,
    modules: {
      AB1000: ["Algebra 0", "Algebra and matrices."],
      AB1001: ["Algebra 1", "A study of film and cinema."]
    }
  }
}

/** A course file with these classes in the current semester. */
export const course = (
  code: string,
  indexes: Record<string, Index[]> = {},
  past: Record<string, Index[]> = {}
): CourseFile => {
  const record = { code, title: `Algebra ${code}` }
  return testCourse([
    testOffering({ course: record, indexes }),
    testOffering({
      year: "2025",
      semester: "1",
      course: record,
      indexes: past
    })
  ])
}

const known = new Set(modules.map((m) => m.code))

export function setup(over: Partial<McpDeps> = {}) {
  const deps = {
    loadAsset: vi.fn(async (path: string) => assets[path] ?? null),
    readCourse: vi.fn(async (code: string): Promise<CourseFile | null> => {
      if (!known.has(code)) return null
      return code === "AB1000"
        ? course(
            code,
            { "10001": [slot()], "10002": [slot({ day: 3 })] },
            { "20001": [slot()] }
          )
        : course(code)
    }),
    getVacancyFeed: vi.fn(async () => vacancyFeed),
    ...over
  }
  return { deps, handlers: createMcpHandlers(deps) }
}
