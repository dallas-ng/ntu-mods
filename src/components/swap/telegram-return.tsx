"use client"

import { useEffect, useRef, useState } from "react"

import { finishTelegram } from "@/hooks/use-swap-me"
import { Skeleton } from "@/components/ui/skeleton"

import { LinkResult } from "./form-parts"

/** Where Telegram sends the student back, usually in a small window. */
const TelegramReturn = () => {
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The code works once.
  const sent = useRef(false)

  useEffect(() => {
    if (sent.current) return
    sent.current = true
    const params = new URLSearchParams(
      (window as unknown as { __swapTelegram?: string }).__swapTelegram
    )
    const code = params.get("code")
    const state = params.get("state")
    if (!code || !state) {
      setError(
        "Telegram was not connected. Close this and connect again if you want to."
      )
      return
    }
    void finishTelegram(code, state).then((failure) => {
      setError(failure)
      if (failure !== null) return
      setDone(true)
      // Does nothing when this is not a window we opened.
      window.close()
    })
  }, [])

  if (!done && !error) return <Skeleton className="h-24 w-full rounded-2xl" />

  return (
    <LinkResult error={error}>
      {done && (
        <p role="status" className="text-sm">
          Telegram is connected. You can close this window.
        </p>
      )}
    </LinkResult>
  )
}

export default TelegramReturn
