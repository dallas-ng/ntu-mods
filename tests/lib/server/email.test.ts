import { afterEach, describe, expect, it, vi } from "vitest"

import { emailErrorCode, getSender } from "@/lib/server/email/send"

const message = { to: "a@example.com", subject: "Hi", text: "Hello" }
afterEach(() => vi.restoreAllMocks())

describe("getSender", () => {
  it("sends index swap email through the Cloudflare binding", async () => {
    const send = vi.fn(async () => ({ messageId: "1" }))
    await getSender({ EMAIL: { send } } as never, "swap")!(message)
    expect(send).toHaveBeenCalledWith({
      ...message,
      from: { email: "swap@ntumods.com", name: "NTUMods" }
    })
  })

  it("sends feedback through Resend and fails with a code safe to log", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("{}"))
      .mockResolvedValueOnce(new Response("a@example.com", { status: 422 }))
    const send = getSender({ RESEND_KEY: "k" } as never, "feedback")!
    await send(message)
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toEqual({
      ...message,
      from: "feedback@ntumods.com"
    })
    const error = await send(message).catch((e: unknown) => e)
    expect(emailErrorCode(error)).toBe("Resend 422")
  })

  it("prints in dev when a provider is not set up", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {})
    await getSender({} as never, "swap")!(message)
    expect(log).toHaveBeenCalledWith("[swap email] to a@example.com: Hi\nHello")
  })
})
