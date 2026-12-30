"use client"

import { useState } from "react"
import { ChevronDown } from "lucide-react"

import { toast } from "@/lib/toast"
import { SWAP_PATH } from "@/lib/swap/config"
import { cn } from "@/lib/utils"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { cardVariants } from "@/components/ui/card"
import {
  Popover,
  PopoverContent,
  PopoverTrigger
} from "@/components/ui/popover"
import { TextLink } from "@/components/ui/text-link"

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

/** A `ModalOption` without a box of its own, for a list of settings. */
export const SETTING_ROW = "gap-6 rounded-none bg-transparent p-0"

/** The first load failed, with nothing to show instead. */
export const LoadError = ({
  what,
  onRetry
}: {
  what: string
  onRetry: () => Promise<void>
}) => (
  <Alert variant="destructive">
    <AlertDescription>
      Could not load {what}.
      <Button variant="outline" size="sm" onClick={() => void onRetry()}>
        Try again
      </Button>
    </AlertDescription>
  </Alert>
)

/** What a page opened from an email or by Telegram says, and the way on. */
export const LinkResult = ({
  error,
  children
}: {
  error: string | null
  children: React.ReactNode
}) => (
  <div className={cn(cardVariants(), "space-y-3 p-5")}>
    {children}
    <FieldError error={error} />
    <p className="text-sm">
      <TextLink href={`${SWAP_PATH}?tab=mine`}>Go to My swaps</TextLink>
    </p>
  </div>
)

/** A field that opens a searchable list. */
export const Picker = ({
  label,
  value,
  shown,
  disabled,
  children
}: {
  label: string
  value: string
  /** The value as the button shows it, or what to choose. */
  shown: React.ReactNode
  disabled?: boolean
  children: (close: () => void) => React.ReactNode
}) => {
  const [open, setOpen] = useState(false)
  return (
    // Modal, so its list scrolls inside the dialog.
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          className="w-full min-w-0 justify-between"
          disabled={disabled}
          aria-label={value ? `${label}: ${value}` : label}>
          <span className="flex min-w-0 items-center gap-2">{shown}</span>
          <ChevronDown className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={8}
        className="w-[var(--radix-popover-trigger-width)] min-w-72 p-0 sm:min-w-96">
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  )
}
