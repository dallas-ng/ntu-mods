import { env } from "cloudflare:workers"
import { readFileSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("astro:content", () => ({ getCollection: vi.fn(async () => []) }))

import {
  GET as articleViewsGet,
  POST as articleViewsPost,
  rollupOldArticleViews
} from "@/astro/pages/api/article-views"
import { POST as feedbackPost } from "@/astro/pages/api/feedback"

import { d1 } from "./swap/d1"

const streamed = (url: string, chunks: Uint8Array[]) =>
  new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk)
        controller.close()
      }
    }),
    duplex: "half"
  } as RequestInit)

afterEach(() => {
  delete env.RESEND_KEY
  delete env.FEEDBACK_LIMITER
  delete env.VIEWS_LIMITER
  delete env.PUBLIC_POSTHOG_TOKEN
  vi.restoreAllMocks()
})

describe("streaming body caps", () => {
  it("rejects an oversized streamed body on /api/feedback with 413", async () => {
    const chunk = new TextEncoder().encode("x".repeat(300_000))
    const request = streamed("https://ntumods.com/api/feedback", [chunk, chunk])
    const res = await feedbackPost({
      request,
      url: new URL(request.url)
    } as never)
    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({
      success: false,
      error: "Request too large"
    })
  })

  it("rejects an oversized streamed body on /api/article-views with 413", async () => {
    const chunk = new TextEncoder().encode("x".repeat(4_096))
    const request = streamed("https://ntumods.com/api/article-views", [
      chunk,
      chunk
    ])
    const res = await articleViewsPost({
      request,
      url: new URL(request.url)
    } as never)
    expect(res.status).toBe(413)
    expect(await res.json()).toEqual({ error: "Request too large" })
  })
})

describe("content-type enforcement", () => {
  it("rejects a non-JSON Content-Type on /api/feedback with 415", async () => {
    env.RESEND_KEY = "test-key"
    const fetchSpy = vi.spyOn(globalThis, "fetch")
    const request = new Request("https://ntumods.com/api/feedback", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ feedback: "Nice site" })
    })
    const res = await feedbackPost({
      request,
      url: new URL(request.url)
    } as never)
    expect(res.status).toBe(415)
    expect(await res.json()).toEqual({
      success: false,
      error: "Send application/json."
    })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("rejects a non-JSON Content-Type on /api/article-views with 415", async () => {
    const request = new Request("https://ntumods.com/api/article-views", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ slug: "a", visitorId: "visitor12345" })
    })
    const res = await articleViewsPost({
      request,
      url: new URL(request.url)
    } as never)
    expect(res.status).toBe(415)
    expect(await res.json()).toEqual({ error: "Send application/json." })
  })
})

describe("feedback field caps", () => {
  it("truncates author, distinctId and url before sending to Resend", async () => {
    env.RESEND_KEY = "test-key"
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("{}", { status: 200 }))

    const author = "a".repeat(300)
    const distinctId = "d".repeat(300)
    const url = "u".repeat(3_000)
    const request = new Request("https://ntumods.com/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        feedback: "Nice site",
        author,
        distinctId,
        url
      })
    })

    const res = await feedbackPost({
      request,
      url: new URL(request.url)
    } as never)
    expect(res.status).toBe(200)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    const [, init] = fetchSpy.mock.calls[0]
    const sent = JSON.parse(String(init?.body)) as { text: string }
    const lines = sent.text.split("\n")
    expect(lines[0]).toBe(`From: ${"a".repeat(200)}`)
    expect(lines[1]).toBe(`PostHog distinct_id: ${"d".repeat(128)}`)
    expect(lines[2]).toBe(`Page: ${"u".repeat(2_000)}`)
  })

  it("returns 502 JSON when Resend fetch fails", async () => {
    env.RESEND_KEY = "test-key"
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new TypeError("network down")
    )
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})

    const request = new Request("https://ntumods.com/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ feedback: "Nice site" })
    })
    const res = await feedbackPost({
      request,
      url: new URL(request.url)
    } as never)
    expect(res.status).toBe(502)
    expect(await res.json()).toEqual({
      success: false,
      error: "Failed to send feedback"
    })
    expect(errorSpy).toHaveBeenCalled()
  })

  it("hides Resend's own words from production visitors only", async () => {
    env.RESEND_KEY = "test-key"
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response("domain not verified", { status: 403 })
    )
    const post = async (origin: string) => {
      const request = new Request(`${origin}/api/feedback`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ feedback: "Nice site" })
      })
      const res = await feedbackPost({
        request,
        url: new URL(request.url)
      } as never)
      expect(res.status).toBe(500)
      return ((await res.json()) as { error: string }).error
    }
    expect(await post("https://ntumods.com")).toBe(
      "Failed to send feedback (Resend 403)"
    )
    expect(await post("https://preview.example.com")).toBe(
      "Failed to send feedback (Resend 403: domain not verified)"
    )
  })

  it("returns consistent { success: false } shape with no-store on 429", async () => {
    env.FEEDBACK_LIMITER = { limit: vi.fn(async () => ({ success: false })) }
    const request = new Request("https://ntumods.com/api/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ feedback: "Nice site" })
    })
    const res = await feedbackPost({
      request,
      url: new URL(request.url)
    } as never)
    expect(res.status).toBe(429)
    expect(res.headers.get("retry-after")).toBe("60")
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toEqual({
      success: false,
      error: "Rate limit exceeded. Retry in a minute."
    })
  })
})

describe("article views storage", () => {
  let sqlite: DatabaseSync
  let db: D1Database

  beforeEach(() => {
    sqlite = new DatabaseSync(":memory:")
    for (const file of [
      "0002_article_views.sql",
      "0003_article_view_baselines.sql"
    ])
      sqlite.exec(readFileSync(`db/migrations/${file}`, "utf8"))
    db = d1(sqlite)
  })

  afterEach(() => {
    delete env.DB
    sqlite.close()
  })

  const addView = (slug: string, visitor: string, ageDays: number) =>
    sqlite
      .prepare(
        "INSERT INTO article_views (slug, visitor_id, first_seen) VALUES (?, ?, datetime('now', ?))"
      )
      .run(slug, visitor, `-${ageDays} days`)

  it("rolls views older than 90 days into baselines and keeps recent ones", async () => {
    addView("old", "v1", 120)
    addView("old", "v2", 100)
    addView("both", "v3", 95)
    addView("both", "v4", 10)
    addView("recent", "v5", 5)
    sqlite
      .prepare("INSERT INTO article_view_baselines (slug, n) VALUES (?, ?)")
      .run("both", 40)

    expect(await rollupOldArticleViews(db)).toBe(3)
    expect(
      sqlite
        .prepare("SELECT slug, n FROM article_view_baselines ORDER BY slug")
        .all()
    ).toEqual([
      { slug: "both", n: 41 },
      { slug: "old", n: 2 }
    ])
    expect(
      sqlite
        .prepare("SELECT slug, visitor_id FROM article_views ORDER BY slug")
        .all()
    ).toEqual([
      { slug: "both", visitor_id: "v4" },
      { slug: "recent", visitor_id: "v5" }
    ])

    // Nothing old is left, so a second run changes nothing.
    expect(await rollupOldArticleViews(db)).toBe(0)
  })

  it("rolls up only views older than the given number of days", async () => {
    addView("a", "v1", 20)
    addView("a", "v2", 10)
    expect(await rollupOldArticleViews(db, 15)).toBe(1)
    expect(
      sqlite.prepare("SELECT slug, n FROM article_view_baselines").all()
    ).toEqual([{ slug: "a", n: 1 }])
    expect(
      sqlite.prepare("SELECT slug, visitor_id FROM article_views").all()
    ).toEqual([{ slug: "a", visitor_id: "v2" }])
  })

  it("GET sums views and baselines through a read replica session", async () => {
    sqlite.exec(`
      INSERT INTO article_views (slug, visitor_id) VALUES ('a', 'v1'), ('a', 'v2');
      INSERT INTO article_view_baselines (slug, n) VALUES ('a', 10), ('b', 4);
    `)
    const withSession = vi.fn(() => db)
    env.DB = Object.assign(db, { withSession })

    const res = await articleViewsGet({
      url: new URL("https://ntumods.com/api/article-views")
    } as never)

    expect(res.status).toBe(200)
    expect(withSession).toHaveBeenCalledWith("first-unconstrained")
    expect(await res.json()).toEqual({ views: { a: 12, b: 4 } })
  })
})
