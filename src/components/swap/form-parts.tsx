"use client"

import { useState } from "react"
import { Bell, BellRing } from "lucide-react"

import { setWatch } from "@/hooks/use-swap-me"
import type { IndexRef, MyWatch } from "@/lib/swap/types"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"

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
function useWatch(
  target: IndexRef,
  watches: MyWatch[],
  source: "swap_page" | "module_page"
) {
  const { busy, error, run } = useAction()
  const on = watches.some(
    (watch) => watch.sentAt === null && sameIndex(watch, target)
  )
  const toggle = (done?: string) =>
    void run(() => setWatch(target, !on, source), done)
  return { on, busy, error, toggle }
}

const watchLabel = ({ code, index }: IndexRef) =>
  `Vacancy alert for ${code} ${index}`

/** The bell in the module page's table. */
export const WatchButton = ({
  target,
  watches
}: {
  target: IndexRef
  watches: MyWatch[]
}) => {
  const { on, busy, error, toggle } = useWatch(target, watches, "module_page")
  const Icon = on ? BellRing : Bell
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={busy}
        aria-pressed={on}
        aria-label={watchLabel(target)}
        onClick={() =>
          toggle(on ? "Vacancy email turned off" : "Vacancy email turned on")
        }>
        <Icon className={on ? "text-primary" : "text-muted-foreground"} />
      </Button>
      <FieldError error={error} className="text-xs" />
    </>
  )
}

/** The switch on the swap page. It shows its own state, so needs no toast. */
export const WatchSwitch = ({
  target,
  watches,
  onSignIn
}: {
  target: IndexRef
  /** Null until signed in and onboarded. */
  watches: MyWatch[] | null
  onSignIn?: () => void
}) => {
  const { on, busy, error, toggle } = useWatch(
    target,
    watches ?? [],
    "swap_page"
  )
  return (
    <span>
      <label className="text-muted-foreground flex cursor-pointer items-center gap-2 text-xs whitespace-nowrap">
        <span aria-hidden className="sm:hidden">
          Alert
        </span>
        <span aria-hidden className="max-sm:hidden">
          Vacancy alert
        </span>
        <Switch
          checked={on}
          disabled={busy}
          aria-label={watchLabel(target)}
          onCheckedChange={() => (watches ? toggle() : onSignIn?.())}
        />
      </label>
      <FieldError error={error} className="text-xs" />
    </span>
  )
}
