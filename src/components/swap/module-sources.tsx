"use client"

import { useState } from "react"
import { CalendarDays, Eye, Heart, type LucideIcon } from "lucide-react"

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

/** An icon button that says what it means on hover, focus and tap. */
const IconTip = ({
  icon: Icon,
  tip,
  label,
  className,
  iconClassName,
  pressed,
  onPress
}: {
  icon: LucideIcon
  tip: string
  label: string
  className?: string
  iconClassName?: string
  pressed?: boolean
  onPress?: (event: React.MouseEvent) => void
}) => {
  const [open, setOpen] = useState(false)
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-pressed={pressed}
          className={cn(
            "text-muted-foreground hover:text-foreground flex h-9 items-center justify-center transition-colors",
            className
          )}
          onClick={(event) => {
            if (onPress) return onPress(event)
            // Radix closes on a click, and touch has no hover to open it.
            event.preventDefault()
            setOpen(true)
          }}>
          <Icon className={cn("size-4", iconClassName)} />
        </button>
      </TooltipTrigger>
      <TooltipContent collisionPadding={8} className="max-w-56 text-center">
        {tip}
      </TooltipContent>
    </Tooltip>
  )
}

export interface SourceColumns {
  planned: boolean
  favourite: boolean
}

/** How wide a row's icons are, in rem. */
export const sourcesWidth = ({ planned, favourite }: SourceColumns) =>
  2.25 + 1.75 * (Number(planned) + Number(favourite))

/** Why a module is under "Swaps for you", and the button that puts it there. */
const ModuleSources = ({
  code,
  planned,
  columns
}: {
  code: string
  /** In the timetable. */
  planned: boolean
  /** Icons some row of the list has: the others leave a gap for them. */
  columns: SourceColumns
}) => {
  const favourite = useBoundState((s) => s.favouriteModules.includes(code))
  const watching = useBoundState((s) => s.watchedModules.includes(code))
  const toggleWatch = useBoundState((s) => s.toggleWatch)
  const id = `watch-${code}`

  return (
    <TooltipProvider delayDuration={200}>
      <div id={id} className="flex items-center">
        {columns.planned && !planned && <span className="w-7" />}
        {planned && (
          <IconTip
            icon={CalendarDays}
            className="w-7"
            iconClassName="text-primary"
            label={`${code} is in your timetable`}
            tip="This module is in your timetable, so its swaps are shown first."
          />
        )}
        {columns.favourite && !favourite && <span className="w-7" />}
        {favourite && (
          <IconTip
            icon={Heart}
            className="w-7"
            iconClassName="fill-rose-500 text-rose-500"
            label={`${code} is in your favourites`}
            tip="You favourited this module, so its swaps are shown first."
          />
        )}
        <IconTip
          icon={Eye}
          className="w-9"
          iconClassName={watching ? "text-primary" : undefined}
          pressed={watching}
          label={`Watch ${code}`}
          tip={
            watching
              ? "You're watching this module, so its swaps are shown first. Select to stop."
              : "Watch this module to see its swaps first."
          }
          onPress={(event) => {
            const byKeyboard = event.detail === 0
            toggleWatch(code)
            track("index_swap_watch_toggled", {
              module_code: code,
              watching: !watching
            })
            toast.success(
              watching
                ? `Stopped watching ${code}`
                : `Watching ${code}. It's now in Swaps for you.`
            )
            // The row may have moved to the other list, with its button.
            if (byKeyboard)
              requestAnimationFrame(() =>
                document
                  .querySelector<HTMLElement>(`#${id} [aria-pressed]`)
                  ?.focus({ preventScroll: true })
              )
          }}
        />
      </div>
    </TooltipProvider>
  )
}

export default ModuleSources
