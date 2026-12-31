import {
  instrument,
  PostHog,
  type MCPAnalyticsOptions,
  type McpAnalytics
} from "@posthog/mcp"

import {
  MCP_TOOL_CATEGORIES,
  MCP_TOOLS,
  type McpToolName
} from "@/lib/mcp/tools"

// PostHog MCP Analytics via @posthog/mcp.
// Privacy: tool arguments, responses and error messages are never sent
// (`captureParameters`, `captureResponses`, `captureErrorMessages` stay off).
// Agent intent (`context`), reported model (`llm_model`), anonymous
// `conversation_id` grouping and `send_feedback` (`collectFeedback`) are
// enabled; `@posthog/mcp` automatically redacts emails, phone numbers, IPs and
// card numbers from intent and feedback strings.

export const MCP_SERVER_NAME = "ntumods"
export const MCP_SERVER_VERSION = "1.1.0"
export const POSTHOG_HOST = "https://us.i.posthog.com"

const MCP_TOOLS_BY_NAME = new Map(MCP_TOOLS.map((tool) => [tool.name, tool]))

const rawServerBuild =
  typeof import.meta.env?.SERVER_BUILD === "string"
    ? import.meta.env.SERVER_BUILD.trim()
    : ""
const serverBuild =
  rawServerBuild.length > 0 && rawServerBuild.length <= 256
    ? rawServerBuild
    : undefined

export const MCP_ANALYTICS_OPTIONS: MCPAnalyticsOptions = {
  collectFeedback: true,
  context: true,
  captureModel: true,
  enableConversationId: true,
  captureParameters: false,
  captureResponses: false,
  captureErrorMessages: false,
  enableExceptionAutocapture: false,
  ...(serverBuild ? { serverBuild } : {}),
  resolveOriginalTool: (toolName) => {
    const tool = MCP_TOOLS_BY_NAME.get(toolName as McpToolName)
    return tool
      ? { inputSchema: tool.inputSchema as Record<string, unknown> }
      : undefined
  },
  beforeSend: (event) => {
    if (
      event.event !== "$mcp_tool_call" ||
      !event.properties ||
      event.properties.$mcp_tool_category
    ) {
      return event
    }
    const toolName = event.properties.$mcp_tool_name
    if (
      typeof toolName !== "string" ||
      !Object.hasOwn(MCP_TOOL_CATEGORIES, toolName)
    ) {
      return event
    }
    return {
      ...event,
      properties: {
        ...event.properties,
        $mcp_tool_category: MCP_TOOL_CATEGORIES[toolName as McpToolName]
      }
    }
  },
  eventOptions: () => ({ process_person_profile: false }),
  logger: (message) => {
    if (message.startsWith("Agent feedback reported")) return
    console.warn("[mcp] analytics", message)
  }
}

export function createMcpPostHogClient(token: string): PostHog | undefined {
  try {
    const client = new PostHog(token, {
      host: POSTHOG_HOST,
      flushAt: 1,
      flushInterval: 0
    })
    client.on?.("error", (error: unknown) => {
      console.error("[mcp] analytics delivery failed", error)
    })
    return client
  } catch (error) {
    console.error("[mcp] analytics init failed", error)
    return undefined
  }
}

export function instrumentMcpServer(
  server: unknown,
  posthog: PostHog
): McpAnalytics | undefined {
  try {
    return instrument(server, posthog, MCP_ANALYTICS_OPTIONS)
  } catch (error) {
    console.error("[mcp] analytics instrument failed", error)
    return undefined
  }
}

export function flushMcpAnalytics(
  analytics: McpAnalytics | undefined,
  posthog: PostHog | undefined,
  waitUntil: (promise: Promise<unknown>) => void
) {
  if (!posthog) return
  waitUntil(
    (analytics ? analytics.flush() : Promise.resolve())
      .finally(() => posthog.shutdown())
      .catch((error: unknown) => {
        console.error("[mcp] analytics flush failed", error)
      })
  )
}
