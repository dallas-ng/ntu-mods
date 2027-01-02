import {
  CLIENT_INFO_META_KEY,
  fromJsonSchema,
  McpServer,
  type JsonSchemaType,
  type McpRequestContext
} from "@modelcontextprotocol/server"
import { newSessionId, type PostHog } from "@posthog/mcp"

import { siteConfig } from "@/config/site"
import {
  MCP_TOOL_CATEGORIES,
  MCP_TOOLS,
  type McpToolName
} from "@/lib/mcp/tools"
import {
  MCP_SERVER_DESCRIPTION,
  MCP_SERVER_INSTRUCTIONS
} from "@/lib/mcp/topics"
import type { Args } from "@/lib/mcp/validate"
import { recordApiMetric, uaProduct } from "@/lib/server/metrics"
import { isToolError, type ToolErrorCode } from "@/lib/webmcp/core"

import {
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  instrumentMcpServer
} from "./analytics"
import type { McpHandlers } from "./handlers"

// Compiled once per isolate on the first MCP request, so non-MCP cold starts
// pay nothing for schema compilation. The schemas never change after that.
let schemas: Map<string, ReturnType<typeof fromJsonSchema>> | null = null
const getSchemas = () =>
  (schemas ??= new Map(
    MCP_TOOLS.map((t) => [
      t.name,
      fromJsonSchema(t.inputSchema as JsonSchemaType)
    ])
  ))

const text = (value: string, isError = false) => ({
  content: [{ type: "text" as const, text: value }],
  ...(isError ? { isError: true } : {})
})

/**
 * One log line per call. Never the arguments: search queries are free text
 * typed by students. `client` is the MCP client name, else the User-Agent
 * product, cut short so it cannot bloat the logs.
 */
export function logCall(
  tool: string,
  status: "ok" | "tool_error" | "error",
  ms: number,
  client: string | undefined
) {
  console.log(
    JSON.stringify({
      tool,
      status,
      ms,
      client: typeof client === "string" ? client.slice(0, 40) : ""
    })
  )
}

/**
 * A fresh server per request, as stateless serving needs. `posthog`, when
 * present, instruments the server to capture MCP analytics; `reportError` sends
 * unexpected failures to error tracking; `metrics` gets one point per finished
 * call.
 */
export function createMcpServer(
  handlers: McpHandlers,
  posthog?: PostHog,
  reportError?: (error: unknown, properties: Record<string, unknown>) => void,
  metrics?: AnalyticsEngineDataset
) {
  const server = new McpServer(
    {
      name: MCP_SERVER_NAME,
      title: siteConfig.name,
      version: MCP_SERVER_VERSION,
      description: MCP_SERVER_DESCRIPTION,
      websiteUrl: siteConfig.url
    },
    {
      instructions: MCP_SERVER_INSTRUCTIONS
    }
  )
  // One server per stateless request, and batch JSON-RPC is rejected, so at
  // most one tool call runs per server.
  const errorCodes = new Map<string, ToolErrorCode[]>()
  const takeToolErrorCode = (toolName: string): ToolErrorCode | undefined => {
    const queue = errorCodes.get(toolName)
    const code = queue?.shift()
    if (queue?.length === 0) errorCodes.delete(toolName)
    return code
  }
  const analytics = posthog
    ? instrumentMcpServer(server, posthog, takeToolErrorCode)
    : undefined
  const schemas = getSchemas()

  for (const tool of MCP_TOOLS) {
    const run = handlers[tool.name as McpToolName] as (a: Args) => unknown

    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: schemas.get(tool.name)!,
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false
        },
        _meta: {
          category: MCP_TOOL_CATEGORIES[tool.name as McpToolName]
        }
      },
      async (args, ctx) => {
        const started = performance.now()
        const meta = ctx.mcpReq.envelope as Record<string, unknown> | undefined
        const headers = ctx.http?.req?.headers
        const metaName = (
          meta?.[CLIENT_INFO_META_KEY] as { name?: unknown } | undefined
        )?.name
        const client =
          typeof metaName === "string" ? metaName : uaProduct(headers)
        const sessionId = newSessionId()

        const finish = (status: "ok" | "tool_error" | "error") => {
          const ms = Math.round(performance.now() - started)
          logCall(tool.name, status, ms, client)
          recordApiMetric(metrics, {
            surface: "mcp",
            route: tool.name,
            outcome: status,
            client,
            durationMs: ms
          })
        }

        try {
          const result = await run((args ?? {}) as Args)
          finish("ok")
          return text(JSON.stringify(result))
        } catch (error) {
          if (isToolError(error)) {
            finish("tool_error")
            const code = (error as { code?: unknown }).code
            const resolved: ToolErrorCode =
              typeof code === "string"
                ? (code as ToolErrorCode)
                : "invalid_input"
            if (analytics) {
              const queue = errorCodes.get(tool.name)
              if (queue) queue.push(resolved)
              else errorCodes.set(tool.name, [resolved])
            }
            return text(error.message, true)
          }
          if (reportError) {
            reportError(error, {
              $session_id: sessionId,
              $mcp_tool_name: tool.name,
              $exception_source: "mcp.tool_call"
            })
          } else {
            console.error(`[mcp] ${tool.name} failed`, error)
          }
          finish("error")
          return text("The tool failed unexpectedly.", true)
        }
      }
    )
  }
  return { server, analytics }
}

export type { McpRequestContext }
