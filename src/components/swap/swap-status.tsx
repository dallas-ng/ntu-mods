"use client"

import { CalendarDays, CircleCheck } from "lucide-react"

import { isSwapOpen } from "@/lib/swap/phase"
import type { SwapBoard } from "@/lib/swap/types"
import { cn } from "@/lib/utils"
import { cardVariants } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"

import { phaseText } from "./utils"

/** When swaps are open, as the coloured top of the card that explains them. */
const SwapStatus = ({
  board,
  failed,
  children
}: {
  board: SwapBoard | null
  failed: boolean
  /** How it works, for someone new. */
  children?: React.ReactNode
}) => {
  const text = board && phaseText(board)
  const open = !!board && isSwapOpen(board.phase)
  const Icon = open ? CircleCheck : CalendarDays
  return (
    <section className={cn(cardVariants(), "overflow-hidden")}>
      {(text || !failed) && (
        <div
          className={cn(
            // The most lines a phase's detail takes on a phone.
            "flex min-h-[5.25rem] items-center gap-3 px-5 py-4 max-[22.5rem]:min-h-[6.25rem] sm:min-h-0",
            board && !open ? "bg-warning-subtle" : "bg-primary-subtle"
          )}>
          {text ? (
            <>
              <Icon
                className={cn(
                  "size-5 shrink-0",
                  open ? "text-success" : "text-warning"
                )}
              />
              {/* Keyed so it is not the placeholder, moved. */}
              <div key="text" className="min-w-0">
                <p className="text-sm font-semibold">{text.title}</p>
                <p className="text-muted-foreground text-xs">{text.detail}</p>
              </div>
            </>
          ) : (
            <>
              <Skeleton className="size-5 rounded-full" />
              <div>
                <div className="flex h-5 items-center">
                  <Skeleton className="h-4 w-36" />
                </div>
                <div className="flex h-8 items-center sm:h-4">
                  <Skeleton className="h-3 w-56" />
                </div>
              </div>
            </>
          )}
        </div>
      )}
      {children}
    </section>
  )
}

export default SwapStatus
