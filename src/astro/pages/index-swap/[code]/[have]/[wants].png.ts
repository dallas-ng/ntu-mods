import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import { ON_DEMAND_CACHE_CONTROL } from "@/lib/edge-cache"
import { rateLimit } from "@/lib/server/guard"
import { readShared } from "@/lib/server/swap/share"

export const prerender = false

/** The picture chat apps and Reddit show for a shared swap. */
export const GET: APIRoute = async ({ params, request }) => {
  const limited = await rateLimit("SWAP_LIMITER", request)
  if (limited) return limited
  const shared = await readShared(env.DB, params)
  if (!shared) return new Response("Not found", { status: 404 })
  // The renderer is large, and nothing else needs it.
  const { sharePng } = await import("@/lib/server/swap/share-image")
  return new Response((await sharePng(shared)) as BodyInit, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": ON_DEMAND_CACHE_CONTROL
    }
  })
}
