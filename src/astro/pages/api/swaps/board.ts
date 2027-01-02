import type { APIRoute } from "astro"
import { env } from "cloudflare:workers"

import {
  CACHE_TAGS,
  edgeCacheHeaders,
  SWAP_BOARD_CACHE_HEADERS,
  SWAP_BOARD_OFF_SEASON_CACHE_HEADERS,
  withCacheTags
} from "@/lib/edge-cache"
import { json, NOINDEX_HEADER } from "@/lib/server/json"
import { readBoard } from "@/lib/server/swap/board"
import { isSwapOpen } from "@/lib/swap/phase"
import type { SwapBoard } from "@/lib/swap/types"

export const prerender = false

// One cached response for everyone, like /api/vacancies: Workers Cache sits in
// front with SWR, and Cache-Tag: swap-board is purged on deploys.
export const GET: APIRoute = async ({ url }) => {
  // One cache key: arbitrary query strings would bypass Workers Cache and
  // re-run the D1 queries.
  if (url.search) {
    return new Response(null, {
      status: 308,
      headers: {
        Location: url.pathname,
        "Cache-Control": "public, max-age=86400",
        "Cache-Tag": CACHE_TAGS.swapBoard,
        ...NOINDEX_HEADER
      }
    })
  }

  const now = Date.now()
  let board: SwapBoard
  try {
    board = await readBoard(env.SWAPS_DB, now)
  } catch (error) {
    console.error("[api/swaps/board] read failed", error)
    return json({ error: "Temporarily unavailable." }, 503, {
      "Cache-Control": "no-store",
      "Retry-After": "30"
    })
  }
  if (board.semester === null)
    return json(board, 200, { "Cache-Control": "no-store" })
  if (isSwapOpen(board.phase)) return json(board, 200, SWAP_BOARD_CACHE_HEADERS)
  if (board.opensAt !== null && board.opensAt > now) {
    const untilOpen = Math.floor((board.opensAt - now) / 1000)
    if (untilOpen < 3600 + 86400) {
      const browserMaxAge = Math.min(300, Math.max(0, untilOpen))
      const edgeMaxAge = Math.min(3600, Math.max(0, untilOpen))
      const swr = Math.max(0, untilOpen - edgeMaxAge)
      return json(
        board,
        200,
        withCacheTags(
          edgeCacheHeaders(browserMaxAge, edgeMaxAge, {
            swr,
            staleIfError: 3600
          }),
          CACHE_TAGS.swapBoard
        )
      )
    }
  }
  return json(board, 200, SWAP_BOARD_OFF_SEASON_CACHE_HEADERS)
}
