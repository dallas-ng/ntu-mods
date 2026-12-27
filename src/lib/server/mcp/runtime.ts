import { env } from "cloudflare:workers"

import { readBuiltFile, readCourse } from "@/lib/server/edge/built-file"
import { createMcpEndpoint } from "@/lib/server/mcp/endpoint"
import { createMcpHandlers } from "@/lib/server/mcp/handlers"
import { readCourseVacancies } from "@/lib/server/vacancy/feed"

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
      readVacancies: (code) => readCourseVacancies(env.DB, code, Date.now())
    })
  )
  return endpoint(request, requestOrigin)
}
