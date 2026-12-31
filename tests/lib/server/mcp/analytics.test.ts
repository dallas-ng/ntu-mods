import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  instrument: vi.fn(),
  PostHog: vi.fn()
}))

vi.mock("@posthog/mcp", () => ({
  instrument: mocks.instrument,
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
      reportMissing: true,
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

  it("does not log missing-tool context text to Worker logs", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    MCP_ANALYTICS_OPTIONS.logger?.(
      'Missing tool reported: {"context":"secret"}'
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
