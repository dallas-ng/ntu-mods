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

export function createMcpPostHogClient(token: string): PostHog {
  return new PostHog(token, {
    host: POSTHOG_HOST,
    flushAt: 1,
    flushInterval: 0
  })
}

export function instrumentMcpServer(
  server: unknown,
  posthog: PostHog
): McpAnalytics {
  return instrument(server, posthog, MCP_ANALYTICS_OPTIONS)
}

export function flushMcpAnalytics(
  analytics: McpAnalytics | undefined,
  posthog: PostHog | undefined,
  waitUntil: (promise: Promise<unknown>) => void
) {
  if (!analytics || !posthog) return
  waitUntil(
    analytics
      .flush()
      .finally(() => posthog.shutdown())
      .catch((error: unknown) => {
        console.error("[mcp] analytics flush failed", error)
      })
  )
}
