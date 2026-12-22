"use client"

import { useState } from "react"
import { Bell, BellRing } from "lucide-react"

import { setWatch } from "@/hooks/use-swap-me"
import type { IndexRef, MyWatch } from "@/lib/swap/types"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { controlOnCard } from "@/components/ui/card"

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

/** Vacancy email for one index, on or off. It turns off once sent. */
export const WatchButton = ({
  target,
  watches,
  source,
  label
}: {
  target: IndexRef
  watches: MyWatch[]
  source: "swap_page" | "module_page"
  /** Spell the state out beside the bell. */
  label?: boolean
}) => {
  const { busy, error, run } = useAction()
  const on = watches.some(
    (watch) => watch.sentAt === null && sameIndex(watch, target)
  )
  const Icon = on ? BellRing : Bell
  const text = label && on ? "Alert on" : "Vacancy alert"
  return (
    <>
      <Button
        type="button"
        variant={label ? "outline" : "ghost"}
        size={label ? "sm" : "icon-xs"}
        className={label ? controlOnCard : undefined}
        disabled={busy}
        aria-pressed={on}
        aria-label={`${text} for ${target.code} ${target.index}`}
        onClick={() =>
          run(
            () => setWatch(target, !on, source),
            on ? "Vacancy email turned off" : "Vacancy email turned on"
          )
        }>
        <Icon
          className={
            on ? "text-primary" : label ? undefined : "text-muted-foreground"
          }
        />
        {label && text}
      </Button>
      <FieldError error={error} className={label ? undefined : "text-xs"} />
    </>
  )
}
