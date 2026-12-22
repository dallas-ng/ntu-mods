"use client"

import { useState } from "react"
import { Bell, BellRing } from "lucide-react"

import { setWatch } from "@/hooks/use-swap-me"
import type { IndexRef, MyWatch } from "@/lib/swap/types"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"

import { sameIndex } from "./utils"

/**
 * One change at a time: `busy` disables its buttons and `error` is shown beside
 * them. `run` resolves true when the server said ok.
 */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (action: () => Promise<string | null>, done?: string) => {
    setBusy(true)
    setError(null)
    const failure = await action()
    setBusy(false)
    setError(failure)
    if (failure === null && done) toast.success(done)
    return failure === null
  }
  return { busy, error, setError, run }
}

export const FieldError = ({
  id,
  error,
  className
}: {
  id?: string
  error: string | null
  className?: string
}) =>
  error ? (
    <p
      id={id}
      role="alert"
      className={cn("text-destructive text-sm", className)}>
      {error}
    </p>
  ) : null

/** Vacancy email for one index, on or off. */
export const WatchButton = ({
  target,
  watches,
  source
}: {
  target: IndexRef
  watches: MyWatch[]
  source: "swap_page" | "module_page"
}) => {
  const { busy, error, run } = useAction()
  const on = watches.some((watch) => sameIndex(watch, target))
  const Icon = on ? BellRing : Bell
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={busy}
        aria-pressed={on}
        aria-label={`Vacancy email for ${target.code} ${target.index}`}
        onClick={() =>
          run(
            () => setWatch(target, !on, source),
            on ? "Vacancy email turned off" : "Vacancy email turned on"
          )
        }>
        <Icon className={on ? "text-primary" : "text-muted-foreground"} />
      </Button>
      <FieldError error={error} className="text-xs" />
    </>
  )
}
