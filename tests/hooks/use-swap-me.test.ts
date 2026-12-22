// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const track = vi.fn()

const ME = {
  signedIn: true,
  onboarded: true,
  email: "me@e.ntu.edu.sg",
  name: null,
  autoAccept: false,
  expiresAt: 0,
  requests: [],
  matches: [],
  watches: []
}

let response: () => Response

beforeEach(() => {
  vi.doMock("@/lib/analytics", () => ({ track, reportError: vi.fn() }))
  vi.stubGlobal("fetch", async () => response())
})

afterEach(() => {
  vi.unstubAllGlobals()
  track.mockReset()
  localStorage.clear()
  // Files share one module cache (isolate: false).
  vi.doUnmock("@/lib/analytics")
  vi.resetModules()
})

const load = async () => {
  vi.resetModules()
  return import("@/hooks/use-swap-me")
}

describe("swap changes", () => {
  it("track once, after the server says ok", async () => {
    const swap = await load()
    response = () => new Response(JSON.stringify(ME))
    const error = await swap.postRequest(
      { code: "SC2002", index: "10234" },
      [{ code: "SC2005", index: "10301" }],
      false
    )
    expect(error).toBeNull()
    expect(track.mock.calls).toEqual([
      [
        "index_swap_request_posted",
        {
          have_code: "SC2002",
          want_count: 1,
          cross_module: true,
          matching_open: false
        }
      ]
    ])
    expect(swap.hasSignedInBefore()).toBe(true)
  })

  it("return the server's sentence and track nothing on failure", async () => {
    const swap = await load()
    response = () =>
      new Response(JSON.stringify({ error: "Too many watches." }), {
        status: 400
      })
    expect(
      await swap.setWatch(
        { code: "SC2002", index: "10234" },
        true,
        "module_page"
      )
    ).toBe("Too many watches.")
    expect(await swap.deleteAccount()).toBe("Too many watches.")
    expect(await swap.answerMatch("m1", "accept")).toBe("Too many watches.")
    expect(track).not.toHaveBeenCalled()
  })
})
