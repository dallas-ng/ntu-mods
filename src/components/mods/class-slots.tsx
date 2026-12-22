"use client"

import { getIndexTypeStyle } from "@/lib/get-index-type-style"
import { TRUN_DAY_MAP } from "@/lib/module-constants"
import { cn } from "@/lib/utils"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger
} from "@/components/ui/tooltip"

import { ClassSlotTooltip } from "./class-slot-tooltip"

/**
 * An index's own classes as type, day and time, with the rest in a tooltip.
 * Fixed-width slots, so the same column lines up down a list whatever the day
 * name's width. Needs a TooltipProvider above it.
 */
export const ClassSlots = ({
  index,
  own,
  sessions
}: {
  index: string
  /** One per slot, from `ownSessions`. */
  own: Index[]
  /** Every raw session of the index. */
  sessions: Index[]
}) => (
  <div className="flex flex-wrap gap-x-4 gap-y-1">
    {own.map((s) => {
      const style = getIndexTypeStyle(s.type)
      return (
        <Tooltip key={`${s.type}-${s.day}-${s.time}`}>
          {/* The timetable's colours; the slot itself only gains the accent
              surface on hover. */}
          <TooltipTrigger
            type="button"
            className="hover:bg-accent focus-visible:ring-ring/50 -mx-1 inline-grid grid-cols-[2.75rem_2rem_5.75rem] items-center gap-1.5 rounded-md px-1 py-0.5 text-left whitespace-nowrap tabular-nums transition-colors outline-none focus-visible:ring-[3px]">
            <span
              className={cn(
                "pointer-events-none rounded-full py-0.5 text-center text-xs font-medium",
                style.background,
                style.text
              )}>
              {s.type}
            </span>
            <span>
              {TRUN_DAY_MAP[s.day as keyof typeof TRUN_DAY_MAP] ?? ""}
            </span>
            <span>{s.time}</span>
          </TooltipTrigger>
          <TooltipContent side="top" className="max-w-none text-left">
            {/* The slot is one class per type, day and time; the tooltip wants
                every raw session behind it. */}
            <ClassSlotTooltip
              indexKey={index}
              sessions={sessions.filter(
                (r) => r.type === s.type && r.day === s.day && r.time === s.time
              )}
            />
          </TooltipContent>
        </Tooltip>
      )
    })}
  </div>
)
