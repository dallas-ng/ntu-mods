"use client"

import { useSyncExternalStore } from "react"

const TICK_MS = 30_000

// One timer for the page, however many rows and deadlines show a time.
let now = 0
let timer: ReturnType<typeof setInterval> | undefined
const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  // After hydration nothing has read it yet, and once the timer runs, `read`
  // leaves it alone.
  read()
  timer ??= setInterval(() => {
    now = Date.now()
    for (const notify of listeners) notify()
  }, TICK_MS)
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    clearInterval(timer)
    timer = undefined
  }
}

/** Read again when no timer has been keeping it right. */
const read = () => {
  if (!timer && Math.abs(Date.now() - now) >= TICK_MS) now = Date.now()
  return now
}

/** The time, ticking every half minute. Null on the server and first paint. */
export const useNow = () =>
  useSyncExternalStore<number | null>(subscribe, read, () => null)
