import type { APIRoute } from "astro"

import { buildAiCatalog } from "@/lib/ai-catalog"
import { getLatestExamSemester, getLatestSemester } from "@/lib/server/db/repo"
import { semKey } from "@/lib/semester-terms"

export const prerender = true

export const GET: APIRoute = async () => {
  const { year, semester } = await getLatestSemester()
  const exams = await getLatestExamSemester()

  return new Response(
    JSON.stringify(
      buildAiCatalog({
        indexSemester: semKey(year, semester),
        examSemester: exams ? semKey(exams.year, exams.semester) : null,
        updatedAt: new Date().toISOString()
      }),
      null,
      2
    ),
    { headers: { "Content-Type": "application/json; charset=utf-8" } }
  )
}
