"use client"

import { useSyncExternalStore } from "react"

import { reportError } from "@/lib/analytics"
import type { SwapBoard } from "@/lib/swap/types"

export interface Polled<T> {
  data: T | null
  /** The last request failed. `data` is whatever arrived before it. */
  failed: boolean
}

const EMPTY: Polled<never> = { data: null, failed: false }
const RETRY_MS = 60_000

const isHidden = () => typeof document !== "undefined" && document.hidden

/**
 * One response shared by every subscriber, refetched on `interval` while the
 * tab is visible. Same shape as the vacancy store in use-vacancies.ts, plus
 * `set` for replies that carry the new state.
 */
export function createPolledStore<T>({
  url,
  feature,
  interval,
  onData
}: {
  url: string
  feature: string
  /** Milliseconds until the next request, or null to stop. */
  interval: (data: T) => number | null
  onData?: (data: T) => void
}) {
  let state: Polled<T> = EMPTY
  // Bumped by every write, so a request that started before a change cannot
  // put the old state back.
  let version = 0
  let fetchedAt = 0
  let inFlight: Promise<void> | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const listeners = new Set<() => void>()

  const emit = () => {
    for (const listener of listeners) listener()
  }

  const delay = () => (state.data ? interval(state.data) : RETRY_MS)

  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  const schedule = () => {
    clearTimer()
    const ms = delay()
    if (ms === null || listeners.size === 0 || isHidden()) return
    timer = setTimeout(
      () => void refresh(),
      Math.max(0, fetchedAt + ms - Date.now())
    )
  }

  const set = (data: T) => {
    version += 1
    fetchedAt = Date.now()
    state = { data, failed: false }
    onData?.(data)
    emit()
    schedule()
  }

  function refresh(): Promise<void> {
    if (inFlight) return inFlight
    const started = version
    fetchedAt = Date.now()
    inFlight = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`${feature} ${res.status}`)
        return res.json() as Promise<T>
      })
      .then((data) => {
        if (started === version) set(data)
      })
      .catch((e) => {
        reportError(feature, e)
        state = { data: state.data, failed: true }
        emit()
      })
      .finally(() => {
        inFlight = null
        schedule()
      })
    return inFlight
  }

  const onVisibilityChange = () => {
    if (isHidden()) return clearTimer()
    schedule()
  }

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    if (listeners.size === 1)
      document.addEventListener("visibilitychange", onVisibilityChange)
    if (state.data === null && !isHidden()) void refresh()
    else schedule()
    return () => {
      listeners.delete(listener)
      if (listeners.size > 0) return
      clearTimer()
      document.removeEventListener("visibilitychange", onVisibilityChange)
    }
  }

  return {
    subscribe,
    refresh,
    set,
    get: () => state,
    getServer: (): Polled<T> => EMPTY
  }
}

const board = createPolledStore<SwapBoard>({
  url: "/api/swaps/board",
  feature: "swap_board_fetch",
  interval: () => 60_000
})

const noSubscribe = () => () => {}

/** The public board: one request shared by the page or module page. */
export function useSwapBoard(enabled = true) {
  const state = useSyncExternalStore(
    enabled ? board.subscribe : noSubscribe,
    board.get,
    board.getServer
  )
  return { board: state.data, failed: state.failed, refresh: board.refresh }
}

/** When STARS starts swapping indexes, or null once it does. */
export function useStarsOpensAt() {
  const { board } = useSwapBoard()
  return board?.phase === "early" ? board.addDropAt : null
}
