import type { APIRoute } from "astro"

import { buildOpenApi } from "@/lib/openapi"
import { getLatestExamSemester } from "@/lib/server/db/repo"
import { CURRENT_SEMESTER, semKey } from "@/lib/semester-terms"

export const prerender = true

export const GET: APIRoute = async () => {
  const { year, semester } = CURRENT_SEMESTER
  const exams = await getLatestExamSemester()

  return new Response(
    JSON.stringify(
      buildOpenApi({
        indexSemester: semKey(year, semester),
        examSemester: exams ? semKey(exams.year, exams.semester) : null
      }),
      null,
      2
    ),
    { headers: { "Content-Type": "application/json; charset=utf-8" } }
  )
}
