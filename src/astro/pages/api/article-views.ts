import type { APIRoute } from "astro"
import { env, waitUntil } from "cloudflare:workers"

import { ARTICLE_VIEWS_CACHE_HEADERS, CACHE_TAGS } from "@/lib/edge-cache"
import { reportServerError } from "@/lib/posthog-server"
import { readSession } from "@/lib/server/db/read-session"
import {
  bodyTooLarge,
  isCrossSite,
  isJsonContentType,
  rateLimit,
  readTextLimited
} from "@/lib/server/guard"
import { json, jsonError } from "@/lib/server/json"

export const prerender = false

const SLUG = /^[a-z0-9-]{1,100}$/
const VISITOR = /^[A-Za-z0-9_-]{8,64}$/
const MAX_BODY_BYTES = 4_096
const NO_STORE = { "Cache-Control": "no-store" } as const

// Slugs are validated against prerendered /articles/<slug>.html static assets
// in production (cached per isolate) so this route does not pull the 1.4 MB
// Astro content-layer bundle into the Worker.
const knownArticleSlugs = new Set<string>()

async function isKnownArticle(slug: string): Promise<boolean> {
  if (knownArticleSlugs.has(slug)) return true
  if (env.ASSETS) {
    // Drop .html so Cloudflare Assets answers directly without a 307 hop.
    const res = await env.ASSETS.fetch(
      new Request(`https://assets/articles/${slug}`, { method: "HEAD" })
    )
    void res.body?.cancel?.()
    if (!res.ok) return false
    knownArticleSlugs.add(slug)
    return true
  }
  if (import.meta.env.DEV) {
    const { getAllArticles } = await import("@/astro/lib/articles")
    const articles = await getAllArticles()
    return articles.some((article) => article.slug === slug)
  }
  return false
}

// All counts at once, for the articles list. Briefly cached: a stale list
// count is harmless and this scans the whole table.
export const GET: APIRoute = async ({ url }) => {
  // One cache key: a query string would otherwise bypass the edge cache and
  // rerun the table scan.
  if (url.search) {
    return new Response(null, {
      status: 308,
      headers: {
        Location: url.pathname,
        "Cache-Control": "public, max-age=86400",
        "Cache-Tag": CACHE_TAGS.articleViews
      }
    })
  }
  const { DB } = env
  if (!DB) return jsonError("DB not bound", 500)

  // View counts are cosmetic: if the query fails, answer with no counts
  // rather than a 500 in the browser console.
  try {
    const { results } = await readSession(DB)
      .prepare(
        `SELECT slug, SUM(n) AS n FROM (
           SELECT slug, COUNT(*) AS n FROM article_views GROUP BY slug
           UNION ALL
           SELECT slug, n FROM article_view_baselines
         ) GROUP BY slug`
      )
      .all<{ slug: string; n: number }>()
    const views = Object.fromEntries((results ?? []).map((r) => [r.slug, r.n]))
    return json({ views }, 200, ARTICLE_VIEWS_CACHE_HEADERS)
  } catch (e) {
    reportServerError(
      env.PUBLIC_POSTHOG_TOKEN,
      waitUntil,
      "article_views_get",
      e
    )
    return json({ views: {} }, 200, NO_STORE)
  }
}

// Folds views older than `olderThanDays` into article_view_baselines in one
// batch using a single UTC cutoff so a second-boundary tick cannot lose views.
export async function rollupOldArticleViews(
  db: D1Database,
  olderThanDays = 90
): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanDays * 86_400_000)
    .toISOString()
    .slice(0, 19)
    .replace("T", " ")
  const [, deleted] = await db.batch([
    db
      .prepare(
        `INSERT INTO article_view_baselines (slug, n)
         SELECT slug, COUNT(*) FROM article_views
         WHERE first_seen < ?1
         GROUP BY slug
         ON CONFLICT(slug) DO UPDATE SET
           n = article_view_baselines.n + excluded.n`
      )
      .bind(cutoff),
    db.prepare("DELETE FROM article_views WHERE first_seen < ?1").bind(cutoff)
  ])
  return deleted?.meta?.changes ?? 0
}

// Records this visitor (idempotent) and returns the unique-view count,
// including the baseline from before the counter existed.
export const POST: APIRoute = async ({ request, url }) => {
  if (isCrossSite(request, url.origin)) return jsonError("Forbidden", 403)
  if (!isJsonContentType(request)) {
    return jsonError("Send application/json.", 415)
  }
  if (bodyTooLarge(request, MAX_BODY_BYTES)) {
    return jsonError("Request too large", 413)
  }
  const limited = await rateLimit("VIEWS_LIMITER", request)
  if (limited) return limited

  const raw = await readTextLimited(request, MAX_BODY_BYTES)
  if (raw === null) return jsonError("Request too large", 413)

  const { DB } = env
  if (!DB) return jsonError("DB not bound", 500)

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    parsed = {}
  }
  const { slug, visitorId } = (parsed ?? {}) as {
    slug?: unknown
    visitorId?: unknown
  }
  if (
    typeof slug !== "string" ||
    !SLUG.test(slug) ||
    typeof visitorId !== "string" ||
    !VISITOR.test(visitorId)
  ) {
    return jsonError("Invalid slug or visitorId", 400)
  }

  // Only real articles get rows; otherwise anyone can grow the table with
  // made-up slugs.
  try {
    if (!(await isKnownArticle(slug))) {
      return jsonError("Unknown article", 404)
    }
  } catch (e) {
    reportServerError(
      env.PUBLIC_POSTHOG_TOKEN,
      waitUntil,
      "article_views_slug_check",
      e,
      { slug }
    )
    return jsonError("Temporarily unavailable", 503)
  }

  try {
    // One round trip; a batch runs in order, so the count includes the insert.
    const [, count] = await DB.batch([
      DB.prepare(
        "INSERT OR IGNORE INTO article_views (slug, visitor_id) VALUES (?, ?)"
      ).bind(slug, visitorId),
      DB.prepare(
        `SELECT (SELECT COUNT(*) FROM article_views WHERE slug = ?1)
              + COALESCE((SELECT n FROM article_view_baselines WHERE slug = ?1), 0)
                AS n`
      ).bind(slug)
    ])

    const row = count?.results?.[0] as { n: number } | undefined
    return json({ views: row?.n ?? 0 }, 200, NO_STORE)
  } catch (e) {
    reportServerError(
      env.PUBLIC_POSTHOG_TOKEN,
      waitUntil,
      "article_views_post",
      e,
      { slug }
    )
    return json({ views: 0 }, 200, NO_STORE)
  }
}
