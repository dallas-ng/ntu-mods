"use client"

import { useEffect, useState } from "react"

/** The time, ticking every half minute. Null on the server and first paint. */
export function useNow() {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])
  return now
}
