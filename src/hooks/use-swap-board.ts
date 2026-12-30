"use client"

import { createPolledStore } from "@/lib/polled-store"
import type { SwapBoard } from "@/lib/swap/types"

const board = createPolledStore<SwapBoard>({
  url: "/api/swaps/board",
  feature: "swap_board_fetch",
  // Nothing on it changes once swaps end.
  interval: ({ phase }) => (phase === "ended" ? null : 60_000)
})

/** The public board: one request shared by the page or module page. */
export function useSwapBoard() {
  const { data, failed } = board.use()
  return { board: data, failed, refresh: board.refresh }
}

/** When STARS starts swapping indexes, or null once it does. */
export function useStarsOpensAt() {
  const { board } = useSwapBoard()
  return board?.phase === "early" ? board.addDropAt : null
}
