import { describe, expect, it, vi } from "vitest"

import { createMcpServer } from "@/lib/server/mcp/server"
import { ToolError } from "@/lib/webmcp/core"

type CaptureCall = {
  event?: string
  properties?: Record<string, unknown>
}

const callTool = async (
  client: { capture: ReturnType<typeof vi.fn>; flush: () => Promise<void> },
  handlers: Record<string, unknown>,
  name: string,
  args: Record<string, unknown>
) => {
  const { server, analytics } = createMcpServer(
    handlers as never,
    client as never
  )
  const handler = (
    server as unknown as {
      server: {
        _requestHandlers: Map<
          string,
          (request: unknown, extra: unknown) => Promise<unknown>
        >
      }
    }
  ).server._requestHandlers.get("tools/call")!
  await handler(
    { method: "tools/call", params: { name, arguments: args } },
    { mcpReq: { requestState: () => undefined } }
  )
  await analytics?.flush()
  return client.capture.mock.calls
    .map((call) => call[0] as CaptureCall)
    .filter((event) => event.event === "$mcp_tool_call")
    .at(-1)
}

const fakePostHog = () => ({
  capture: vi.fn(),
  flush: vi.fn(async () => {})
})

describe("MCP analytics tool_error_code", () => {
  it("captures tool_error_code when the handler throws ToolError", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {})
    const client = fakePostHog()
    const event = await callTool(
      client,
      {
        get_exam: () => {
          throw new ToolError("bad input", "invalid_input")
        }
      },
      "get_exam",
      {}
    )
    expect(event?.properties).toMatchObject({
      $mcp_is_error: true,
      tool_error_code: "invalid_input"
    })
  })

  it("omits tool_error_code when the handler succeeds", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {})
    const client = fakePostHog()
    const event = await callTool(
      client,
      { get_module: () => ({ code: "AB1000" }) },
      "get_module",
      { code: "AB1000" }
    )
    expect(event?.properties?.$mcp_is_error).toBe(false)
    expect(event?.properties?.tool_error_code).toBeUndefined()
  })

  it("omits tool_error_code when schema validation fails", async () => {
    const client = fakePostHog()
    const event = await callTool(
      client,
      { get_module: () => ({ code: "AB1000" }) },
      "get_module",
      {}
    )
    expect(event?.properties).toMatchObject({
      $mcp_is_error: true
    })
    expect(event?.properties?.tool_error_code).toBeUndefined()
  })
})
