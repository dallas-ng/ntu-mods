"use client"

import { useEffect, useRef } from "react"

import { reportError } from "@/lib/analytics"

const SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"

interface TurnstileApi {
  render: (el: HTMLElement, options: Record<string, unknown>) => string
  remove: (id: string) => void
}

const api = () => (window as unknown as { turnstile?: TurnstileApi }).turnstile

let loading: Promise<void> | null = null

const load = () => {
  if (api()) return Promise.resolve()
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script")
    script.src = SRC
    script.async = true
    script.onload = () => resolve()
    script.onerror = () => {
      loading = null
      script.remove()
      reject(new Error("Turnstile failed to load"))
    }
    document.head.append(script)
  })
  return loading
}

/**
 * Cloudflare's bot check. A token works once, so bump `resetKey` after every
 * use to get a fresh widget.
 */
const Turnstile = ({
  siteKey,
  resetKey,
  onToken,
  onError
}: {
  siteKey: string
  resetKey: number
  onToken: (token: string | null) => void
  onError: () => void
}) => {
  const ref = useRef<HTMLDivElement>(null)
  const callbacks = useRef({ onToken, onError })
  callbacks.current = { onToken, onError }

  useEffect(() => {
    let widget: string | null = null
    let live = true
    callbacks.current.onToken(null)
    load()
      .then(() => {
        if (!live || !ref.current) return
        widget = api()!.render(ref.current, {
          sitekey: siteKey,
          size: "flexible",
          theme: document.documentElement.classList.contains("dark")
            ? "dark"
            : "light",
          callback: (token: string) => callbacks.current.onToken(token),
          "expired-callback": () => callbacks.current.onToken(null),
          "error-callback": () => callbacks.current.onToken(null)
        })
      })
      .catch((e) => {
        reportError("swap_turnstile", e)
        callbacks.current.onError()
      })
    return () => {
      live = false
      if (widget !== null) api()?.remove(widget)
    }
  }, [siteKey, resetKey])

  return <div ref={ref} className="min-h-[65px]" />
}

export default Turnstile
