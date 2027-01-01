import { env } from "cloudflare:workers"

import {
  readBuiltFile,
  readCourse,
  readLatestCourse
} from "@/lib/server/edge/built-file"
import { createMcpEndpoint } from "@/lib/server/mcp/endpoint"
import { createMcpHandlers } from "@/lib/server/mcp/handlers"
import {
  cachedCourseVacancies,
  freshCourseVacancies,
  readCoursesVacancies
} from "@/lib/server/vacancy/feed"
import { mergeVacancyFeeds, type VacancyFeed } from "@/lib/vacancy/feed"

// Built on the first call, so other traffic pays nothing on a cold start, and
// kept, so memoised data files survive between MCP calls.
let endpoint: ReturnType<typeof createMcpEndpoint> | undefined

export function handleMcpRequest(
  request: Request,
  requestOrigin: string
): Promise<Response> {
  endpoint ??= createMcpEndpoint(
    createMcpHandlers({
      loadAsset: readBuiltFile,
      readCourse,
      readLatestCourse,
      readVacancies: async (code) => {
        const now = Date.now()
        const copy =
          (await cachedCourseVacancies(requestOrigin, code, {
            db: env.DB,
            now
          })) ?? (await freshCourseVacancies(env.DB, requestOrigin, code, now))
        return (await copy.json()) as VacancyFeed
      },
      readVacanciesBatch: async (codes) => {
        const now = Date.now()
        const copies = await Promise.all(
          codes.map(async (code) => ({
            code,
            copy: await cachedCourseVacancies(requestOrigin, code, {
              db: env.DB,
              now
            })
          }))
        )
        const feeds: VacancyFeed[] = []
        const misses: string[] = []
        for (const { code, copy } of copies) {
          if (!copy) {
            misses.push(code)
            continue
          }
          const feed = (await copy.json()) as VacancyFeed
          feeds.push({
            ...feed,
            courses: feed.courses[code] ? { [code]: feed.courses[code] } : {}
          })
        }
        if (misses.length > 0) {
          feeds.push(await readCoursesVacancies(env.DB, misses, Date.now()))
        }
        return mergeVacancyFeeds(feeds)
      }
    })
  )
  return endpoint(request, requestOrigin)
}
