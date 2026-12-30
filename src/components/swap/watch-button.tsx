"use client"

import { Calendar, Eye } from "lucide-react"

import { track } from "@/lib/analytics"
import { toast } from "@/lib/toast"
import { cn } from "@/lib/utils"
import { useBoundState } from "@/state/bound.state"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from "@/components/ui/tooltip"

import { SWAP_TOAST } from "./utils"

/** Marks a module in the timetable. Not a button, as it sits in one. */
export const PlannedMark = ({ className }: { className?: string }) => (
  <TooltipProvider delayDuration={200}>
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            "text-primary ml-2 inline-block align-[-0.15em]",
            className
          )}>
          <Calendar aria-hidden className="size-4" />
          <span className="sr-only">In your timetable</span>
        </span>
      </TooltipTrigger>
      <TooltipContent
        collisionPadding={8}
        className="max-w-56 text-center whitespace-normal">
        This module is in your timetable.
      </TooltipContent>
    </Tooltip>
  </TooltipProvider>
)

const WATCH_SETTLE_MS = 800
const pending = new Map<string, number>()

/** Once it settles. Switched back before then, nothing changed. */
function trackWatch(code: string, watching: boolean) {
  const last = pending.get(code)
  if (last !== undefined) {
    clearTimeout(last)
    pending.delete(code)
    return
  }
  const id = window.setTimeout(() => {
    pending.delete(code)
    track("index_swap_watch_toggled", { module_code: code, watching })
  }, WATCH_SETTLE_MS)
  pending.set(code, id)
}

/** Keeps a module under "Swaps for you". */
const WatchButton = ({ code }: { code: string }) => {
  const watching = useBoundState((s) => s.watchedModules.includes(code))
  const toggleWatch = useBoundState((s) => s.toggleWatch)
  const id = `watch-${code}`

  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            id={id}
            aria-label={`Watch ${code}`}
            aria-pressed={watching}
            className={cn(
              "flex size-9 items-center justify-center transition-colors",
              watching
                ? "text-primary hover:text-primary/80"
                : "text-muted-foreground hover:text-foreground"
            )}
            onClick={(event) => {
              const byKeyboard = event.detail === 0
              toggleWatch(code)
              trackWatch(code, !watching)
              toast.success(
                watching
                  ? `Stopped watching ${code}`
                  : `Watching ${code}. It's now in Swaps for you.`,
                SWAP_TOAST
              )
              // The row may have moved to the other list, with its button.
              if (byKeyboard)
                requestAnimationFrame(() =>
                  document.getElementById(id)?.focus({ preventScroll: true })
                )
            }}>
            <Eye className="size-4" />
          </button>
        </TooltipTrigger>
        <TooltipContent collisionPadding={8} className="max-w-56 text-center">
          {watching
            ? "You're watching this module, so its swaps are shown first. Select to stop."
            : "Watch this module to see its swaps first."}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

export default WatchButton
