import {
  instrument,
  PostHog,
  type MCPAnalyticsOptions,
  type McpAnalytics
} from "@posthog/mcp"

// PostHog MCP Analytics via @posthog/mcp.
// Privacy: never arguments, results, error messages or a `context`/intent
// argument. Search queries are free text typed by students, and every string
// sent would need the guide's redaction pass first. `enableConversationId:
// false` avoids injecting an extra tool argument that strict schemas or
// JSON-parsed results could break.

export const MCP_SERVER_NAME = "ntumods"
export const MCP_SERVER_VERSION = "1.1.0"
export const POSTHOG_HOST = "https://us.i.posthog.com"

export const MCP_ANALYTICS_OPTIONS: MCPAnalyticsOptions = {
  context: false,
  captureModel: false,
  enableConversationId: false,
  captureParameters: false,
  captureResponses: false,
  captureErrorMessages: false,
  enableExceptionAutocapture: false,
  eventOptions: () => ({ process_person_profile: false }),
  logger: (message) => console.warn("[mcp] analytics", message)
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
