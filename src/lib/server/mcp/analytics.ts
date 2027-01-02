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

import type { ToolErrorCode } from "@/lib/webmcp/core"

// PostHog MCP Analytics via @posthog/mcp.
// Privacy: tool arguments, responses and error messages are never sent
// (`captureParameters`, `captureResponses`, `captureErrorMessages` stay off).
// Agent intent (`context`), reported model (`llm_model`), anonymous
// `conversation_id` grouping and `send_feedback` (`collectFeedback`) are
// enabled; `@posthog/mcp` automatically redacts emails, phone numbers, IPs and
// card numbers from intent and feedback strings.

export const MCP_SERVER_NAME = "ntumods"
export const MCP_SERVER_VERSION = "1.1.2"
export const POSTHOG_HOST = "https://us.i.posthog.com"

const MCP_TOOLS_BY_NAME = new Map(MCP_TOOLS.map((tool) => [tool.name, tool]))

// The SDK's Standard Schema wrapper hides `properties` from @posthog/mcp, so
// `declared` is always false for registered tools; the source JSON schemas
// still list every argument name a caller can legitimately send.
const DECLARED_INPUT_KEYS = new Set(
  MCP_TOOLS.flatMap((tool) => {
    const properties = (
      tool.inputSchema as { properties?: Record<string, unknown> }
    ).properties
    return properties ? Object.keys(properties) : []
  })
)

// Exact known automated crawler and liveness probe identities. Never a broad
// "bot" match: real assistants can contain "bot" in their names.
const PROBE_CLIENT_NAMES = new Set(
  [
    "toolhub-crawler",
    "hostedmcp-liveness",
    "mcpbeat",
    "glimind-probe",
    "alalanet-prober",
    "histor",
    "contextdog",
    "glama",
    "yozorai",
    "brickbluebot",
    "talaria-catalog",
    "agent-collector",
    "ps-mcp-tools-probe",
    "ranksharkbot",
    "reliability-bureau-spike",
    "mcp-checkup-prober",
    "probe",
    "capture-probe",
    "verify-cli"
  ].map((name) => name.toLowerCase())
)

const PROBE_USER_AGENT_PREFIXES = [
  "BrickBlueBot/",
  "Toolhub-Crawler/",
  "HostedMCPBot/",
  "mcpbeat/",
  "SentinelOracle/",
  "alalanet-prober/",
  "histor/",
  "contextdogbot/",
  "Glama/",
  "YozorAI",
  "yozorai-check/",
  "AgentValCon-collector/",
  "RankSharkBot/",
  "reliability-bureau-spike/",
  "MCPCheckup-Probe/",
  "mcp-index/",
  "agent2tool-verify/",
  "kitscout-free-test/",
  "reason-catalog-sync",
  "DvalinAI-connector-verifier/"
].map((prefix) => prefix.toLowerCase())

const isProbe = (properties: Record<string, unknown>): boolean => {
  const clientName = properties.$mcp_client_name
  if (
    typeof clientName === "string" &&
    PROBE_CLIENT_NAMES.has(clientName.toLowerCase())
  ) {
    return true
  }
  const userAgent = properties.$mcp_client_user_agent
  if (typeof userAgent === "string") {
    const lower = userAgent.toLowerCase()
    return PROBE_USER_AGENT_PREFIXES.some((prefix) => lower.startsWith(prefix))
  }
  return false
}

const rawServerBuild =
  typeof import.meta.env?.SERVER_BUILD === "string"
    ? import.meta.env.SERVER_BUILD.trim()
    : ""
const serverBuild =
  rawServerBuild.length > 0 && rawServerBuild.length <= 256
    ? rawServerBuild
    : undefined

export function createMcpAnalyticsOptions(
  takeToolErrorCode?: (toolName: string) => ToolErrorCode | undefined
): MCPAnalyticsOptions {
  return {
    collectFeedback: true,
    context: true,
    captureModel: true,
    enableConversationId: true,
    captureParameters: false,
    captureResponses: false,
    captureErrorMessages: false,
    enableExceptionAutocapture: false,
    shouldRecordInputKey: (key, { declared }) =>
      declared || DECLARED_INPUT_KEYS.has(key),
    ...(serverBuild ? { serverBuild } : {}),
    resolveOriginalTool: (toolName) => {
      const tool = MCP_TOOLS_BY_NAME.get(toolName as McpToolName)
      return tool
        ? { inputSchema: tool.inputSchema as Record<string, unknown> }
        : undefined
    },
    resultProperties: ({ toolName, result }) => {
      if (!takeToolErrorCode) return undefined
      if (
        result === null ||
        typeof result !== "object" ||
        (result as { isError?: unknown }).isError !== true
      ) {
        return undefined
      }
      const code = takeToolErrorCode(toolName)
      return code ? { tool_error_code: code } : undefined
    },
    beforeSend: (event) => {
      const eventName = event.event
      if (
        typeof eventName !== "string" ||
        !eventName.startsWith("$mcp_") ||
        !event.properties
      ) {
        return event
      }
      const properties = event.properties as Record<string, unknown>
      if (isProbe(properties)) return null
      if (eventName !== "$mcp_tool_call" || properties.$mcp_tool_category) {
        return event
      }
      const toolName = properties.$mcp_tool_name
      if (
        typeof toolName !== "string" ||
        !Object.hasOwn(MCP_TOOL_CATEGORIES, toolName)
      ) {
        return event
      }
      return {
        ...event,
        properties: {
          ...properties,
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
}

export const MCP_ANALYTICS_OPTIONS: MCPAnalyticsOptions =
  createMcpAnalyticsOptions()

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
  posthog: PostHog,
  takeToolErrorCode?: (toolName: string) => ToolErrorCode | undefined
): McpAnalytics | undefined {
  try {
    return instrument(
      server,
      posthog,
      takeToolErrorCode
        ? createMcpAnalyticsOptions(takeToolErrorCode)
        : MCP_ANALYTICS_OPTIONS
    )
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
