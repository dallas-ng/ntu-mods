"use client"

import { useState } from "react"
import { Clock } from "lucide-react"

import { sgtDayTime } from "@/lib/singapore-time"
import { cn } from "@/lib/utils"
import { chipBase } from "@/components/ui/card"

import { useNow } from "./use-now"
import { timeLeft } from "./utils"

const LAST_HOURS_MS = 3 * 3_600_000

/**
 * How long is left, and the time it runs out. Coloured only when it is this
 * student's turn, and red in the last hours.
 */
export const Deadline = ({
  at,
  label,
  mine = true,
  inline = false
}: {
  at: number
  /** What the time is for, such as "Answer by". */
  label: string
  mine?: boolean
  /** On one line at every width, where there is no heading beside it. */
  inline?: boolean
}) => {
  const [mountedAt] = useState(Date.now)
  const now = useNow() ?? mountedAt
  return (
    <div
      className={cn(
        "flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm",
        !inline && "sm:flex-col sm:items-end"
      )}>
      <span
        className={cn(
          chipBase,
          "flex items-center gap-1.5 font-medium tabular-nums",
          !mine
            ? "bg-background text-muted-foreground"
            : at - now < LAST_HOURS_MS
              ? "bg-destructive-subtle text-destructive"
              : "bg-warning-subtle text-warning"
        )}>
        <Clock className="size-4" />
        {timeLeft(at, now)}
      </span>
      <span className="text-muted-foreground">
        {label}{" "}
        <time dateTime={new Date(at).toISOString()}>{sgtDayTime(at)}</time>
      </span>
    </div>
  )
}
