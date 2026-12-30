import { env } from "cloudflare:workers"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@astrojs/cloudflare/entrypoints/server", () => ({
  default: { fetch: vi.fn() }
}))

import astro from "@astrojs/cloudflare/entrypoints/server"

import { handleCachePurge } from "@/astro/pages/api/cache-purge"
import worker from "@/worker"

const TOKEN = "test-secret-token-at-least-16-chars"

const makeRequest = (
  body: unknown,
  {
    token = TOKEN,
    contentType = "application/json"
  }: { token?: string | null; contentType?: string } = {}
) => {
  const headers: Record<string, string> = {}
  if (token !== null) headers.Authorization = `Bearer ${token}`
  if (contentType) headers["Content-Type"] = contentType
  return new Request("https://ntumods.com/api/cache-purge", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body)
  })
}

afterEach(() => {
  delete env.CACHE_PURGE_TOKEN
  vi.restoreAllMocks()
})

describe("POST /api/cache-purge", () => {
  it("returns 404 when CACHE_PURGE_TOKEN is not configured", async () => {
    const res = await handleCachePurge(makeRequest({ tags: ["mod-SC1003"] }))
    expect(res.status).toBe(404)
    expect(res.headers.get("cache-control")).toBe("no-store")
  })

  it("rejects missing or invalid bearer tokens with 401", async () => {
    env.CACHE_PURGE_TOKEN = TOKEN
    expect(
      (
        await handleCachePurge(
          makeRequest({ tags: ["mod-SC1003"] }, { token: null })
        )
      ).status
    ).toBe(401)
    expect(
      (
        await handleCachePurge(
          makeRequest({ tags: ["mod-SC1003"] }, { token: "wrong-token" })
        )
      ).status
    ).toBe(401)
  })

  it("validates payload shape and tag characters", async () => {
    env.CACHE_PURGE_TOKEN = TOKEN
    const cacheApi = { purge: vi.fn(), invalidate: vi.fn() }

    expect(
      (await handleCachePurge(makeRequest({ tags: [] }), cacheApi)).status
    ).toBe(400)
    expect(
      (
        await handleCachePurge(
          makeRequest({ tags: ["bad tag with space"] }),
          cacheApi
        )
      ).status
    ).toBe(400)
    expect(
      (await handleCachePurge(makeRequest({ tags: ["a,b"] }), cacheApi)).status
    ).toBe(400)
    expect(
      (
        await handleCachePurge(
          makeRequest({ purgeEverything: true, tags: ["mod-SC1003"] }),
          cacheApi
        )
      ).status
    ).toBe(400)
    expect(
      (
        await handleCachePurge(
          makeRequest({ pathPrefixes: ["mods/SC1003"] }),
          cacheApi
        )
      ).status
    ).toBe(400)
    expect(
      (
        await handleCachePurge(
          makeRequest({ pathPrefixes: ["/mods/SC1003?v=1"] }),
          cacheApi
        )
      ).status
    ).toBe(400)
    expect(cacheApi.purge).not.toHaveBeenCalled()
  })

  it("purges only the requested tags via ctx.cache.purge and skips Astro", async () => {
    env.CACHE_PURGE_TOKEN = TOKEN
    vi.mocked(astro.fetch).mockReset()
    const purge = vi.fn(async () => ({ success: true }))
    const ctx = {
      waitUntil: vi.fn(),
      cache: { purge, invalidate: vi.fn() }
    }

    const res = await worker.fetch(
      makeRequest({
        tags: ["mod-SC1003", "route-module-md"],
        pathPrefixes: ["/mods/SC1003", "/data/api/modules.json"]
      }),
      env,
      ctx
    )
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toEqual({
      ok: true,
      purgeEverything: false,
      tags: 2,
      pathPrefixes: 2
    })
    expect(purge).toHaveBeenCalledWith({
      tags: ["mod-SC1003", "route-module-md"],
      pathPrefixes: ["/mods/SC1003", "/data/api/modules.json"]
    })
    expect(astro.fetch).not.toHaveBeenCalled()
  })

  it("returns 502 when Workers Cache purge reports an error", async () => {
    env.CACHE_PURGE_TOKEN = TOKEN
    const cacheApi = {
      purge: vi.fn(async () => ({
        success: false,
        errors: [{ code: 1000, message: "rate limited" }]
      })),
      invalidate: vi.fn()
    }
    const res = await handleCachePurge(
      makeRequest({ tags: ["mod-SC1003"] }),
      cacheApi
    )
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({
      ok: false,
      errors: [{ code: 1000, message: "rate limited" }]
    })
  })
})
