"use client"

import { useState } from "react"
import { ChevronDown } from "lucide-react"

import { toast } from "@/lib/toast"
import { SWAP_PATH } from "@/lib/swap/config"
import { cn } from "@/lib/utils"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { cardVariants } from "@/components/ui/card"
import { ModalSection } from "@/components/ui/modal-parts"
import { ResponsivePopover } from "@/components/ui/responsive-popover"
import { TextLink } from "@/components/ui/text-link"

import { SWAP_TOAST } from "./utils"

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
    if (failure === null && done) toast.success(done, SWAP_TOAST)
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

/** A labelled part of a form in a dialog. */
export const Field = ({
  label,
  hint,
  className,
  children
}: {
  label: string
  hint?: React.ReactNode
  className?: string
  children: React.ReactNode
}) => (
  <div role="group" aria-label={label} className={className}>
    <ModalSection title={label} hint={hint}>
      {children}
    </ModalSection>
  </div>
)

/** The request form's two columns, so its fields and lists share edges. */
export const PICKER_COLUMNS = "md:grid-cols-[minmax(0,1fr)_19rem]"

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
      <Button variant="outline" onClick={() => void onRetry()}>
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
      <TextLink href={`${SWAP_PATH}?tab=mine`}>My swaps</TextLink>
    </p>
  </div>
)

/** In a drawer the list fills it, and the search looks like any other field. */
const DRAWER_LIST = cn(
  "**:data-[slot=command]:bg-transparent **:data-[slot=command]:pt-1",
  "**:data-[slot=command-list]:max-h-none **:data-[slot=command-list]:min-h-0 **:data-[slot=command-list]:flex-1",
  "**:data-[slot=command-input-wrapper]:mx-3 **:data-[slot=command-input-wrapper]:mb-3 **:data-[slot=command-input-wrapper]:shrink-0",
  "**:data-[slot=command-input-wrapper]:border-input dark:**:data-[slot=command-input-wrapper]:bg-input/30 **:data-[slot=command-input-wrapper]:rounded-md **:data-[slot=command-input-wrapper]:border **:data-[slot=command-input-wrapper]:shadow-xs",
  "**:data-[slot=command-input-wrapper]:focus-within:border-ring **:data-[slot=command-input-wrapper]:focus-within:ring-ring/50 **:data-[slot=command-input-wrapper]:focus-within:ring-[3px]"
)

/** A field in a dialog that opens a searchable list: a second drawer on phones. */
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
}) => (
  <ResponsivePopover
    title={label}
    modal
    drawer={{ fill: true }}
    popover={{
      collisionPadding: 8,
      className:
        "w-[var(--radix-popover-trigger-width)] min-w-72 p-0 sm:min-w-96"
    }}
    trigger={
      <Button
        type="button"
        variant="outline"
        className="w-full min-w-0 justify-between"
        disabled={disabled}
        aria-label={value ? `${label}: ${value}` : label}>
        <span className="flex min-w-0 items-center gap-2">{shown}</span>
        <ChevronDown className="text-muted-foreground" />
      </Button>
    }>
    {(close, isMobile) =>
      isMobile ? (
        <div className={cn("size-full", DRAWER_LIST)}>{children(close)}</div>
      ) : (
        children(close)
      )
    }
  </ResponsivePopover>
)
