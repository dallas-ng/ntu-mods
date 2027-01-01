import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  instrument: vi.fn(),
  PostHog: vi.fn()
}))

vi.mock("@posthog/mcp", () => ({
  instrument: mocks.instrument,
  newSessionId: () => "ses_test",
  PostHog: mocks.PostHog
}))

// Another test file may have loaded the real client already
vi.resetModules()
const {
  createMcpPostHogClient,
  flushMcpAnalytics,
  instrumentMcpServer,
  MCP_ANALYTICS_OPTIONS,
  POSTHOG_HOST
} = await import("@/lib/server/mcp/analytics")

beforeEach(() => {
  mocks.instrument.mockReset()
  mocks.PostHog.mockReset()
})

describe("createMcpPostHogClient", () => {
  it("creates a us.i.posthog.com client that flushes every event", () => {
    const client = createMcpPostHogClient("phc_test")
    expect(POSTHOG_HOST).toBe("https://us.i.posthog.com")
    expect(mocks.PostHog).toHaveBeenCalledWith("phc_test", {
      host: "https://us.i.posthog.com",
      flushAt: 1,
      flushInterval: 0
    })
    expect(client).toBe(mocks.PostHog.mock.instances[0])
  })

  it("returns undefined without throwing if client construction fails", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.PostHog.mockImplementationOnce(() => {
      throw new Error("init failed")
    })
    expect(createMcpPostHogClient("phc_test")).toBeUndefined()
    expect(error).toHaveBeenCalledWith(
      "[mcp] analytics init failed",
      expect.any(Error)
    )
    error.mockRestore()
  })
})

describe("instrumentMcpServer", () => {
  it("instruments with the privacy-preserving options", () => {
    const analytics = { capture: vi.fn(), flush: vi.fn() }
    mocks.instrument.mockReturnValueOnce(analytics)
    const server = { server: true }
    const posthog = { capture: vi.fn() }

    expect(instrumentMcpServer(server, posthog as never)).toBe(analytics)
    expect(mocks.instrument).toHaveBeenCalledWith(
      server,
      posthog,
      MCP_ANALYTICS_OPTIONS
    )
    expect(MCP_ANALYTICS_OPTIONS).toMatchObject({
      collectFeedback: true,
      context: true,
      captureModel: true,
      enableConversationId: true,
      captureParameters: false,
      captureResponses: false,
      captureErrorMessages: false,
      enableExceptionAutocapture: false
    })
    const frozenEvent = Object.freeze({
      event: "$mcp_tool_call",
      distinct_id: "ses_1",
      properties: Object.freeze({ $mcp_tool_name: "get_module" })
    })
    expect(MCP_ANALYTICS_OPTIONS.beforeSend?.(frozenEvent as never)).toEqual({
      event: "$mcp_tool_call",
      distinct_id: "ses_1",
      properties: {
        $mcp_tool_name: "get_module",
        $mcp_tool_category: "catalog"
      }
    })
    const protoEvent = {
      event: "$mcp_tool_call",
      distinct_id: "ses_1",
      properties: { $mcp_tool_name: "toString" }
    }
    expect(MCP_ANALYTICS_OPTIONS.beforeSend?.(protoEvent as never)).toBe(
      protoEvent
    )
    const unknownEvent = {
      event: "$mcp_unknown_tool",
      distinct_id: "ses_1",
      properties: { $mcp_tool_name: "get_module" }
    }
    expect(MCP_ANALYTICS_OPTIONS.beforeSend?.(unknownEvent as never)).toBe(
      unknownEvent
    )
    expect(
      MCP_ANALYTICS_OPTIONS.resolveOriginalTool?.("get_module")?.inputSchema
    ).toBeDefined()
    expect(MCP_ANALYTICS_OPTIONS.eventOptions?.({} as never)).toEqual({
      process_person_profile: false
    })
  })

  it("tags known crawler probes on every $mcp_* event", () => {
    const events = [
      "$mcp_tool_call",
      "$mcp_initialize",
      "$mcp_tools_list",
      "$mcp_unknown_tool"
    ]
    for (const eventName of events) {
      const byName = {
        event: eventName,
        distinct_id: "ses_1",
        properties: {
          $mcp_tool_name: "get_module",
          $mcp_client_name: "Toolhub-Crawler"
        }
      }
      expect(MCP_ANALYTICS_OPTIONS.beforeSend?.(byName as never)).toEqual({
        ...byName,
        properties: {
          ...byName.properties,
          is_probe: true,
          ...(eventName === "$mcp_tool_call"
            ? { $mcp_tool_category: "catalog" }
            : {})
        }
      })

      const byUserAgent = {
        event: eventName,
        distinct_id: "ses_1",
        properties: {
          $mcp_tool_name: "get_module",
          $mcp_client_user_agent: "BrickBlueBot/2.1 (+https://example.com)"
        }
      }
      expect(MCP_ANALYTICS_OPTIONS.beforeSend?.(byUserAgent as never)).toEqual({
        ...byUserAgent,
        properties: {
          ...byUserAgent.properties,
          is_probe: true,
          ...(eventName === "$mcp_tool_call"
            ? { $mcp_tool_category: "catalog" }
            : {})
        }
      })
    }
  })

  it("does not tag real harnesses or other clients that contain bot", () => {
    for (const clientName of [
      "claude-code",
      "openai-mcp",
      "Anthropic/ClaudeAI",
      "my-robotics-assistant"
    ]) {
      const event = {
        event: "$mcp_tool_call",
        distinct_id: "ses_1",
        properties: {
          $mcp_tool_name: "get_module",
          $mcp_client_name: clientName
        }
      }
      expect(MCP_ANALYTICS_OPTIONS.beforeSend?.(event as never)).toEqual({
        ...event,
        properties: {
          ...event.properties,
          $mcp_tool_category: "catalog"
        }
      })
    }
    const byUserAgent = {
      event: "$mcp_initialize",
      distinct_id: "ses_1",
      properties: {
        $mcp_client_user_agent: "my-robotics-assistant/1.0"
      }
    }
    expect(MCP_ANALYTICS_OPTIONS.beforeSend?.(byUserAgent as never)).toBe(
      byUserAgent
    )
  })

  it("reports a fixed tool_error_code from ToolError results", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {})
    const { createMcpServer } = await import("@/lib/server/mcp/server")
    const { ToolError } = await import("@/lib/webmcp/core")
    let fail = true
    const { server } = createMcpServer({
      get_module: () => {
        if (fail) throw new ToolError("bad code", "invalid_code")
        return { code: "AB1000" }
      }
    } as never)
    const handler = (
      server as unknown as {
        _registeredTools: Record<
          string,
          { handler: (args: unknown, ctx: unknown) => Promise<unknown> }
        >
      }
    )._registeredTools.get_module.handler
    const ctx = { mcpReq: { envelope: {} } }

    const errorResult = await handler({}, ctx)
    expect(
      MCP_ANALYTICS_OPTIONS.resultProperties?.({
        toolName: "get_module",
        result: errorResult,
        request: {}
      } as never)
    ).toEqual({ tool_error_code: "invalid_code" })

    fail = false
    const okResult = await handler({}, ctx)
    expect(
      MCP_ANALYTICS_OPTIONS.resultProperties?.({
        toolName: "get_module",
        result: okResult,
        request: {}
      } as never)
    ).toBeUndefined()
    log.mockRestore()
  })

  it("does not log agent feedback notices to Worker logs", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    MCP_ANALYTICS_OPTIONS.logger?.(
      "Agent feedback reported (missing_capability)"
    )
    expect(warn).not.toHaveBeenCalled()
    MCP_ANALYTICS_OPTIONS.logger?.("Warning: other message")
    expect(warn).toHaveBeenCalledWith(
      "[mcp] analytics",
      "Warning: other message"
    )
    warn.mockRestore()
  })

  it("returns undefined without throwing if instrument fails", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.instrument.mockImplementationOnce(() => {
      throw new Error("instrument failed")
    })
    expect(instrumentMcpServer({}, {} as never)).toBeUndefined()
    expect(error).toHaveBeenCalledWith(
      "[mcp] analytics instrument failed",
      expect.any(Error)
    )
    error.mockRestore()
  })
})

describe("flushMcpAnalytics", () => {
  it("does nothing without a client and still shuts down without analytics", async () => {
    const waitUntil = vi.fn()
    const analytics = { capture: vi.fn(), flush: vi.fn() }
    const shutdown = vi.fn(async () => {})

    flushMcpAnalytics(analytics, undefined, waitUntil)
    expect(waitUntil).not.toHaveBeenCalled()

    flushMcpAnalytics(undefined, { shutdown } as never, waitUntil)
    expect(waitUntil).toHaveBeenCalledTimes(1)
    await waitUntil.mock.calls[0][0]
    expect(shutdown).toHaveBeenCalledTimes(1)
  })

  it("flushes then shuts down the client via waitUntil", async () => {
    const order: string[] = []
    const analytics = {
      capture: vi.fn(),
      flush: vi.fn(async () => {
        order.push("flush")
      })
    }
    const shutdown = vi.fn(async () => {
      order.push("shutdown")
    })
    const waitUntil = vi.fn()

    flushMcpAnalytics(analytics, { shutdown } as never, waitUntil)
    expect(waitUntil).toHaveBeenCalledTimes(1)
    await waitUntil.mock.calls[0][0]

    expect(order).toEqual(["flush", "shutdown"])
    expect(shutdown).toHaveBeenCalledTimes(1)
  })

  it("still shuts down when flush fails and swallows the error", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const analytics = {
      capture: vi.fn(),
      flush: vi.fn(async () => {
        throw new Error("boom")
      })
    }
    const shutdown = vi.fn(async () => {})
    const waitUntil = vi.fn()

    expect(() =>
      flushMcpAnalytics(analytics, { shutdown } as never, waitUntil)
    ).not.toThrow()
    await expect(waitUntil.mock.calls[0][0]).resolves.toBeUndefined()
    expect(shutdown).toHaveBeenCalledTimes(1)
    expect(error).toHaveBeenCalledWith(
      "[mcp] analytics flush failed",
      expect.any(Error)
    )
    error.mockRestore()
  })
})
