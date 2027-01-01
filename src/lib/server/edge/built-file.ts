import { env } from "cloudflare:workers"

import { MODULE_CODE_INPUT } from "@/lib/module-code"
import type { CourseFile, CourseLatestFile } from "@/types/data"

/**
 * A JSON file from this deployment's static files, or null if there is none.
 * The Worker and its files deploy together, so what this reads always belongs
 * to the running code and needs no cache of its own. Reads cost nothing.
 */
export async function readBuiltFile<T>(path: string): Promise<T | null> {
  const res = await env.ASSETS.fetch(`https://assets${path}`)
  if (res.status === 404) {
    void res.body?.cancel()
    return null
  }
  if (!res.ok) {
    void res.body?.cancel()
    throw new Error(`${path} HTTP ${res.status}`)
  }
  return (await res.json()) as T
}

/**
 * Everything about one course in one read, for what is rendered on request:
 * module pages a build left out (404.astro), their Markdown and cards, the
 * module API and /mcp. Shape it with course-file.ts. Null for a code that does
 * not exist, so callers need no other check.
 */
export const readCourse = async (code: string) =>
  MODULE_CODE_INPUT.test(code)
    ? readBuiltFile<CourseFile>(`/data/api/courses/${code}.json`)
    : null

/**
 * One course's latest offering and links, from the slim file the build writes
 * for current-semester reads. Null for a code that does not exist.
 */
export const readLatestCourse = async (code: string) =>
  MODULE_CODE_INPUT.test(code)
    ? readBuiltFile<CourseLatestFile>(`/data/api/courses-latest/${code}.json`)
    : null
