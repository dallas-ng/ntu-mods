import { describe, expect, it, vi } from "vitest"

vi.mock("@astrojs/cloudflare/entrypoints/server", () => ({
  default: { fetch: vi.fn() }
}))
vi.mock("@/lib/server/vacancy/sweep", () => ({
  runVacancySweep: vi.fn()
}))
vi.mock("@/lib/server/mcp/runtime", () => ({
  handleMcpRequest: vi.fn()
}))

import astro from "@astrojs/cloudflare/entrypoints/server"

import { handleMcpRequest } from "@/lib/server/mcp/runtime"
import worker, { isJunkPath, shouldProxyToArchive } from "@/worker"

describe("isJunkPath", () => {
  it("catches old Next.js, WordPress, PHP probes and dot segments", () => {
    expect(isJunkPath("/_next/static/chunk.js")).toBe(true)
    expect(isJunkPath("/wp-admin")).toBe(true)
    expect(isJunkPath("/wp-admin/install")).toBe(true)
    expect(isJunkPath("/wp-content/uploads/x.png")).toBe(true)
    expect(isJunkPath("/wp-includes/theme.php")).toBe(true)
    expect(isJunkPath("/wp-json/wp/v2/users")).toBe(true)
    expect(isJunkPath("/index.php")).toBe(true)
    expect(isJunkPath("/x.PHP")).toBe(true)
    expect(isJunkPath("/x.php.bak")).toBe(true)
    expect(isJunkPath("/x.php.old")).toBe(true)
    expect(isJunkPath("/x.php.save")).toBe(true)
    expect(isJunkPath("/x.php.swp")).toBe(true)
    expect(isJunkPath("/x.php.txt")).toBe(true)
    expect(isJunkPath("/x.php~")).toBe(true)
    expect(isJunkPath("/.env")).toBe(true)
    expect(isJunkPath("/.git/config")).toBe(true)
    expect(isJunkPath("/app/.env")).toBe(true)
  })

  it("keeps real routes and .well-known", () => {
    expect(isJunkPath("/.well-known/api-catalog")).toBe(false)
    expect(isJunkPath("/mods/SC1003")).toBe(false)
    expect(isJunkPath("/_astro/app.abc12345.css")).toBe(false)
    expect(isJunkPath("/api/modules")).toBe(false)
    expect(isJunkPath("/wp-administer")).toBe(false)
    expect(isJunkPath("/x.php.txt.bak")).toBe(false)
  })
})

describe("shouldProxyToArchive", () => {
  it("proxies uppercase historical offering HTML, Markdown, Special Term, and Term T", () => {
    expect(shouldProxyToArchive("GET", "/mods/SC1003/2022/2")).toBe(true)
    expect(shouldProxyToArchive("GET", "/mods/SC1003/2022/2.md")).toBe(true)
    expect(shouldProxyToArchive("GET", "/mods/SC1003/2022/S")).toBe(true)
    expect(shouldProxyToArchive("GET", "/mods/SC1003/2020/T")).toBe(true)
    expect(shouldProxyToArchive("GET", "/mods/SC1003/2020/T.md")).toBe(true)
  })

  it("proxies ASTRO assets and HEAD requests", () => {
    expect(shouldProxyToArchive("GET", "/_astro/app.abc12345.css")).toBe(true)
    expect(shouldProxyToArchive("HEAD", "/_astro/app.abc12345.css")).toBe(true)
    expect(shouldProxyToArchive("HEAD", "/mods/SC1003/2022/2")).toBe(true)
  })

  it("ignores lowercase codes, module pages, non-GET methods, trailing slashes, and API routes", () => {
    expect(shouldProxyToArchive("GET", "/mods/sc1003/2022/2")).toBe(false)
    expect(shouldProxyToArchive("GET", "/mods/SC1003")).toBe(false)
    expect(shouldProxyToArchive("GET", "/mods/SC1003.md")).toBe(false)
    expect(shouldProxyToArchive("POST", "/mods/SC1003/2022/2")).toBe(false)
    expect(shouldProxyToArchive("POST", "/_astro/app.abc12345.css")).toBe(false)
    expect(shouldProxyToArchive("GET", "/mods/SC1003/2022/2/")).toBe(false)
    expect(shouldProxyToArchive("GET", "/api/modules")).toBe(false)
  })
})

describe("worker default.fetch archive proxy", () => {
  const ctx = { waitUntil: vi.fn() }
  const optionalError = vi.spyOn(console, "error").mockImplementation(() => {})
  const optionalWarn = vi.spyOn(console, "warn").mockImplementation(() => {})

  function makeRequest(path = "/mods/SC1003/2022/2") {
    return new Request(`https://ntumods.com${path}`)
  }

  function setupArchive(fetchImpl: () => Promise<Response>) {
    vi.mocked(astro.fetch).mockReset()
    optionalError.mockClear()
    optionalWarn.mockClear()
    return {
      ARCHIVE: { fetch: vi.fn(fetchImpl) }
    } as unknown as WorkerEnv
  }

  it("returns archive hits with X-Archive-Hit and skips astro", async () => {
    const env = setupArchive(async () =>
      Promise.resolve(new Response("archived", { status: 200 }))
    )
    const res = await worker.fetch(makeRequest(), env, ctx)
    expect(res.status).toBe(200)
    expect(res.headers.get("X-Archive-Hit")).toBe("1")
    expect(res.headers.get("X-Archive-Fallback")).toBeNull()
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=3600")
    expect(res.headers.get("Cloudflare-CDN-Cache-Control")).toBe(
      "public, max-age=2592000, stale-while-revalidate=31536000, stale-if-error=31536000"
    )
    expect(res.headers.get("Cache-Tag")).toBe("archive")
    expect(astro.fetch).not.toHaveBeenCalled()
  })

  it("logs and tags D1 fallback when the archive misses an offering", async () => {
    const env = setupArchive(async () =>
      Promise.resolve(new Response("missing", { status: 404 }))
    )
    vi.mocked(astro.fetch).mockResolvedValue(
      new Response("astr", { status: 200 })
    )
    const res = await worker.fetch(makeRequest(), env, ctx)
    expect(res.status).toBe(200)
    expect(res.headers.get("X-Archive-Fallback")).toBe("1")
    expect(astro.fetch).toHaveBeenCalledOnce()
    expect(optionalWarn).toHaveBeenCalledOnce()
    expect(optionalError).not.toHaveBeenCalled()
    const line = JSON.parse(String(optionalWarn.mock.calls[0]?.[0]))
    expect(line).toMatchObject({
      archiveFallback: true,
      pathname: "/mods/SC1003/2022/2",
      status: 404
    })
  })

  it("logs and tags D1 fallback when the archive throws on an offering", async () => {
    const env = setupArchive(async () => {
      throw new Error("boom")
    })
    vi.mocked(astro.fetch).mockResolvedValue(
      new Response("astr", { status: 200 })
    )
    const res = await worker.fetch(makeRequest(), env, ctx)
    expect(res.headers.get("X-Archive-Fallback")).toBe("1")
    expect(optionalError).toHaveBeenCalledOnce()
    expect(optionalWarn).not.toHaveBeenCalled()
    const line = JSON.parse(String(optionalError.mock.calls[0]?.[0]))
    expect(line).toMatchObject({
      archiveFallback: true,
      pathname: "/mods/SC1003/2022/2",
      status: "error",
      error: "Error: boom"
    })
  })

  it("handles /mcp directly without invoking astro", async () => {
    vi.mocked(astro.fetch).mockReset()
    vi.mocked(handleMcpRequest).mockResolvedValue(
      new Response("mcp", { status: 200 })
    )
    const request = makeRequest("/mcp")
    const res = await worker.fetch(request, {} as unknown as WorkerEnv, ctx)
    expect(res.status).toBe(200)
    expect(await res.text()).toBe("mcp")
    expect(handleMcpRequest).toHaveBeenCalledWith(
      request,
      "https://ntumods.com"
    )
    expect(astro.fetch).not.toHaveBeenCalled()
  })

  it("answers junk paths with a plain 404 without archive or astro", async () => {
    const env = setupArchive(async () =>
      Promise.resolve(new Response("archived", { status: 200 }))
    )
    const res = await worker.fetch(makeRequest("/.env"), env, ctx)
    expect(res.status).toBe(404)
    expect(await res.text()).toBe("Not found")
    expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8")
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff")
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex")
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=300")
    expect(res.headers.get("Cloudflare-CDN-Cache-Control")).toBe(
      "public, max-age=3600"
    )
    expect(res.headers.get("Cache-Tag")).toBe("not-found")
    expect(astro.fetch).not.toHaveBeenCalled()
    expect(env.ARCHIVE?.fetch).not.toHaveBeenCalled()
  })

  it("sends no body for HEAD junk paths", async () => {
    vi.mocked(astro.fetch).mockReset()
    const res = await worker.fetch(
      new Request("https://ntumods.com/wp-admin", { method: "HEAD" }),
      {} as unknown as WorkerEnv,
      ctx
    )
    expect(res.status).toBe(404)
    expect(await res.text()).toBe("")
    expect(astro.fetch).not.toHaveBeenCalled()
  })

  it("does not catch POST junk paths", async () => {
    vi.mocked(astro.fetch).mockReset()
    vi.mocked(astro.fetch).mockResolvedValue(new Response("astr"))
    const res = await worker.fetch(
      new Request("https://ntumods.com/wp-admin", { method: "POST" }),
      {} as unknown as WorkerEnv,
      ctx
    )
    expect(res.status).toBe(200)
    expect(astro.fetch).toHaveBeenCalledOnce()
  })

  it("does not catch .well-known or module paths", async () => {
    vi.mocked(astro.fetch).mockReset()
    vi.mocked(astro.fetch).mockResolvedValue(new Response("ok"))
    await worker.fetch(
      makeRequest("/.well-known/api-catalog"),
      {} as unknown as WorkerEnv,
      ctx
    )
    await worker.fetch(
      makeRequest("/mods/SC1003"),
      {} as unknown as WorkerEnv,
      ctx
    )
    expect(astro.fetch).toHaveBeenCalledTimes(2)
  })

  it.each([
    ["/index-swap?tab=mine", "/index-marketplace?tab=mine"],
    ["/index-swap.md", "/index-marketplace.md"],
    ["/index-swap/answer", "/index-marketplace/answer"],
    [
      "/index-swap/SC2002/10234/10235-10236",
      "/index-marketplace/SC2002/10234/10235-10236"
    ],
    [
      "/og/index-swap/SC2002/10234/10235.png",
      "/og/index-marketplace/SC2002/10234/10235.png"
    ]
  ])("sends the marketplace's old address %s to %s", async (from, to) => {
    const res = await worker.fetch(makeRequest(from), {} as WorkerEnv, ctx)
    expect(res.status).toBe(301)
    expect(res.headers.get("Location")).toBe(to)
  })

  it("leaves Telegram's return address alone", async () => {
    vi.mocked(astro.fetch).mockReset()
    vi.mocked(astro.fetch).mockResolvedValue(new Response("ok"))
    const path = "/index-swap/telegram?code=x&state=y"
    const res = await worker.fetch(makeRequest(path), {} as WorkerEnv, ctx)
    expect(res.status).toBe(200)
  })

  it("returns an uncached 404 when the archive misses /_astro/*", async () => {
    const env = setupArchive(async () =>
      Promise.resolve(new Response("missing", { status: 404 }))
    )
    const res = await worker.fetch(
      makeRequest("/_astro/app.abc12345.css"),
      env,
      ctx
    )
    expect(res.status).toBe(404)
    expect(await res.text()).toBe("Not found")
    expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8")
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff")
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex")
    expect(res.headers.get("Cache-Control")).toBe("no-store")
    expect(astro.fetch).not.toHaveBeenCalled()
    expect(env.ARCHIVE?.fetch).toHaveBeenCalledOnce()
  })

  it("falls through to astro when the archive errors on /_astro/*", async () => {
    const env = setupArchive(async () =>
      Promise.resolve(new Response("err", { status: 500 }))
    )
    vi.mocked(astro.fetch).mockResolvedValue(new Response("astr"))
    const res = await worker.fetch(
      makeRequest("/_astro/app.abc12345.css"),
      env,
      ctx
    )
    expect(res.status).toBe(200)
    expect(astro.fetch).toHaveBeenCalledOnce()
  })

  it("falls through silently when ARCHIVE is not bound", async () => {
    vi.mocked(astro.fetch).mockReset()
    optionalError.mockClear()
    vi.mocked(astro.fetch).mockResolvedValue(
      new Response("astr", { status: 200 })
    )
    const res = await worker.fetch(
      makeRequest(),
      {} as unknown as WorkerEnv,
      ctx
    )
    expect(res.status).toBe(200)
    expect(res.headers.get("X-Archive-Fallback")).toBeNull()
    expect(optionalError).not.toHaveBeenCalled()
    expect(astro.fetch).toHaveBeenCalledOnce()
  })

  it("handles redirects and /api/consent-region directly without invoking astro", async () => {
    vi.mocked(astro.fetch).mockReset()
    const slashRes = await worker.fetch(
      makeRequest("/faq/"),
      {} as unknown as WorkerEnv,
      ctx
    )
    expect(slashRes.status).toBe(301)
    expect(slashRes.headers.get("Location")).toBe("/faq")

    const caseRes = await worker.fetch(
      makeRequest("/mods/sc1003"),
      {} as unknown as WorkerEnv,
      ctx
    )
    expect(caseRes.status).toBe(301)
    expect(caseRes.headers.get("Location")).toBe("/mods/SC1003")

    const regionRes = await worker.fetch(
      new Request("https://ntumods.com/api/consent-region", {
        headers: { "cf-ipcountry": "SG" }
      }),
      {} as unknown as WorkerEnv,
      ctx
    )
    expect(regionRes.status).toBe(200)
    expect(await regionRes.json()).toEqual({ defaultOn: true })
    expect(astro.fetch).not.toHaveBeenCalled()
  })

  it("serves prerendered /not-found from ASSETS for unknown URLs and nonexistent modules without invoking astro", async () => {
    vi.mocked(astro.fetch).mockReset()
    const assetsFetch = vi.fn(async (req: Request) => {
      const path = new URL(req.url).pathname
      if (path === "/not-found") {
        return new Response("<html>Not found</html>", { status: 200 })
      }
      if (path === "/data/api/courses/SC1003.json") {
        return new Response(null, { status: 200 })
      }
      return new Response("missing", { status: 404 })
    })
    const env = { ASSETS: { fetch: assetsFetch } } as unknown as WorkerEnv

    const unknownRes = await worker.fetch(
      makeRequest("/does-not-exist"),
      env,
      ctx
    )
    expect(unknownRes.status).toBe(404)
    expect(await unknownRes.text()).toBe("<html>Not found</html>")
    expect(unknownRes.headers.get("X-Content-Type-Options")).toBe("nosniff")
    expect(unknownRes.headers.get("X-Robots-Tag")).toBe("noindex")

    const badModRes = await worker.fetch(makeRequest("/mods/ZZ9999"), env, ctx)
    expect(badModRes.status).toBe(404)
    expect(await badModRes.text()).toBe("<html>Not found</html>")
    expect(badModRes.headers.get("Cache-Tag")).toBe(
      "course-data,mod-ZZ9999,route-module-html,not-found"
    )
    expect(astro.fetch).not.toHaveBeenCalled()

    // A real course whose page missed static assets still falls through to Astro.
    vi.mocked(astro.fetch).mockResolvedValue(
      new Response("ok", { status: 200 })
    )
    const realModRes = await worker.fetch(makeRequest("/mods/SC1003"), env, ctx)
    expect(realModRes.status).toBe(200)
    expect(astro.fetch).toHaveBeenCalledOnce()
  })
})
