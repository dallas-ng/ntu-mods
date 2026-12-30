// @vitest-environment jsdom
import { act, createElement } from "react"
import { createRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { dataFile, type DataFile } from "@/lib/data-file"
import { useDataFile } from "@/hooks/use-data-file"

const { reportError } = vi.hoisted(() => {
  // Test files share modules, so an earlier one may have loaded the real thing.
  vi.resetModules()
  return { reportError: vi.fn() }
})
vi.mock("@/lib/analytics", () => ({ reportError }))

type List = string[]
const makeFile = (missing?: List) =>
  dataFile<List, { list?: List }>({
    errorName: "list_fetch",
    errorDetails: (semester) => ({ semester }),
    url: (key) => `/data/api/list/${key}.json`,
    read: (file) => file.list ?? [],
    missing
  })

const answer = (body: unknown, status = 200) =>
  vi.fn(async (_url: string) => Response.json(body, { status }))

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  reportError.mockClear()
})
afterEach(() => vi.unstubAllGlobals())

describe("dataFile", () => {
  it("asks once, however many read it", async () => {
    const fetchMock = answer({ list: ["a"] })
    vi.stubGlobal("fetch", fetchMock)
    const file = makeFile()

    expect(file.peek("2026_2")).toBeUndefined()
    await Promise.all([file.load("2026_2"), file.load("2026_2")])
    expect(await file.load("2026_2")).toEqual(["a"])
    expect(file.peek("2026_2")).toEqual(["a"])
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await file.load("2026_1")
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/data/api/list/2026_2.json",
      "/data/api/list/2026_1.json"
    ])
  })

  it("rejects and reports a failure once, then tries again", async () => {
    vi.stubGlobal("fetch", answer({}, 503))
    const file = makeFile()

    const both = await Promise.allSettled([file.load("x"), file.load("x")])
    expect(both.map((r) => r.status)).toEqual(["rejected", "rejected"])
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith("list_fetch", expect.any(Error), {
      semester: "x"
    })

    vi.stubGlobal("fetch", answer({ list: ["a"] }))
    expect(await file.load("x")).toEqual(["a"])
  })

  it("reads a missing file as empty only where that is expected", async () => {
    vi.stubGlobal("fetch", answer({}, 404))
    expect(await makeFile([]).load("2099_1")).toEqual([])
    expect(reportError).not.toHaveBeenCalled()
    await expect(makeFile().load("2099_1")).rejects.toThrow(/404/)
  })
})

describe("useDataFile", () => {
  type State = ReturnType<typeof useDataFile<List>>

  const mount = async (file: DataFile<List>, enabled = true) => {
    const seen: State[] = []
    const Probe = ({ on }: { on: boolean }) => {
      seen.push(useDataFile(file, "2026_2", on))
      return null
    }
    const root = createRoot(document.createElement("div"))
    const render = (on: boolean) =>
      act(async () => root.render(createElement(Probe, { on })))
    await render(enabled)
    return { seen, render, unmount: () => act(async () => root.unmount()) }
  }

  it("goes from loading to the data", async () => {
    vi.stubGlobal("fetch", answer({ list: ["a"] }))
    const { seen, unmount } = await mount(makeFile())
    expect(seen[0]).toEqual({ data: undefined, failed: false, isLoading: true })
    expect(seen.at(-1)).toEqual({
      data: ["a"],
      failed: false,
      isLoading: false
    })
    await unmount()
  })

  it("stops loading when the file fails, and recovers with the next reader", async () => {
    vi.stubGlobal("fetch", answer({}, 500))
    const file = makeFile()
    const first = await mount(file)
    expect(first.seen.at(-1)).toEqual({
      data: undefined,
      failed: true,
      isLoading: false
    })

    vi.stubGlobal("fetch", answer({ list: ["a"] }))
    const second = await mount(file)
    for (const { seen } of [first, second])
      expect(seen.at(-1)).toEqual({
        data: ["a"],
        failed: false,
        isLoading: false
      })
    await first.unmount()
    await second.unmount()
  })

  it("is loading again, not failed, while the same reader retries", async () => {
    vi.stubGlobal("fetch", answer({}, 500))
    const { seen, render, unmount } = await mount(makeFile())
    expect(seen.at(-1)?.failed).toBe(true)
    await render(false)

    let send = (_response: Response) => {}
    vi.stubGlobal(
      "fetch",
      () => new Promise<Response>((resolve) => (send = resolve))
    )
    await render(true)
    expect(seen.at(-1)).toMatchObject({ failed: false, isLoading: true })
    await act(async () => send(Response.json({ list: ["a"] })))
    expect(seen.at(-1)?.data).toEqual(["a"])
    await unmount()
  })

  it("does not fetch while disabled, but uses a copy already loaded", async () => {
    const fetchMock = answer({ list: ["a"] })
    vi.stubGlobal("fetch", fetchMock)
    const file = makeFile()
    const { seen, render, unmount } = await mount(file, false)
    expect(seen.at(-1)).toEqual({
      data: undefined,
      failed: false,
      isLoading: false
    })
    expect(fetchMock).not.toHaveBeenCalled()

    await file.load("2026_2")
    await render(false)
    expect(seen.at(-1)?.data).toEqual(["a"])
    await unmount()
  })

  it("passes on a newer copy found in the background", async () => {
    const stored = Response.json({ list: ["old"] }, { headers: { etag: "1" } })
    vi.stubGlobal("caches", {
      open: async () => ({ match: async () => stored.clone(), put: vi.fn() })
    })
    vi.stubGlobal("fetch", async () =>
      Response.json({ list: ["new"] }, { headers: { etag: "2" } })
    )
    const file = makeFile()
    const { seen, unmount } = await mount(file)
    await vi.waitFor(() => expect(file.peek("2026_2")).toEqual(["new"]))
    await act(async () => {})
    expect(seen.map((s) => s.data)).toEqual([undefined, ["old"], ["new"]])
    await unmount()
  })

  it("renders on the server as loading, even if the file is in memory", async () => {
    vi.stubGlobal("fetch", answer({ list: ["a"] }))
    const file = makeFile()
    await file.load()
    const Probe = () => (useDataFile(file).isLoading ? "loading" : "ready")
    expect(renderToString(createElement(Probe))).toBe("loading")
  })
})
