import type { APIRoute } from "astro"
import { env, waitUntil } from "cloudflare:workers"

import { VACANCY_CACHE_CONTROL } from "@/lib/edge-cache"
import { json } from "@/lib/server/json"
import { readBoard } from "@/lib/server/swap/board"
import type { SwapBoard } from "@/lib/swap/types"

export const prerender = false

// One cached response for everyone, like /api/vacancies: a location reads D1 at
// most once a minute however many people are looking.
export const GET: APIRoute = async ({ url }) => {
  const cacheKey = new Request(`${url.origin}/api/swaps/board`)
  const hit = await caches.default.match(cacheKey)
  if (hit) return hit

  let board: SwapBoard
  try {
    board = await readBoard({ db: env.SWAPS_DB, data: env.DB }, Date.now())
  } catch (error) {
    console.error("[api/swaps/board] read failed", error)
    return json({ error: "Temporarily unavailable." }, 503, {
      "Cache-Control": "no-store",
      "Retry-After": "30"
    })
  }
  const response = json(board, 200, { "Cache-Control": VACANCY_CACHE_CONTROL })
  if (board.semester !== null)
    waitUntil(caches.default.put(cacheKey, response.clone()))
  return response
}
